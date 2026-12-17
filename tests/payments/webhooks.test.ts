import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  activity,
  entitlements,
  orders,
  subscriptions,
  webhookEvents,
  type Course,
  type Plan,
  type School as SchoolRow,
  type User,
} from '#/db/schema'
import { formatDate } from '#/lib/format'
import { canAccessCourse, hasAllAccess } from '#/server/entitlements'
import { handleStripeWebhookRequest, processStripeEvent } from '#/server/payments/webhooks'
import { invalidateSchoolCache } from '#/server/school'
import { createCourse, createPlan, createSchool, createTestDb, createUser, type TestDb } from '../helpers/db'
import { FakeStripe, makeDeps, makeEvent, subscriptionObject } from './fake-stripe'

const DAY = 86_400_000
const NOW = new Date('2026-11-20T12:00:00Z')

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
  invalidateSchoolCache()
})
afterEach(() => t.cleanup())

interface School {
  school: SchoolRow
  course: Course
  plan: Plan
  buyer: User
}

/** The school with one course, a monthly plan and a buyer. Call once per test. */
async function school(overrides: Partial<SchoolRow> = {}): Promise<School> {
  const row = await createSchool(t.db, { name: 'Bunny Bits', gracePeriodDays: 7, ...overrides })
  const course = await createCourse(t.db, { title: 'Game feel that sticks', priceAmount: 3900 })
  const plan = await createPlan(t.db, { amount: 1200, interval: 'month', stripePriceId: 'price_monthly' })
  const buyer = await createUser(t.db, { name: 'Tom Ellison' })
  return { school: row, course, plan, buyer }
}

function paidSession(
  stripe: FakeStripe,
  s: School,
  opts: {
    id?: string
    paymentStatus?: string
    refunded?: boolean
    disputed?: boolean
    metadata?: Record<string, string>
  } = {},
) {
  const id = opts.id ?? stripe.nextId('cs')
  const pi = `pi_${id}`
  return stripe.put('session', {
    id,
    object: 'checkout.session',
    mode: 'payment',
    payment_status: opts.paymentStatus ?? 'paid',
    status: 'complete',
    amount_total: 3900,
    currency: 'gbp',
    customer: 'cus_1',
    metadata: opts.metadata ?? { userId: s.buyer.id, courseId: s.course.id },
    payment_intent: {
      id: pi,
      object: 'payment_intent',
      latest_charge: {
        id: `ch_${id}`,
        refunded: opts.refunded ?? false,
        disputed: opts.disputed ?? false,
      },
    },
  })
}

async function allOrders() {
  return t.db.select().from(orders)
}
async function feed() {
  return (await t.db.select().from(activity)).map((a) => a.type)
}
async function courseAccess(s: School, user: User = s.buyer, now = NOW) {
  return canAccessCourse(t.db, { userId: user.id, course: s.course, now })
}
async function eventRow(id: string) {
  const [row] = await t.db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.id, `stripe:${id}`))
  return row
}

