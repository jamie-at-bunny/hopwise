import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { courses, plans, school as schoolTable, stripeCustomers, type School, type User } from '#/db/schema'
import { grantEntitlement } from '#/server/entitlements'
import { invalidateSchoolCache } from '#/server/school'
import {
  createBillingPortal,
  createCourseCheckout,
  createSubscriptionCheckout,
} from '#/server/payments/checkout-sessions'
import { PaymentError } from '#/server/payments/deps'
import {
  createCourse,
  createPlan,
  createSchool,
  createSubscription,
  createTestDb,
  createUser,
  type TestDb,
} from '../helpers/db'
import { FakeStripe } from './fake-stripe'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
  invalidateSchoolCache()
})
afterEach(() => t.cleanup())

const url = (path: string) => `https://shop.example.com${path}`

async function setup(overrides: Partial<School> = {}) {
  const school = await createSchool(t.db, { name: 'Bunny Bits', ...overrides })
  const buyer: User = await createUser(t.db, { name: 'Tom Ellison' })
  const stripe = new FakeStripe()
  return { school, buyer, stripe, deps: { db: t.db, stripe: stripe.asStripe() } }
}

async function rejects(promise: Promise<unknown>, code: PaymentError['code']) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(PaymentError)
  expect((error as PaymentError).code).toBe(code)
}

describe('createCourseCheckout', () => {
  it('creates a session with metadata and no platform fee', async () => {
    const { school, buyer, stripe, deps } = await setup()
    const course = await createCourse(t.db, {
      title: 'Game feel that sticks',
      priceAmount: 3900,
      slug: 'game-feel-that-sticks',
    })
    const result = await createCourseCheckout(deps, { school, user: buyer, isAdmin: false, courseId: course.id, url })
    expect(result.url).toBe('https://checkout.stripe.test/pay')

    const [customerCall] = stripe.callsTo('customers.create')
    expect(customerCall!.options).toMatchObject({ idempotencyKey: `hopwise-customer-${buyer.id}` })
    const [call] = stripe.callsTo('checkout.sessions.create')
    expect(call!.options).toBeUndefined()
    const params = call!.params as Record<string, any>
    const metadata = { userId: buyer.id, courseId: course.id }
    expect(params).toMatchObject({
      mode: 'payment',
      customer: stripe.list('customer')[0]!.id,
      client_reference_id: buyer.id,
      metadata,
      payment_intent_data: { metadata },
      success_url: 'https://shop.example.com/checkout/success?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://shop.example.com/courses/game-feel-that-sticks',
    })
    expect(params.line_items[0].price_data).toMatchObject({ currency: 'gbp', unit_amount: 3900 })
    expect(params).not.toHaveProperty('payment_method_types')
    expect(params.payment_intent_data).not.toHaveProperty('application_fee_amount')

    // The customer is remembered per user.
    await createCourseCheckout(deps, {
      school,
      user: buyer,
      isAdmin: false,
      courseId: (await createCourse(t.db, { priceAmount: 4900 })).id,
      url,
    })
    expect(stripe.callsTo('customers.create')).toHaveLength(1)
    const stored = await t.db.select().from(stripeCustomers).where(eq(stripeCustomers.userId, buyer.id))
    expect(stored).toHaveLength(1)
  })

  it('refuses courses that cannot be bought', async () => {
    const { school, buyer, deps } = await setup()
    const draft = await createCourse(t.db, { status: 'draft' })
    const free = await createCourse(t.db, { priceAmount: 0 })
    const owned = await createCourse(t.db)
    await grantEntitlement(t.db, { userId: buyer.id, scope: 'course', courseId: owned.id, source: 'grant' })
    const args = { school, user: buyer, isAdmin: false, url }
    await rejects(createCourseCheckout(deps, { ...args, courseId: draft.id }), 'not_found')
    await rejects(createCourseCheckout(deps, { ...args, courseId: free.id }), 'not_for_sale')
    await rejects(createCourseCheckout(deps, { ...args, courseId: owned.id }), 'already_owned')
    await rejects(
      createCourseCheckout(deps, { ...args, isAdmin: true, courseId: (await createCourse(t.db)).id }),
      'already_owned',
    )
  })
})

