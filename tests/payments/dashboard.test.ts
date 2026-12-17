import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  activity,
  courses,
  entitlements,
  orders,
  plans,
  progress,
  rateLimitCounters,
  school as schoolTable,
  subscriptions,
  user as users,
} from '#/db/schema'
import { canAccessCourse, grantEntitlement, hasAllAccess } from '#/server/entitlements'
import {
  cancelSubscription,
  grantAccess,
  pendingRefundOrderIds,
  refundOrder,
  revokeAccess,
  updateAllAccessPlan,
} from '#/server/payments/actions'
import { getCheckoutStatus } from '#/server/payments/checkout-status'
import { getStudentDetail, listStudents } from '#/server/payments/students-data'
import { PaymentError } from '#/server/payments/deps'
import { invalidateSchoolCache } from '#/server/school'
import {
  createCourse,
  createLesson,
  createPlan,
  createSchool,
  createSubscription,
  createTestDb,
  createUser,
  type TestDb,
} from '../helpers/db'
import { FakeStripe, emailOutbox, makeDeps, subscriptionObject } from './fake-stripe'

const DAY = 86_400_000
const NOW = new Date('2026-11-20T12:00:00Z')

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
  invalidateSchoolCache()
})
afterEach(() => t.cleanup())

const student = (name: string) => createUser(t.db, { name })

async function order(userId: string, courseId: string, fields: Partial<typeof orders.$inferInsert> = {}) {
  const id = `ord_${Math.random().toString(36).slice(2, 10)}`
  await t.db.insert(orders).values({
    id,
    userId,
    courseId,
    stripeCheckoutSessionId: `cs_${id}`,
    stripePaymentIntentId: `pi_${id}`,
    amount: 3900,
    currency: 'gbp',
    status: 'paid',
    createdAt: NOW,
    ...fields,
  })
  return id
}

describe('students', () => {
  it('labels access and counts the filter chips', async () => {
    await createSchool(t.db, { gracePeriodDays: 7 })
    await createUser(t.db, { name: 'The Admin', email: 'admin@example.com', role: 'admin' })
    const gameFeel = await createCourse(t.db, { title: 'Game feel that sticks' })
    const zero = await createCourse(t.db, { title: 'Pixel art from zero', priceAmount: 0 })
    const platformer = await createCourse(t.db, { title: 'Build a tiny platformer' })
    for (const c of [gameFeel, zero, platformer]) await createLesson(t.db, c)
    const plan = await createPlan(t.db)

    const priya = await student('Priya Nair')
    const sub = await createSubscription(t.db, plan, priya, { status: 'active' })
    await grantEntitlement(t.db, { userId: priya.id, scope: 'all_access', source: 'subscription', sourceId: sub.id })
    const tom = await student('Tom Ellison')
    const tomOrder = await order(tom.id, gameFeel.id)
    await grantEntitlement(t.db, {
      userId: tom.id,
      scope: 'course',
      courseId: gameFeel.id,
      source: 'purchase',
      sourceId: tomOrder,
    })
    const marta = await student('Marta Kowalska')
    const martaSub = await createSubscription(t.db, plan, marta, {
      status: 'past_due',
      currentPeriodEnd: new Date(NOW.getTime() - 3 * DAY),
    })
    await grantEntitlement(t.db, {
      userId: marta.id,
      scope: 'all_access',
      source: 'subscription',
      sourceId: martaSub.id,
      expiresAt: new Date(NOW.getTime() + 4 * DAY),
    })
    const dev = await student('Dev Patel')
    await grantEntitlement(t.db, { userId: dev.id, scope: 'course', courseId: zero.id, source: 'free' })
    const chloe = await student('Chloe Martin')
    await order(chloe.id, gameFeel.id, { status: 'refunded' })
    const ben = await student('Ben Okafor')
    await grantEntitlement(t.db, { userId: ben.id, scope: 'course', courseId: platformer.id, source: 'grant' })

    const list = await listStudents(t.db, NOW, {})
    const byName = Object.fromEntries(list.students.map((s) => [s.name, s]))
    expect(byName['Priya Nair']).toMatchObject({ access: 'all_access', coursesLabel: '3 courses' })
    expect(byName['Tom Ellison']).toMatchObject({
      access: 'bought',
      boughtCount: 1,
      coursesLabel: 'Game feel that sticks',
    })
    expect(byName['Marta Kowalska']).toMatchObject({
      access: 'payment_failing',
      coursesLabel: 'All access, retrying card',
    })
    expect(byName['Marta Kowalska']!.graceEndsAt!.getTime()).toBe(NOW.getTime() + 4 * DAY)
    expect(byName['Dev Patel']).toMatchObject({ access: 'free', coursesLabel: 'Pixel art from zero', freeOnly: true })
    expect(byName['Chloe Martin']).toMatchObject({ access: 'refunded', coursesLabel: 'Access removed' })
    expect(byName['Ben Okafor']).toMatchObject({ access: 'granted', coursesLabel: 'Build a tiny platformer' })
    expect(list.counts).toEqual({ all: 6, allAccess: 2, bought: 1, freeOnly: 1 })

    // An admin is not a student.
    expect(byName['The Admin']).toBeUndefined()

    const detail = await getStudentDetail(t.db, tom.id, NOW)
    expect(detail?.orders[0]).toMatchObject({ courseTitle: 'Game feel that sticks', status: 'paid' })
    const admin = await t.db.select().from(users).where(eq(users.email, 'admin@example.com'))
    expect(await getStudentDetail(t.db, admin[0]!.id, NOW)).toBeNull()
    expect(await getStudentDetail(t.db, 'no_such_user', NOW)).toBeNull()
  })
})