describe('checkout.session.completed (one-off)', () => {
  it('records the order, grants the course, logs and emails once', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, outbox } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    const event = makeEvent('checkout.session.completed', { id: session.id })

    expect(await processStripeEvent(deps, event)).toEqual({ status: 'processed' })
    const [order] = await allOrders()
    expect(order).toMatchObject({
      userId: s.buyer.id,
      courseId: s.course.id,
      amount: 3900,
      currency: 'gbp',
      status: 'paid',
      stripePaymentIntentId: `pi_${session.id}`,
    })
    expect(await courseAccess(s)).toBe(true)
    const [ent] = await t.db.select().from(entitlements).where(eq(entitlements.userId, s.buyer.id))
    expect(ent).toMatchObject({ source: 'purchase', sourceId: order!.id, scope: 'course' })
    expect(await feed()).toEqual(['order.paid'])
    expect(outbox.sent).toHaveLength(1)
    expect(outbox.sent[0]!.to).toBe(s.buyer.email)
    expect(outbox.sent[0]!.subject).toContain('Game feel that sticks')
    expect(outbox.sent[0]!.text).toContain('/library')
    // Retrieved with the PI expanded.
    expect(stripe.callsTo('checkout.sessions.retrieve')[0]!.params).toEqual({
      expand: ['payment_intent.latest_charge'],
    })
    expect((await eventRow(event.id))?.status).toBe('processed')
  })

  it('treats a duplicate delivery and a twin event as no-ops', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, outbox } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    const event = makeEvent('checkout.session.completed', { id: session.id })
    await processStripeEvent(deps, event)
    expect(await processStripeEvent(deps, event)).toEqual({ status: 'duplicate' })
    const twin = makeEvent('checkout.session.async_payment_succeeded', { id: session.id })
    expect(await processStripeEvent(deps, twin)).toEqual({ status: 'processed' })
    expect(await allOrders()).toHaveLength(1)
    expect(outbox.sent).toHaveLength(1)
    expect(await feed()).toEqual(['order.paid'])
    // Only one stripe:{id} row per event.
    expect(stripe.callsTo('checkout.sessions.retrieve')).toHaveLength(2)
  })

  it('two simultaneous deliveries of one event: one order, one entitlement, one receipt', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, outbox } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    const event = makeEvent('checkout.session.completed', { id: session.id })
    const outcomes = await Promise.all([
      processStripeEvent(deps, event),
      processStripeEvent(deps, event),
      processStripeEvent(deps, event),
    ])
    expect(outcomes.map((o) => o.status).sort()).toEqual(['duplicate', 'duplicate', 'processed'])
    expect(await allOrders()).toHaveLength(1)
    const ents = await t.db.select().from(entitlements).where(eq(entitlements.userId, s.buyer.id))
    expect(ents).toHaveLength(1)
    expect(outbox.sent).toHaveLength(1)
    expect(await feed()).toEqual(['order.paid'])
    expect(stripe.callsTo('checkout.sessions.retrieve')).toHaveLength(1)
    expect((await eventRow(event.id))?.status).toBe('processed')
  })

  it('a stale in-progress claim is taken over; a fresh one is not', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, setNow } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    const event = makeEvent('checkout.session.completed', { id: session.id })
    // A worker claimed it and died.
    await t.db.insert(webhookEvents).values({
      id: `stripe:${event.id}`,
      provider: 'stripe',
      type: event.type,
      payload: '{}',
      status: 'processing',
      receivedAt: NOW,
      claimedAt: NOW,
    })
    setNow(new Date(NOW.getTime() + 60_000))
    expect(await processStripeEvent(deps, event)).toEqual({ status: 'duplicate' })
    setNow(new Date(NOW.getTime() + 6 * 60_000))
    expect(await processStripeEvent(deps, event)).toEqual({ status: 'processed' })
    expect(await allOrders()).toHaveLength(1)
  })

  it('waits for delayed payments and never grants on async failure', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s, { paymentStatus: 'unpaid' })
    const completed = makeEvent('checkout.session.completed', { id: session.id })
    expect(await processStripeEvent(deps, completed)).toMatchObject({ status: 'ignored' })
    expect(await allOrders()).toHaveLength(0)

    const failed = makeEvent('checkout.session.async_payment_failed', { id: session.id })
    expect(await processStripeEvent(deps, failed)).toMatchObject({ status: 'ignored' })
    expect(await courseAccess(s)).toBe(false)

    stripe.patch('session', session.id, { payment_status: 'paid' })
    const succeeded = makeEvent('checkout.session.async_payment_succeeded', { id: session.id })
    expect(await processStripeEvent(deps, succeeded)).toEqual({ status: 'processed' })
    expect(await courseAccess(s)).toBe(true)
  })
})