describe('createSubscriptionCheckout', () => {
  it('creates the Product and Price lazily, stores them and reuses them', async () => {
    const { school, buyer, stripe, deps } = await setup()
    const plan = await createPlan(t.db, { amount: 1200, interval: 'month' })
    await createSubscriptionCheckout(deps, { school, user: buyer, isAdmin: false, planId: plan.id, url })
    const [stored] = await t.db.select().from(plans).where(eq(plans.id, plan.id))
    expect(stored!.stripeProductId).toMatch(/^prod_/)
    expect(stored!.stripePriceId).toMatch(/^price_/)
    const [priceCall] = stripe.callsTo('prices.create')
    expect(priceCall!.params).toMatchObject({ unit_amount: 1200, currency: 'gbp', recurring: { interval: 'month' } })

    const [call] = stripe.callsTo('checkout.sessions.create')
    const metadata = { userId: buyer.id, planId: plan.id }
    expect(call!.params).toMatchObject({
      mode: 'subscription',
      line_items: [{ quantity: 1, price: stored!.stripePriceId }],
      subscription_data: { metadata },
      metadata,
      cancel_url: 'https://shop.example.com/all-access',
    })
    expect(call!.params).not.toHaveProperty('payment_method_types')

    const other = await createUser(t.db)
    await createSubscriptionCheckout(deps, { school, user: other, isAdmin: false, planId: plan.id, url })
    expect(stripe.callsTo('prices.create')).toHaveLength(1)

    // A yearly plan shares the product; a price change makes a new Price.
    const yearly = await createPlan(t.db, { amount: 12000, interval: 'year' })
    await createSubscriptionCheckout(deps, {
      school,
      user: await createUser(t.db),
      isAdmin: false,
      planId: yearly.id,
      url,
    })
    expect(stripe.callsTo('products.create')).toHaveLength(1)
    await t.db.update(plans).set({ amount: 1500, stripePriceId: null }).where(eq(plans.id, plan.id))
    await createSubscriptionCheckout(deps, {
      school,
      user: await createUser(t.db),
      isAdmin: false,
      planId: plan.id,
      url,
    })
    const [changed] = await t.db.select().from(plans).where(eq(plans.id, plan.id))
    expect(changed!.stripePriceId).not.toBe(stored!.stripePriceId)
    expect(stripe.callsTo('prices.create').at(-1)!.params).toMatchObject({ unit_amount: 1500 })
  })

  it('blocks a second live subscription and inactive plans', async () => {
    const { school, buyer, deps } = await setup()
    const plan = await createPlan(t.db)
    await createSubscription(t.db, plan, buyer, { status: 'past_due' })
    await rejects(
      createSubscriptionCheckout(deps, { school, user: buyer, isAdmin: false, planId: plan.id, url }),
      'already_subscribed',
    )
    const inactive = await createPlan(t.db, { interval: 'year', active: false })
    await rejects(
      createSubscriptionCheckout(deps, { school, user: buyer, isAdmin: false, planId: inactive.id, url }),
      'not_found',
    )
  })

  it('allows a new subscription after the old one was cancelled', async () => {
    const { school, buyer, deps } = await setup()
    const plan = await createPlan(t.db)
    await createSubscription(t.db, plan, buyer, { status: 'canceled' })
    await expect(
      createSubscriptionCheckout(deps, { school, user: buyer, isAdmin: false, planId: plan.id, url }),
    ).resolves.toEqual({ url: 'https://checkout.stripe.test/pay' })
  })
})

describe('double purchases', () => {
  it('a second Buy within 30 minutes reuses the open Checkout Session', async () => {
    const { school, buyer, stripe, deps } = await setup()
    let now = new Date('2026-11-20T12:00:00Z')
    const clocked = { ...deps, now: () => now }
    const course = await createCourse(t.db, { priceAmount: 3900 })
    const args = { school, user: buyer, isAdmin: false, courseId: course.id, url }
    const first = await createCourseCheckout(clocked, args)
    now = new Date(now.getTime() + 10 * 60_000)
    expect(await createCourseCheckout(clocked, args)).toEqual(first)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(1)
    // reuse only for the same buyer
    await createCourseCheckout(clocked, { ...args, user: await createUser(t.db) })
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(2)
    // after 30 minutes a new session is made
    now = new Date(now.getTime() + 25 * 60_000)
    await createCourseCheckout(clocked, args)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(3)
  })

  it('does not reuse an expired session or one for an old price, and refuses after payment', async () => {
    const { school, buyer, stripe, deps } = await setup()
    const course = await createCourse(t.db, { priceAmount: 3900 })
    const args = { school, user: buyer, isAdmin: false, courseId: course.id, url }
    await createCourseCheckout(deps, args)
    const [made] = stripe.list('session')
    stripe.patch('session', made!.id, { status: 'expired' })
    await createCourseCheckout(deps, args)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(2)

    const second = stripe.list('session')[1]!
    stripe.patch('session', second.id, { amount_total: 3900 })
    await t.db.update(courses).set({ priceAmount: 4900 }).where(eq(courses.id, course.id))
    const repriced = { ...args }
    await createCourseCheckout(deps, repriced)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(3)

    const third = stripe.list('session')[2]!
    stripe.patch('session', third.id, { status: 'complete' })
    await rejects(createCourseCheckout(deps, args), 'already_owned')
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(3)
  })

  it('reuses an open All access session and treats incomplete subscriptions as existing', async () => {
    const { school, buyer, stripe, deps } = await setup()
    const plan = await createPlan(t.db)
    const args = { school, user: buyer, isAdmin: false, planId: plan.id, url }
    await createSubscriptionCheckout(deps, args)
    await createSubscriptionCheckout(deps, args)
    expect(stripe.callsTo('checkout.sessions.create')).toHaveLength(1)

    const other = await createUser(t.db)
    await createSubscription(t.db, plan, other, { status: 'incomplete' })
    await rejects(createSubscriptionCheckout(deps, { ...args, user: other }), 'already_subscribed')
  })
})

describe('createBillingPortal', () => {
  it('creates one portal configuration and a session returning to /library', async () => {
    const { school, buyer, stripe, deps } = await setup()
    await t.db.insert(stripeCustomers).values({ userId: buyer.id, stripeCustomerId: 'cus_portal' })
    await createBillingPortal(deps, { school, user: buyer, url })
    const [row] = await t.db.select().from(schoolTable).where(eq(schoolTable.id, school.id))
    expect(row!.stripePortalConfigurationId).toMatch(/^bpc_/)
    await createBillingPortal(deps, { school: row!, user: buyer, url })
    expect(stripe.callsTo('billingPortal.configurations.create')).toHaveLength(1)
    const sessions = stripe.callsTo('billingPortal.sessions.create')
    expect(sessions).toHaveLength(2)
    expect(sessions[1]!.params).toEqual({
      customer: 'cus_portal',
      configuration: row!.stripePortalConfigurationId,
      return_url: 'https://shop.example.com/library',
    })
  })
})