describe('students list at scale', () => {
  it('pages 50 at a time, searches and counts in SQL', async () => {
    const course = await createCourse(t.db, { title: 'Big course' })
    const lesson = await createLesson(t.db, course)
    for (let i = 0; i < 120; i++) {
      const u = await student(`Learner ${String(i).padStart(3, '0')}`)
      if (i % 3 === 0) {
        await grantEntitlement(t.db, { userId: u.id, scope: 'course', courseId: course.id, source: 'free' })
      }
      if (i === 7) {
        await t.db.insert(progress).values({
          userId: u.id,
          courseId: course.id,
          lessonId: lesson.id,
          positionSeconds: 10,
          updatedAt: new Date(NOW.getTime() - DAY),
        })
      }
    }
    await student('Percent 100%_off')

    const first = await listStudents(t.db, NOW)
    expect(first).toMatchObject({ page: 1, pageSize: 50, total: 121 })
    expect(first.students).toHaveLength(50)
    expect(first.counts).toEqual({ all: 121, allAccess: 0, bought: 0, freeOnly: 40 })
    // most recently active first, then by name
    expect(first.students[0]!.name).toBe('Learner 007')
    expect(first.students[1]!.name).toBe('Learner 000')

    const third = await listStudents(t.db, NOW, { page: 3 })
    expect(third.students).toHaveLength(21)
    const seen = new Set(
      [...first.students, ...(await listStudents(t.db, NOW, { page: 2 })).students, ...third.students].map((s) => s.id),
    )
    expect(seen.size).toBe(121)
    // a page past the end clamps to the last one
    expect((await listStudents(t.db, NOW, { page: 99 })).page).toBe(3)

    const found = await listStudents(t.db, NOW, { search: 'LEARNER 01' })
    expect(found.total).toBe(10)
    expect(found.counts.all).toBe(10)
    const free = await listStudents(t.db, NOW, { filter: 'freeOnly' })
    expect(free.total).toBe(40)
    expect(free.students.every((s) => s.freeOnly)).toBe(true)
    // % and _ are literal
    expect((await listStudents(t.db, NOW, { search: '100%_' })).students.map((s) => s.name)).toEqual([
      'Percent 100%_off',
    ])
    expect((await listStudents(t.db, NOW, { search: '%' })).total).toBe(1)
  })

  it('checks pending refunds with one Stripe call per student, whatever the number of orders', async () => {
    const stripe = new FakeStripe()
    stripe.put('refund', { id: 're_1', payment_intent: 'pi_b', status: 'pending' })
    stripe.put('refund', { id: 're_2', payment_intent: 'pi_c', status: 'failed' })
    const studentOrders = ['a', 'b', 'c', 'd', 'e'].map((x) => ({
      id: `ord_${x}`,
      status: 'paid',
      stripePaymentIntentId: `pi_${x}`,
    }))
    const ids = await pendingRefundOrderIds({ stripe: stripe.asStripe() }, studentOrders, NOW)
    expect(ids).toEqual(['ord_b'])
    expect(stripe.callsTo('refunds.list')).toHaveLength(1)
    // no paid orders, no call
    await pendingRefundOrderIds({ stripe: stripe.asStripe() }, [], NOW)
    expect(stripe.callsTo('refunds.list')).toHaveLength(1)
  })
})