describe('refunds', () => {
  it('a full refund marks the order refunded and removes access; replays do not restore it', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    const completed = makeEvent('checkout.session.completed', { id: session.id })
    await processStripeEvent(deps, completed)
    expect(await courseAccess(s)).toBe(true)

    const charge = stripe.put('charge', {
      id: `ch_${session.id}`,
      payment_intent: `pi_${session.id}`,
      amount: 3900,
      amount_refunded: 3900,
      refunded: true,
      currency: 'gbp',
    })
    expect(await processStripeEvent(deps, makeEvent('charge.refunded', { id: charge.id }))).toEqual({
      status: 'processed',
    })
    const [order] = await allOrders()
    expect(order!.status).toBe('refunded')
    expect(await courseAccess(s)).toBe(false)
    const [ent] = await t.db.select().from(entitlements).where(eq(entitlements.sourceId, order!.id))
    expect(ent).toMatchObject({ status: 'revoked', revokedReason: 'refunded' })
    expect(await feed()).toEqual(['order.paid', 'order.refunded'])

    // A late twin of checkout.session.completed must not grant again.
    stripe.patch('session', session.id, {
      payment_intent: { id: `pi_${session.id}`, latest_charge: { refunded: true } },
    })
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: session.id }))
    expect(await courseAccess(s)).toBe(false)
    // A second refund event changes nothing.
    await processStripeEvent(deps, makeEvent('charge.refunded', { id: charge.id }))
    expect(await feed()).toEqual(['order.paid', 'order.refunded'])
  })

  it('buying again after a refund grants access through a new order; the refunded one stays revoked', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const first = paidSession(stripe, s)
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: first.id }))
    stripe.put('charge', {
      id: `ch_${first.id}`,
      payment_intent: `pi_${first.id}`,
      amount: 3900,
      amount_refunded: 3900,
      refunded: true,
      currency: 'gbp',
    })
    await processStripeEvent(deps, makeEvent('charge.refunded', { id: `ch_${first.id}` }))
    expect(await courseAccess(s)).toBe(false)

    const second = paidSession(stripe, s)
    expect(await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: second.id }))).toEqual({
      status: 'processed',
    })
    expect(await courseAccess(s)).toBe(true)
    const rows = await allOrders()
    expect(rows.map((o) => o.status).sort()).toEqual(['paid', 'refunded'])
    const ents = await t.db.select().from(entitlements).where(eq(entitlements.userId, s.buyer.id))
    const refundedOrder = rows.find((o) => o.status === 'refunded')!
    expect(ents.find((e) => e.sourceId === refundedOrder.id)?.status).toBe('revoked')

    // A late replay of the first purchase must not bring the refunded order back.
    await processStripeEvent(deps, makeEvent('charge.refunded', { id: `ch_${first.id}` }))
    expect(await courseAccess(s)).toBe(true)
    expect((await allOrders()).find((o) => o.id === refundedOrder.id)?.status).toBe('refunded')
  })

  it('a paid session for a course or user that no longer exists records nothing and grants nothing', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, outbox } = makeDeps(t.db, stripe, NOW)
    for (const metadata of [
      { userId: s.buyer.id, courseId: 'course_deleted' },
      { userId: 'user_deleted', courseId: s.course.id },
    ]) {
      const session = paidSession(stripe, s, { metadata })
      const event = makeEvent('checkout.session.completed', { id: session.id })
      expect(await processStripeEvent(deps, event)).toMatchObject({ status: 'ignored' })
      expect((await eventRow(event.id))?.status).toBe('ignored')
    }
    expect(await allOrders()).toHaveLength(0)
    expect(await courseAccess(s)).toBe(false)
    expect(outbox.sent).toHaveLength(0)
  })

  it('a partial refund keeps access', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: session.id }))
    const charge = stripe.put('charge', {
      id: 'ch_partial',
      payment_intent: `pi_${session.id}`,
      amount: 3900,
      amount_refunded: 1000,
      refunded: false,
      currency: 'gbp',
    })
    await processStripeEvent(deps, makeEvent('charge.refunded', { id: charge.id }))
    expect((await allOrders())[0]!.status).toBe('paid')
    expect(await courseAccess(s)).toBe(true)
    expect(await feed()).toEqual(['order.paid', 'order.partially_refunded'])
  })

  it('a refund that arrives before checkout.session.completed still ends refunded', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, outbox } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s, { refunded: true })
    stripe.put('charge', {
      id: 'ch_early',
      payment_intent: `pi_${session.id}`,
      amount: 3900,
      amount_refunded: 3900,
      refunded: true,
      currency: 'gbp',
    })
    expect(await processStripeEvent(deps, makeEvent('charge.refunded', { id: 'ch_early' }))).toMatchObject({
      status: 'ignored',
    })
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: session.id }))
    expect((await allOrders())[0]!.status).toBe('refunded')
    expect(await courseAccess(s)).toBe(false)
    expect(outbox.sent).toHaveLength(0)
  })

  it('subscription refunds do not revoke: the subscription status drives access', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    stripe.put(
      'subscription',
      subscriptionObject({
        id: 'sub_refund',
        customer: 'cus_r',
        status: 'active',
        periodEnd: new Date(NOW.getTime() + 20 * DAY),
        metadata: { userId: s.buyer.id, planId: s.plan.id },
      }),
    )
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_refund' }))
    stripe.put('charge', {
      id: 'ch_sub',
      payment_intent: 'pi_invoice',
      amount: 1200,
      amount_refunded: 1200,
      refunded: true,
      currency: 'gbp',
    })
    expect(await processStripeEvent(deps, makeEvent('charge.refunded', { id: 'ch_sub' }))).toMatchObject({
      status: 'ignored',
    })
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(true)
  })
})

