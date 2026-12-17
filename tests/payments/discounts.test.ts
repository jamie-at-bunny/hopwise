import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { activity, discountCodes, discountRedemptions, type School } from '#/db/schema'
import { createCourseCheckout, createSubscriptionCheckout } from '#/server/payments/checkout-sessions'
import { PaymentError } from '#/server/payments/deps'
import {
  createDiscountCode,
  deleteDiscountCode,
  listDiscountCodes,
  resolveDiscount,
  setDiscountCodeActive,
} from '#/server/payments/discounts'
import { processStripeEvent } from '#/server/payments/webhooks'
import { invalidateSchoolCache } from '#/server/school'
import { createCourse, createPlan, createSchool, createTestDb, createUser, type TestDb } from '../helpers/db'
import { FakeStripe, makeDeps, makeEvent } from './fake-stripe'

const NOW = new Date('2026-11-20T12:00:00Z')
const DAY = 86_400_000
const url = (path: string) => `https://shop.example.com${path}`

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
  invalidateSchoolCache()
})
afterEach(() => t.cleanup())

async function setup(overrides: Partial<School> = {}) {
  const school = await createSchool(t.db, { name: 'Bunny Bits', ...overrides })
  const course = await createCourse(t.db, { title: 'Game feel that sticks', priceAmount: 3900 })
  const buyer = await createUser(t.db, { name: 'Tom Ellison' })
  const stripe = new FakeStripe()
  return { school, course, buyer, stripe, deps: { db: t.db, stripe: stripe.asStripe(), now: () => NOW } }
}

async function make(input: Record<string, unknown>) {
  const result = await createDiscountCode(
    t.db,
    { currency: 'gbp' },
    { code: 'SPRING20', kind: 'percent', value: 20, appliesTo: 'all', ...input },
    NOW,
  )
  if (!result.ok) throw new Error(`expected a code: ${JSON.stringify(result.errors)}`)
  return result.code
}

async function message(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(PaymentError)
  return (error as PaymentError).message
}