describe('grant and revoke', () => {
  it('sends at most 100 access emails per day, but always grants', async () => {
    const school = await createSchool(t.db, { name: 'Mailer school' })
    const course = await createCourse(t.db)
    const outbox = emailOutbox()
    const grant = (email: string, notify = true) =>
      grantAccess(
        { db: t.db, sendEmail: outbox.sendEmail },
        { school, input: { email, target: course.id, notify }, libraryUrl: 'https://x.test/library' },
      )
    // 99 already sent today
    await t.db.insert(rateLimitCounters).values({ key: 'access-email', count: 99, windowStart: new Date() })
    expect((await grant('one@example.com')).email).toBe('sent')
    const limited = await grant('two@example.com')
    expect(limited.email).toBe('limited')
    expect(outbox.sent.map((m) => m.to)).toEqual(['one@example.com'])
    const [u] = await t.db.select().from(users).where(eq(users.email, 'two@example.com'))
    expect(await canAccessCourse(t.db, { userId: u!.id, course })).toBe(true)
    expect((await grant('three@example.com', false)).email).toBe('off')
  })

  it('creates the user and a grant entitlement, and emails when asked', async () => {
    const school = await createSchool(t.db, { name: 'Bunny Bits' })
    const course = await createCourse(t.db, { title: 'Build a tiny platformer' })
    const outbox = emailOutbox()
    const result = await grantAccess(
      { db: t.db, sendEmail: outbox.sendEmail },
      {
        school,
        input: { email: 'new.student@example.com', target: course.id, notify: true },
        libraryUrl: 'https://bunnybits.hopwise.app/library',
      },
    )
    expect(result.created).toBe(true)
    const [u] = await t.db.select().from(users).where(eq(users.email, 'new.student@example.com'))
    expect(u!.name).toBe('new.student')
    expect(await canAccessCourse(t.db, { userId: u!.id, course })).toBe(true)
    expect(outbox.sent[0]!.text).toContain('https://bunnybits.hopwise.app/library')

    // All access grant for an existing user, no email.
    const again = await grantAccess(
      { db: t.db, sendEmail: outbox.sendEmail },
      { school, input: { email: 'new.student@example.com', target: 'all_access', notify: false }, libraryUrl: '' },
    )
    expect(again.userId).toBe(u!.id)
    expect(await hasAllAccess(t.db, u!.id)).toBe(true)
    expect(outbox.sent).toHaveLength(1)

    // Revoking the All access grant leaves the course grant alone.
    const [allAccessGrant] = await t.db
      .select()
      .from(entitlements)
      .where(and(eq(entitlements.userId, u!.id), eq(entitlements.scope, 'all_access')))
    await revokeAccess(t.db, allAccessGrant!.id)
    expect(await hasAllAccess(t.db, u!.id)).toBe(false)
    expect(await canAccessCourse(t.db, { userId: u!.id, course })).toBe(true)
    const types = (await t.db.select().from(activity)).map((a) => a.type)
    expect(types).toEqual(['access.granted', 'access.granted', 'access.revoked'])
  })

  it('refuses unknown courses and revoking paid access or missing rows', async () => {
    const school = await createSchool(t.db)
    const outbox = emailOutbox()
    await expect(
      grantAccess(
        { db: t.db, sendEmail: outbox.sendEmail },
        { school, input: { email: 'x@example.com', target: 'no_such_course', notify: false }, libraryUrl: '' },
      ),
    ).rejects.toBeInstanceOf(PaymentError)
    const u = await createUser(t.db)
    const course = await createCourse(t.db)
    const purchase = await grantEntitlement(t.db, {
      userId: u.id,
      scope: 'course',
      courseId: course.id,
      source: 'purchase',
      sourceId: 'ord_x',
    })
    await expect(revokeAccess(t.db, purchase.id)).rejects.toThrow(/refunding/)
    await expect(revokeAccess(t.db, 'no_such_entitlement')).rejects.toThrow(/no longer exists/)
  })
})

describe('refund and cancel', () => {
  it('requests a full refund and leaves access to the webhook', async () => {
    const course = await createCourse(t.db)
    const u = await createUser(t.db)
    const id = await order(u.id, course.id)
    const stripe = new FakeStripe()
    await refundOrder({ db: t.db, stripe: stripe.asStripe() }, id)
    const [call] = stripe.callsTo('refunds.create')
    expect(call!.params).toMatchObject({ payment_intent: `pi_${id}`, reason: 'requested_by_customer' })
    expect(call!.params).not.toHaveProperty('refund_application_fee')
    expect(call!.options).toEqual({ idempotencyKey: `hopwise-refund-${id}` })
    const [row] = await t.db.select().from(orders).where(eq(orders.id, id))
    expect(row!.status).toBe('paid')
    await expect(refundOrder({ db: t.db, stripe: stripe.asStripe() }, 'no_such_order')).rejects.toThrow(
      /does not exist/,
    )
  })

  it('cancels at period end or now, then mirrors Stripe', async () => {
    const school = await createSchool(t.db)
    const plan = await createPlan(t.db)
    const u = await createUser(t.db)
    const row = await createSubscription(t.db, plan, u, { stripeSubscriptionId: 'sub_cancel_me' })
    const stripe = new FakeStripe()
    stripe.put(
      'subscription',
      subscriptionObject({
        id: 'sub_cancel_me',
        customer: 'cus_c',
        status: 'active',
        periodEnd: new Date(NOW.getTime() + 10 * DAY),
        metadata: { userId: u.id, planId: plan.id },
      }),
    )
    const { deps } = makeDeps(t.db, stripe, NOW)
    await cancelSubscription(deps, school, { subscriptionId: row.id, when: 'period_end' })
    expect(stripe.callsTo('subscriptions.update')[0]!.params).toEqual({ cancel_at_period_end: true })
    let [stored] = await t.db.select().from(subscriptions).where(eq(subscriptions.id, row.id))
    expect(stored!.cancelAtPeriodEnd).toBe(true)
    await cancelSubscription(deps, school, { subscriptionId: row.id, when: 'now' })
    ;[stored] = await t.db.select().from(subscriptions).where(eq(subscriptions.id, row.id))
    expect(stored!.status).toBe('canceled')
    expect(await hasAllAccess(t.db, u.id, NOW)).toBe(false)
  })
})