describe('disputes', () => {
  it('removes access when opened and restores it when won', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: session.id }))
    stripe.put('dispute', {
      id: 'dp_1',
      charge: `ch_${session.id}`,
      payment_intent: `pi_${session.id}`,
      status: 'needs_response',
      amount: 3900,
    })
    await processStripeEvent(deps, makeEvent('charge.dispute.created', { id: 'dp_1' }))
    expect((await allOrders())[0]!.status).toBe('disputed')
    expect(await courseAccess(s)).toBe(false)

    stripe.patch('dispute', 'dp_1', { status: 'won' })
    await processStripeEvent(deps, makeEvent('charge.dispute.closed', { id: 'dp_1' }))
    expect((await allOrders())[0]!.status).toBe('paid')
    expect(await courseAccess(s)).toBe(true)
    expect(await feed()).toEqual(['order.paid', 'order.disputed', 'order.dispute_won'])
  })

  it('keeps access removed when the dispute is lost, and finds the order through the charge', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: session.id }))
    stripe.put('charge', { id: 'ch_d2', payment_intent: `pi_${session.id}`, amount: 3900 })
    stripe.put('dispute', { id: 'dp_2', charge: 'ch_d2', payment_intent: null, status: 'lost' })
    // closed arrives first (out of order); created afterwards changes nothing.
    await processStripeEvent(deps, makeEvent('charge.dispute.closed', { id: 'dp_2' }))
    await processStripeEvent(deps, makeEvent('charge.dispute.created', { id: 'dp_2' }))
    expect((await allOrders())[0]!.status).toBe('disputed')
    expect(await courseAccess(s)).toBe(false)
  })
})