describe('discount codes', () => {
  it('creates codes and reports what is wrong with a bad form', async () => {
    const { school, course } = await setup()

    const code = await make({
      code: ' spring20 ',
      appliesTo: course.id,
      maxRedemptions: 5,
      expiresAt: NOW.getTime() + DAY,
    })
    expect(code).toMatchObject({
      code: 'SPRING20',
      kind: 'percent',
      percentOff: 20,
      amountOff: null,
      currency: 'gbp',
      scope: 'course',
      courseId: course.id,
      maxRedemptions: 5,
      active: true,
    })
    const errorsFor = async (input: Record<string, unknown>) => {
      const r = await createDiscountCode(
        t.db,
        school,
        { code: 'OTHER', kind: 'percent', value: 20, appliesTo: 'all', ...input },
        NOW,
      )
      return r.ok ? {} : r.errors
    }
    expect(await errorsFor({ code: 'spring20' })).toHaveProperty('code')
    expect(await errorsFor({ code: 'no spaces' })).toHaveProperty('code')
    expect(await errorsFor({ value: 100 })).toHaveProperty('value')
    expect(await errorsFor({ value: 0 })).toHaveProperty('value')
    expect(await errorsFor({ kind: 'amount', value: 0 })).toHaveProperty('value')
    expect(await errorsFor({ appliesTo: 'no_such_course' })).toHaveProperty('appliesTo')
    expect(await errorsFor({ expiresAt: NOW.getTime() - 1 })).toHaveProperty('expiresAt')
    expect(await errorsFor({ maxRedemptions: 0 })).toHaveProperty('maxRedemptions')

    // Unknown ids change nothing.
    expect(await setDiscountCodeActive(t.db, { id: 'no_such_code', active: false })).toBe(false)
    expect(await deleteDiscountCode(t.db, 'no_such_code')).toBe(false)
    expect((await listDiscountCodes(t.db, NOW)).map((c) => [c.code, c.status, c.appliesToLabel])).toEqual([
      ['SPRING20', 'active', 'Game feel that sticks'],
    ])
  })

  it('checks a code against what is being bought', async () => {
    const { course } = await setup()
    const second = await createCourse(t.db, { priceAmount: 4900 })
    const plan = await createPlan(t.db, { amount: 1200 })
    const target = { kind: 'course' as const, id: course.id, amount: 3900, currency: 'gbp' }
    const planTarget = { kind: 'plan' as const, id: plan.id, amount: 1200, currency: 'gbp' }
    const check = (code: string, tg: typeof target | typeof planTarget = target, now = NOW) =>
      resolveDiscount(t.db, { code, target: tg, now })

    await make({})
    expect(await check('spring20 ')).toMatchObject({ discountAmount: 780, finalAmount: 3120 })
    expect(await check('SPRING20', planTarget)).toMatchObject({ discountAmount: 240, finalAmount: 960 })

    await make({ code: 'TENOFF', kind: 'amount', value: 1000 })
    expect(await check('TENOFF')).toMatchObject({ discountAmount: 1000, finalAmount: 2900 })
    // £10 off a £12 plan leaves £2, which is fine. £10 off £10.20 leaves less than Stripe will charge.
    expect(await check('TENOFF', planTarget)).toMatchObject({ finalAmount: 200 })
    expect(await message(check('TENOFF', { ...planTarget, amount: 1020 }))).toMatch(/more than this price allows/)
    expect(await message(check('TENOFF', { ...target, currency: 'usd' }))).toMatch(/not valid/)

    await make({ code: 'ONECOURSE', appliesTo: course.id })
    expect(await check('ONECOURSE')).toMatchObject({ finalAmount: 3120 })
    expect(await message(check('ONECOURSE', { ...target, id: second.id }))).toMatch(/does not work for this course/)
    expect(await message(check('ONECOURSE', planTarget))).toMatch(/does not work for All access/)

    await make({ code: 'MEMBERS', appliesTo: 'all_access' })
    expect(await check('MEMBERS', planTarget)).toMatchObject({ finalAmount: 960 })
    expect(await message(check('MEMBERS'))).toMatch(/does not work for this course/)

    const dated = await make({ code: 'DATED', expiresAt: NOW.getTime() + DAY })
    expect(await check('DATED')).toMatchObject({ finalAmount: 3120 })
    expect(await message(check('DATED', target, new Date(NOW.getTime() + DAY)))).toMatch(/expired/)
    await setDiscountCodeActive(t.db, { id: dated.id, active: false })
    expect(await message(check('DATED'))).toMatch(/not valid/)

    // Unknown codes read the same.
    expect(await message(check('NOPE'))).toMatch(/not valid/)
    expect(await message(check("' or 1=1"))).toMatch(/not valid/)
  })

  it('puts the code on the course checkout as a coupon', async () => {
    const { school, course, buyer, stripe, deps } = await setup()
    const code = await make({})
    const args = { school, user: buyer, isAdmin: false, courseId: course.id, url }
    await createCourseCheckout(deps, { ...args, code: 'spring20' })

    const [couponCall] = stripe.callsTo('coupons.create')
    expect(couponCall!.options).toMatchObject({ idempotencyKey: `hopwise-coupon-${code.id}` })
    expect(couponCall!.params).toMatchObject({ name: 'SPRING20', duration: 'once', percent_off: 20 })
    const coupon = stripe.list('coupon')[0]!.id
    const [call] = stripe.callsTo('checkout.sessions.create')
    const params = call!.params as Record<string, any>
    expect(params.discounts).toEqual([{ coupon }])
    expect(params.metadata).toMatchObject({ courseId: course.id, discountCodeId: code.id })
    // The list price stays on the line item; Stripe takes the discount off.
    expect(params.line_items[0].price_data.unit_amount).toBe(3900)

    // The coupon is made once per code.
    const again = await createUser(t.db)
    await createCourseCheckout(deps, { ...args, user: again, code: 'SPRING20' })
    expect(stripe.callsTo('coupons.create')).toHaveLength(1)

    // A bad code stops the checkout instead of charging full price.
    const third = await createUser(t.db)
    expect(await message(createCourseCheckout(deps, { ...args, user: third, code: 'NOPE' }))).toMatch(/not valid/)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(2)

    // No code: no discount.
    await createCourseCheckout(deps, { ...args, user: third })
    const plain = stripe.callsTo('checkout.sessions.create')[2]!.params as Record<string, any>
    expect(plain).not.toHaveProperty('discounts')
    expect(plain.metadata).not.toHaveProperty('discountCodeId')
  })

  it('does not hand back an open session made with a different code', async () => {
    const { school, course, buyer, stripe, deps } = await setup()
    await make({})
    const args = { school, user: buyer, isAdmin: false, courseId: course.id, url }
    await createCourseCheckout(deps, args)
    const first = stripe.list('session')[0]!
    stripe.put('session', { ...first, amount_subtotal: 3900, amount_total: 3900 })
    // Same purchase, no code: the open session is reused.
    await createCourseCheckout(deps, args)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(1)
    // Now with a code: a new session, so the discount is not lost.
    await createCourseCheckout(deps, { ...args, code: 'SPRING20' })
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(2)
  })

  it('puts the code on a subscription checkout', async () => {
    const { school, buyer, stripe, deps } = await setup()
    const plan = await createPlan(t.db, { amount: 1200, stripePriceId: 'price_1' })
    const code = await make({ code: 'MEMBERS', appliesTo: 'all_access' })
    await createSubscriptionCheckout(deps, {
      school,
      user: buyer,
      isAdmin: false,
      planId: plan.id,
      code: 'MEMBERS',
      url,
    })
    const params = stripe.callsTo('checkout.sessions.create')[0]!.params as Record<string, any>
    expect(params.discounts).toEqual([{ coupon: stripe.list('coupon')[0]!.id }])
    expect(params.metadata).toMatchObject({ planId: plan.id, discountCodeId: code.id })
  })

  it('counts a paid checkout once and enforces the limit', async () => {
    const { course, buyer, stripe } = await setup()
    const code = await make({ maxRedemptions: 1 })
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = stripe.put('session', {
      id: stripe.nextId('cs'),
      object: 'checkout.session',
      mode: 'payment',
      payment_status: 'paid',
      status: 'complete',
      amount_subtotal: 3900,
      amount_total: 3120,
      total_details: { amount_discount: 780 },
      currency: 'gbp',
      metadata: { userId: buyer.id, courseId: course.id, discountCodeId: code.id },
      payment_intent: { id: 'pi_d1', object: 'payment_intent', latest_charge: { id: 'ch_d1' } },
    })
    // Stripe sends both events for a delayed payment; the redemption is counted once.
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: session.id }))
    await processStripeEvent(deps, makeEvent('checkout.session.async_payment_succeeded', { id: session.id }))

    const uses = await t.db.select().from(discountRedemptions)
    expect(uses).toHaveLength(1)
    expect(uses[0]).toMatchObject({
      code: 'SPRING20',
      userId: buyer.id,
      kind: 'course',
      targetId: course.id,
      amountDiscounted: 780,
    })
    const [sale] = await t.db.select().from(activity).where(eq(activity.type, 'order.paid'))
    expect(sale?.detail).toBe('£31.20 · Tom Ellison · code SPRING20')

    const [row] = await listDiscountCodes(t.db, NOW)
    expect(row).toMatchObject({ redemptions: 1, maxRedemptions: 1, amountDiscounted: 780, status: 'used_up' })
    const target = { kind: 'course' as const, id: course.id, amount: 3900, currency: 'gbp' }
    expect(await message(resolveDiscount(t.db, { code: 'SPRING20', target, now: NOW }))).toMatch(/used up/)

    // Deleting the code keeps the history.
    expect(await deleteDiscountCode(t.db, code.id)).toBe(true)
    expect(await t.db.select().from(discountCodes)).toEqual([])
    const [kept] = await t.db.select().from(discountRedemptions)
    expect(kept).toMatchObject({ code: 'SPRING20', discountCodeId: null })
  })
})