describe('All access plan form', () => {
  it('creates plans, changes prices without touching Stripe, switches courses and re-applies grace', async () => {
    const school = await createSchool(t.db, { gracePeriodDays: 7 })
    const a = await createCourse(t.db, { includedInAllAccess: true })
    const b = await createCourse(t.db, { includedInAllAccess: true })
    const save = (input: Partial<Parameters<typeof updateAllAccessPlan>[2]>) =>
      updateAllAccessPlan(t.db, school, {
        monthly: '12',
        yearly: '120',
        includedCourseIds: [a.id],
        autoInclude: false,
        gracePeriodDays: 7,
        ...input,
      })
    expect(await save({})).toEqual({ ok: true })
    let rows = await t.db.select().from(plans)
    expect(rows.map((p) => [p.interval, p.amount, p.active]).sort()).toEqual([
      ['month', 1200, true],
      ['year', 12000, true],
    ])
    const [cb] = await t.db.select().from(courses).where(eq(courses.id, b.id))
    expect(cb!.includedInAllAccess).toBe(false)

    const monthly = rows.find((p) => p.interval === 'month')!
    await t.db.update(plans).set({ stripePriceId: 'price_old' }).where(eq(plans.id, monthly.id))
    const u = await createUser(t.db)
    const sub = await createSubscription(t.db, monthly, u, { currentPeriodEnd: NOW })
    expect(await save({ monthly: '15', yearly: '', gracePeriodDays: 14 })).toEqual({ ok: true })
    rows = await t.db.select().from(plans)
    expect(rows.find((p) => p.interval === 'month')).toMatchObject({ amount: 1500, stripePriceId: null, active: true })
    expect(rows.find((p) => p.interval === 'year')!.active).toBe(false)
    const [ent] = await t.db.select().from(entitlements).where(eq(entitlements.sourceId, sub.id))
    expect(ent!.expiresAt!.getTime()).toBe(NOW.getTime() + 14 * DAY)
    const [schoolRow] = await t.db.select().from(schoolTable).where(eq(schoolTable.id, school.id))
    expect(schoolRow).toMatchObject({ gracePeriodDays: 14, allAccessAutoInclude: false })

    expect(await save({ monthly: 'abc', yearly: '0.5', gracePeriodDays: 5 })).toEqual({
      ok: false,
      errors: {
        monthly: 'Enter a price like 12 or 12.50.',
        yearly: 'Use at least £1.',
        gracePeriodDays: 'Choose one of the listed grace periods.',
      },
    })
  })
})

describe('checkout status (success page)', () => {
  it('reports ready only once the webhook has granted access, and only to the buyer', async () => {
    const course = await createCourse(t.db, { slug: 'game-feel', title: 'Game feel' })
    const u = await createUser(t.db)
    const stripe = new FakeStripe()
    stripe.put('session', {
      id: 'cs_success',
      mode: 'payment',
      status: 'complete',
      payment_status: 'paid',
      metadata: { userId: u.id, courseId: course.id },
    })
    const deps = { db: t.db, stripe: stripe.asStripe() }
    const ask = (userId: string) => getCheckoutStatus(deps, { userId, sessionId: 'cs_success' })
    expect(await ask(u.id)).toEqual({ status: 'pending', kind: 'course' })
    expect(await ask('someone_else')).toEqual({ status: 'not_found' })

    const orderId = await order(u.id, course.id, { stripeCheckoutSessionId: 'cs_success' })
    await grantEntitlement(t.db, {
      userId: u.id,
      scope: 'course',
      courseId: course.id,
      source: 'purchase',
      sourceId: orderId,
    })
    expect(await ask(u.id)).toEqual({
      status: 'ready',
      kind: 'course',
      course: { slug: 'game-feel', title: 'Game feel' },
    })
    // Polling never writes.
    expect(stripe.calls.every((c) => c.method === 'checkout.sessions.retrieve')).toBe(true)
  })
})