describe('subscriptions', () => {
  function putSub(
    stripe: FakeStripe,
    s: School,
    id: string,
    status: string,
    periodEnd: Date,
    extra: Partial<Parameters<typeof subscriptionObject>[0]> = {},
  ) {
    return stripe.put(
      'subscription',
      subscriptionObject({
        id,
        customer: `cus_${id}`,
        status,
        periodEnd,
        metadata: { userId: s.buyer.id, planId: s.plan.id },
        priceId: s.plan.stripePriceId ?? undefined,
        ...extra,
      }),
    )
  }

  it('checkout.session.completed in subscription mode syncs the subscription', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const periodEnd = new Date(NOW.getTime() + 30 * DAY)
    putSub(stripe, s, 'sub_a', 'active', periodEnd)
    stripe.put('session', {
      id: 'cs_sub_a',
      mode: 'subscription',
      payment_status: 'paid',
      subscription: 'sub_a',
      metadata: { userId: s.buyer.id, planId: s.plan.id },
    })
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: 'cs_sub_a' }))
    const [row] = await t.db.select().from(subscriptions)
    expect(row).toMatchObject({
      stripeSubscriptionId: 'sub_a',
      status: 'active',
      planId: s.plan.id,
      userId: s.buyer.id,
      stripeCustomerId: 'cus_sub_a',
      cancelAtPeriodEnd: false,
    })
    expect(row!.currentPeriodEnd?.getTime()).toBe(Math.floor(periodEnd.getTime() / 1000) * 1000)
    const [ent] = await t.db.select().from(entitlements).where(eq(entitlements.sourceId, row!.id))
    expect(ent!.scope).toBe('all_access')
    expect(ent!.expiresAt!.getTime()).toBe(row!.currentPeriodEnd!.getTime() + 7 * DAY)
    expect(await courseAccess(s)).toBe(true)
    expect(await feed()).toEqual(['subscription.created'])
  })

  it('subscription.updated before checkout.session.completed ends in the same state', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    putSub(stripe, s, 'sub_b', 'active', new Date(NOW.getTime() + 30 * DAY))
    stripe.put('session', {
      id: 'cs_sub_b',
      mode: 'subscription',
      payment_status: 'paid',
      subscription: 'sub_b',
      metadata: { userId: s.buyer.id, planId: s.plan.id },
    })
    await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_b' }))
    await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: 'cs_sub_b' }))
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_b' }))
    const rows = await t.db.select().from(subscriptions)
    expect(rows).toHaveLength(1)
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(true)
    expect(await feed()).toEqual(['subscription.created'])
  })

  it('deleted before created: the current (canceled) state wins', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    putSub(stripe, s, 'sub_c', 'canceled', new Date(NOW.getTime() + 30 * DAY))
    await processStripeEvent(deps, makeEvent('customer.subscription.deleted', { id: 'sub_c' }))
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_c' }))
    const [row] = await t.db.select().from(subscriptions)
    expect(row!.status).toBe('canceled')
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(false)
    expect(await feed()).toEqual([])
  })

  it('past_due keeps access for the grace period, then lapses', async () => {
    const stripe = new FakeStripe()
    const s = await school({ gracePeriodDays: 7 })
    const { deps } = makeDeps(t.db, stripe, NOW)
    // A failed renewal: Stripe has already moved the period on.
    const paidEnd = new Date(NOW.getTime() - 3 * DAY)
    const unpaidEnd = new Date(paidEnd.getTime() + 30 * DAY)
    putSub(stripe, s, 'sub_d', 'past_due', unpaidEnd, { periodStart: paidEnd })
    await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_d' }))
    expect(await courseAccess(s, s.buyer, NOW)).toBe(true)
    expect(await courseAccess(s, s.buyer, new Date(NOW.getTime() + 3 * DAY))).toBe(true)
    expect(await courseAccess(s, s.buyer, new Date(NOW.getTime() + 5 * DAY))).toBe(false)

    // With no grace period, access ends with the last paid period.
    await createSchool(t.db, { gracePeriodDays: 0 })
    invalidateSchoolCache()
    const strict = { ...s, buyer: await createUser(t.db) }
    putSub(stripe, strict, 'sub_e', 'past_due', unpaidEnd, { periodStart: paidEnd })
    await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_e' }))
    expect(await courseAccess(strict, strict.buyer, NOW)).toBe(false)
  })

  describe('failed renewals never extend access', () => {
    const allAccessExpiry = async () => {
      const [row] = await t.db
        .select({ expiresAt: entitlements.expiresAt, status: entitlements.status })
        .from(entitlements)
        .where(eq(entitlements.scope, 'all_access'))
      return row
    }

    async function activeSubscriber(id: string, grace = 3) {
      const stripe = new FakeStripe()
      const s = await school({ gracePeriodDays: grace })
      const clock = makeDeps(t.db, stripe, NOW)
      const t0 = new Date(NOW.getTime() - 25 * DAY)
      const t1 = new Date(NOW.getTime() + 5 * DAY)
      putSub(stripe, s, id, 'active', t1, { periodStart: t0 })
      await processStripeEvent(clock.deps, makeEvent('customer.subscription.created', { id }))
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(t1.getTime() + grace * DAY)
      return { stripe, s, ...clock, t1 }
    }

    it('renewal fails: access ends at the old period end + grace, not the new period end', async () => {
      const { stripe, s, deps, setNow, outbox, t1 } = await activeSubscriber('sub_m1a')
      const t2 = new Date(t1.getTime() + 30 * DAY)
      setNow(new Date(t1.getTime() + 60_000))
      stripe.patch(
        'subscription',
        'sub_m1a',
        subscriptionObject({
          id: 'sub_m1a',
          customer: 'cus_sub_m1a',
          status: 'past_due',
          periodStart: t1,
          periodEnd: t2,
          metadata: { userId: s.buyer.id, planId: s.plan.id },
        }),
      )
      stripe.put('invoice', { id: 'in_m1a', status: 'open', amount_due: 1200, currency: 'gbp' })
      await processStripeEvent(
        deps,
        makeEvent('invoice.payment_failed', {
          id: 'in_m1a',
          parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_m1a' } },
        }),
      )
      const graceEnd = new Date(t1.getTime() + 3 * DAY)
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(graceEnd.getTime())
      expect(await hasAllAccess(t.db, s.buyer.id, new Date(graceEnd.getTime() - 1))).toBe(true)
      expect(await hasAllAccess(t.db, s.buyer.id, new Date(graceEnd.getTime() + 1))).toBe(false)
      // the email promises the same date, not the unpaid period's end
      expect(outbox.sent).toHaveLength(1)
      expect(outbox.sent[0]!.text).toContain(formatDate(graceEnd, { year: true }))
      expect(outbox.sent[0]!.text).not.toContain(formatDate(new Date(t2.getTime() + 3 * DAY), { year: true }))
    })

    it('repeated past_due events do not move the expiry later', async () => {
      const { stripe, s, deps, setNow, t1 } = await activeSubscriber('sub_m1b')
      const meta = { userId: s.buyer.id, planId: s.plan.id }
      stripe.patch(
        'subscription',
        'sub_m1b',
        subscriptionObject({
          id: 'sub_m1b',
          customer: 'cus',
          status: 'past_due',
          periodStart: t1,
          periodEnd: new Date(t1.getTime() + 30 * DAY),
          metadata: meta,
        }),
      )
      setNow(new Date(t1.getTime() + DAY))
      for (let i = 0; i < 4; i++) {
        await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_m1b' }))
      }
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(t1.getTime() + 3 * DAY)
      const [row] = await t.db.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, 'sub_m1b'))
      expect(row!.paidThrough?.getTime()).toBe(t1.getTime())
    })

    it('payment recovers: access extends to the new period end + grace', async () => {
      const { stripe, s, deps, setNow, t1 } = await activeSubscriber('sub_m1c')
      const meta = { userId: s.buyer.id, planId: s.plan.id }
      const t2 = new Date(t1.getTime() + 30 * DAY)
      stripe.patch(
        'subscription',
        'sub_m1c',
        subscriptionObject({
          id: 'sub_m1c',
          customer: 'cus',
          status: 'past_due',
          periodStart: t1,
          periodEnd: t2,
          metadata: meta,
        }),
      )
      setNow(new Date(t1.getTime() + DAY))
      await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_m1c' }))
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(t1.getTime() + 3 * DAY)
      stripe.patch('subscription', 'sub_m1c', { status: 'active' })
      stripe.put('invoice', { id: 'in_m1c', status: 'paid', amount_due: 1200, currency: 'gbp' })
      await processStripeEvent(
        deps,
        makeEvent('invoice.paid', {
          id: 'in_m1c',
          parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_m1c' } },
        }),
      )
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(t2.getTime() + 3 * DAY)
      expect(await hasAllAccess(t.db, s.buyer.id, new Date(t2.getTime()))).toBe(true)
    })

    it('dunning leaves it past_due for months: access stays ended', async () => {
      const { stripe, s, deps, setNow, t1 } = await activeSubscriber('sub_m1d')
      const meta = { userId: s.buyer.id, planId: s.plan.id }
      for (let month = 1; month <= 4; month++) {
        const start = new Date(t1.getTime() + (month - 1) * 30 * DAY)
        const end = new Date(start.getTime() + 30 * DAY)
        stripe.patch(
          'subscription',
          'sub_m1d',
          subscriptionObject({
            id: 'sub_m1d',
            customer: 'cus',
            status: 'past_due',
            periodStart: start,
            periodEnd: end,
            metadata: meta,
          }),
        )
        const at = new Date(start.getTime() + 60_000)
        setNow(at)
        await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_m1d' }))
        expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(t1.getTime() + 3 * DAY)
        if (month > 1) expect(await hasAllAccess(t.db, s.buyer.id, at)).toBe(false)
      }
      // Stripe finally gives up and marks it unpaid: still no access
      stripe.patch('subscription', 'sub_m1d', { status: 'unpaid' })
      await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_m1d' }))
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(t1.getTime() + 3 * DAY)
    })

    it('a first-seen past_due subscription gets the unpaid period start + grace, never its end', async () => {
      const stripe = new FakeStripe()
      const s = await school({ gracePeriodDays: 3 })
      const { deps } = makeDeps(t.db, stripe, NOW)
      const start = new Date(NOW.getTime() - DAY)
      putSub(stripe, s, 'sub_m1e', 'past_due', new Date(start.getTime() + 30 * DAY), { periodStart: start })
      await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_m1e' }))
      expect((await allAccessExpiry())?.expiresAt?.getTime()).toBe(start.getTime() + 3 * DAY)
    })
  })

  it('flags a second live subscription for the same student once', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const end = new Date(NOW.getTime() + 30 * DAY)
    putSub(stripe, s, 'sub_dup1', 'active', end)
    putSub(stripe, s, 'sub_dup2', 'active', end)
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_dup1' }))
    expect((await feed()).filter((f) => f === 'subscription.duplicate')).toHaveLength(0)
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_dup2' }))
    await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_dup1' }))
    await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_dup2' }))
    expect((await feed()).filter((f) => f === 'subscription.duplicate')).toHaveLength(1)
    const [entry] = await t.db.select().from(activity).where(eq(activity.type, 'subscription.duplicate'))
    expect(entry!.detail).toContain(s.buyer.name)
  })

  it('cancellation removes access and re-subscribing restores it', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const periodEnd = new Date(NOW.getTime() + 10 * DAY)
    putSub(stripe, s, 'sub_f', 'active', periodEnd)
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_f' }))
    stripe.patch('subscription', 'sub_f', { cancel_at_period_end: true })
    await processStripeEvent(deps, makeEvent('customer.subscription.updated', { id: 'sub_f' }))
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(true)
    stripe.patch('subscription', 'sub_f', { status: 'canceled' })
    await processStripeEvent(deps, makeEvent('customer.subscription.deleted', { id: 'sub_f' }))
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(false)

    putSub(stripe, s, 'sub_g', 'active', new Date(NOW.getTime() + 30 * DAY))
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_g' }))
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(true)
    expect(await feed()).toEqual([
      'subscription.created',
      'subscription.cancel_scheduled',
      'subscription.canceled',
      'subscription.created',
    ])
  })

  it('maps the plan by price id when metadata is missing, and finds the user by customer', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const { stripeCustomers } = await import('#/db/schema')
    await t.db.insert(stripeCustomers).values({ userId: s.buyer.id, stripeCustomerId: 'cus_known' })
    putSub(stripe, s, 'sub_h', 'trialing', new Date(NOW.getTime() + 14 * DAY), {
      metadata: {},
      customer: 'cus_known',
    })
    await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_h' }))
    const [row] = await t.db.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, 'sub_h'))
    expect(row).toMatchObject({ planId: s.plan.id, userId: s.buyer.id, status: 'trialing' })
  })

  it('invoice.payment_failed emails the student once per invoice; invoice.paid does not', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps, outbox } = makeDeps(t.db, stripe, NOW)
    putSub(stripe, s, 'sub_i', 'past_due', new Date(NOW.getTime() + 29 * DAY), {
      periodStart: new Date(NOW.getTime() - DAY),
    })
    stripe.put('invoice', { id: 'in_1', status: 'open', amount_due: 1200, currency: 'gbp' })
    const invoice = {
      id: 'in_1',
      parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_i', metadata: {} } },
    }
    await processStripeEvent(deps, makeEvent('invoice.payment_failed', invoice))
    await processStripeEvent(deps, makeEvent('invoice.payment_failed', invoice)) // retry attempt
    expect(outbox.sent).toHaveLength(1)
    expect(outbox.sent[0]!.to).toBe(s.buyer.email)
    expect(outbox.sent[0]!.text).toContain('Update your card')
    expect(outbox.sent[0]!.text).toContain('/library')
    expect(await hasAllAccess(t.db, s.buyer.id, NOW)).toBe(true)
    expect((await feed()).filter((f) => f === 'subscription.payment_failed')).toHaveLength(1)

    stripe.patch('subscription', 'sub_i', { status: 'active' })
    stripe.patch('invoice', 'in_1', { status: 'paid' })
    await processStripeEvent(deps, makeEvent('invoice.paid', invoice))
    const [row] = await t.db.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, 'sub_i'))
    expect(row!.status).toBe('active')
    expect(outbox.sent).toHaveLength(1)

    // A failure event processed after the invoice was paid sends nothing.
    stripe.put('invoice', { id: 'in_2', status: 'paid', amount_due: 1200, currency: 'gbp' })
    await processStripeEvent(deps, makeEvent('invoice.payment_failed', { ...invoice, id: 'in_2' }))
    expect(outbox.sent).toHaveLength(1)
  })
})

describe('routing', () => {
  it('ignores events whose metadata names a user or course that is not here', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)

    const elsewhere = paidSession(stripe, s, {
      metadata: { userId: 'user_elsewhere', courseId: 'course_elsewhere' },
    })
    expect(await processStripeEvent(deps, makeEvent('checkout.session.completed', { id: elsewhere.id }))).toMatchObject(
      {
        status: 'ignored',
      },
    )
    stripe.put(
      'subscription',
      subscriptionObject({
        id: 'sub_elsewhere',
        customer: 'cus_elsewhere',
        status: 'active',
        periodEnd: new Date(NOW.getTime() + 30 * DAY),
        metadata: { userId: 'user_elsewhere', planId: 'plan_elsewhere' },
      }),
    )
    expect(
      await processStripeEvent(deps, makeEvent('customer.subscription.created', { id: 'sub_elsewhere' })),
    ).toMatchObject({
      status: 'ignored',
    })

    expect(await allOrders()).toHaveLength(0)
    expect(await t.db.select().from(subscriptions)).toHaveLength(0)
    expect(await t.db.select().from(entitlements)).toHaveLength(0)
    expect(await feed()).toEqual([])
  })

  it('ignores connected-account events, unknown event types and the wrong mode', async () => {
    const stripe = new FakeStripe()
    await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const connected = makeEvent('checkout.session.completed', { id: 'cs_x' }, { account: 'acct_someone' })
    expect(await processStripeEvent(deps, connected)).toEqual({
      status: 'ignored',
      reason: 'event from a connected account',
    })
    expect((await eventRow(connected.id))?.status).toBe('ignored')
    const other = makeEvent('product.created', { id: 'prod_y' })
    expect(await processStripeEvent(deps, other)).toMatchObject({ status: 'ignored' })
    const test = makeEvent('checkout.session.completed', { id: 'cs_z' })
    expect(await processStripeEvent(deps, test, { livemode: true })).toMatchObject({ status: 'ignored' })
    expect(stripe.calls).toHaveLength(0)
  })

  it('records a failure, answers with an error, and retries on redelivery', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const session = paidSession(stripe, s)
    const event = makeEvent('checkout.session.completed', { id: session.id })
    stripe.failNext.set('checkout.sessions.retrieve', new Error('Stripe is down'))
    await expect(processStripeEvent(deps, event)).rejects.toThrow('Stripe is down')
    const failed = await eventRow(event.id)
    expect(failed).toMatchObject({ status: 'failed', error: 'Stripe is down' })
    expect(await processStripeEvent(deps, event)).toEqual({ status: 'processed' })
    expect((await eventRow(event.id))?.status).toBe('processed')
    expect(await courseAccess(s)).toBe(true)
  })
})

describe('handleStripeWebhookRequest', () => {
  const secret = 'whsec_test_secret'

  function signedRequest(stripe: FakeStripe, payload: string, signWith = secret) {
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: signWith })
    return new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': header, 'content-type': 'application/json' },
      body: payload,
    })
  }

  it('rejects missing and bad signatures with 400', async () => {
    const stripe = new FakeStripe()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const payload = JSON.stringify(makeEvent('product.created', { id: 'prod_x' }))
    const unsigned = new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: payload })
    expect((await handleStripeWebhookRequest(deps, unsigned, { secret, livemode: false })).status).toBe(400)
    const wrong = signedRequest(stripe, payload, 'whsec_other')
    expect((await handleStripeWebhookRequest(deps, wrong, { secret, livemode: false })).status).toBe(400)
    // A body changed after signing fails too.
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret })
    const tampered = new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': header },
      body: payload.replace('prod_x', 'prod_y'),
    })
    expect((await handleStripeWebhookRequest(deps, tampered, { secret, livemode: false })).status).toBe(400)
  })

  it('processes a signed event, then answers a duplicate with 200, and a failing handler with 500', async () => {
    const stripe = new FakeStripe()
    const s = await school()
    const { deps } = makeDeps(t.db, stripe, NOW)
    const event = makeEvent('checkout.session.completed', { id: paidSession(stripe, s).id })
    const payload = JSON.stringify(event)
    const first = await handleStripeWebhookRequest(deps, signedRequest(stripe, payload), { secret, livemode: false })
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ received: true, status: 'processed' })
    const again = await handleStripeWebhookRequest(deps, signedRequest(stripe, payload), { secret, livemode: false })
    expect(await again.json()).toEqual({ received: true, status: 'duplicate' })

    const session = paidSession(stripe, s)
    stripe.failNext.set('checkout.sessions.retrieve', new Error('boom'))
    const failing = JSON.stringify(makeEvent('checkout.session.completed', { id: session.id }))
    const res = await handleStripeWebhookRequest(deps, signedRequest(stripe, failing), { secret, livemode: false })
    expect(res.status).toBe(500)
  })
})
