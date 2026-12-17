import { and, eq, inArray, lt, or, type SQL } from 'drizzle-orm'
import {
  courses,
  orders,
  plans,
  stripeCustomers,
  subscriptions,
  user as users,
  PLAN_INTERVALS,
  webhookEvents,
  type Order,
  type Plan,
  type Subscription,
  type School,
} from '#/db/schema'
import { createId } from '#/lib/id'
import { formatDate } from '#/lib/format'
import { formatMoney } from '#/lib/money'
import { logActivity } from '#/server/activity'
import { recordRedemption } from './discounts'
import { fromWithName, renderEmail } from '#/server/email'
import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  grantEntitlement,
  nextPaidThrough,
  revokeEntitlements,
  setSubscriptionEntitlement,
} from '#/server/entitlements'
import { getSchool, siteUrl } from '#/server/school'
import type { PaymentDeps } from './deps'
import { idOf, type Stripe } from './stripe'

/**
 * - Every event is recorded in `webhook_events` (`stripe:{event.id}`) and
 *   claimed atomically before it is handled. A duplicate of a processed,
 *   ignored or in-progress event is a no-op; a failed one is retried.
 * - Course, plan and user ids in metadata must exist here, so events for
 *   other things on the same Stripe account (another app, a manual invoice)
 *   are ignored rather than misread.
 * - Handlers treat events as "something changed": they re-fetch the current
 *   object from Stripe and upsert from it, so delivery order and duplicates
 *   do not matter.
 */

/** A `processing` claim older than this is taken to be a crashed worker and can be taken over. */
const STALE_CLAIM_MS = 5 * 60_000

type HandlerResult = { status: 'processed' } | { status: 'ignored'; reason: string }

export type WebhookOutcome = { status: 'processed' } | { status: 'ignored'; reason: string } | { status: 'duplicate' }

const processed: HandlerResult = { status: 'processed' }
const ignored = (reason: string): HandlerResult => ({ status: 'ignored', reason })

/**
 * Throws when a handler fails (the route answers 500 so Stripe retries); the
 * failure is stored on the `webhook_events` row.
 */
export async function processStripeEvent(
  deps: PaymentDeps,
  event: Stripe.Event,
  opts: { livemode?: boolean | null } = {},
): Promise<WebhookOutcome> {
  const { db } = deps
  const rowId = `stripe:${event.id}`
  const now = deps.now()
  // Claim the event atomically: a new row is ours; an existing one is ours
  // only if it is waiting for a retry (received or failed) or its claim is
  // stale. A second delivery arriving while the first is still processing
  // gets `duplicate` and does nothing, so it cannot double an order,
  // entitlement or email. (The first delivery answers 500 on failure, so
  // Stripe still retries.)
  const inserted = await db
    .insert(webhookEvents)
    .values({
      id: rowId,
      provider: 'stripe',
      type: event.type,
      account: event.account ?? null,
      payload: JSON.stringify(event),
      status: 'processing',
      receivedAt: now,
      claimedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id })
  if (inserted.length === 0) {
    const claimed = await db
      .update(webhookEvents)
      .set({ status: 'processing', error: null, claimedAt: now, processedAt: null })
      .where(
        and(
          eq(webhookEvents.id, rowId),
          or(
            inArray(webhookEvents.status, ['received', 'failed']),
            and(
              eq(webhookEvents.status, 'processing'),
              lt(webhookEvents.claimedAt, new Date(now.getTime() - STALE_CLAIM_MS)),
            ),
          ),
        ),
      )
      .returning({ id: webhookEvents.id })
    if (claimed.length === 0) return { status: 'duplicate' }
  }

  const finish = async (result: HandlerResult): Promise<WebhookOutcome> => {
    await db
      .update(webhookEvents)
      .set({
        status: result.status,
        error: result.status === 'ignored' ? result.reason : null,
        processedAt: deps.now(),
      })
      .where(eq(webhookEvents.id, rowId))
    return result
  }

  if (opts.livemode !== undefined && opts.livemode !== null && event.livemode !== opts.livemode) {
    return finish(ignored(event.livemode ? 'live event for a test key' : 'test event for a live key'))
  }
  if (event.account) return finish(ignored('event from a connected account'))
  const school = await getSchool(db)

  try {
    return await finish(await handleStripeEvent(deps, school, event))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await db
      .update(webhookEvents)
      .set({ status: 'failed', error: message.slice(0, 2000), processedAt: deps.now() })
      .where(eq(webhookEvents.id, rowId))
    throw error
  }
}

async function handleStripeEvent(deps: PaymentDeps, school: School, event: Stripe.Event): Promise<HandlerResult> {
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      return handleCheckoutSession(deps, school, event.data.object.id)
    case 'checkout.session.async_payment_failed':
      return ignored('async payment failed: nothing to grant')
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
      return (await syncSubscription(deps, school, event.data.object.id)).result
    case 'invoice.paid':
    case 'invoice.payment_failed':
      return handleInvoice(deps, school, event.data.object, event.type === 'invoice.payment_failed')
    case 'charge.refunded':
      return handleChargeRefunded(deps, event.data.object.id)
    case 'charge.dispute.created':
    case 'charge.dispute.closed':
      return handleDispute(deps, event.data.object.id, event.type === 'charge.dispute.closed')
    default:
      return ignored(`unhandled event type ${event.type}`)
  }
}

async function findUser(deps: PaymentDeps, userId: string | undefined | null) {
  if (!userId) return null
  const [row] = await deps.db.select().from(users).where(eq(users.id, userId)).limit(1)
  return row ?? null
}

/**
 * `checkout.session.completed` / `async_payment_succeeded`. Payment mode and
 * paid: upsert the order (unique on session id) and grant the course.
 * Subscription mode: sync the subscription.
 */
async function handleCheckoutSession(deps: PaymentDeps, school: School, sessionId: string): Promise<HandlerResult> {
  const session = await deps.stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] })
  const meta = session.metadata ?? {}

  if (session.mode === 'subscription') {
    const subscriptionId = idOf(session.subscription)
    if (!subscriptionId) return ignored('subscription session without a subscription yet')
    const synced = await syncSubscription(deps, school, subscriptionId)
    const subscriber = meta.planId ? await findUser(deps, meta.userId) : null
    if (subscriber && session.payment_status !== 'unpaid') {
      await recordRedemption(deps.db, {
        discountCodeId: meta.discountCodeId,
        userId: subscriber.id,
        kind: 'plan',
        targetId: meta.planId!,
        sessionId: session.id,
        amountDiscounted: session.total_details?.amount_discount ?? 0,
        currency: session.currency ?? school.currency,
        now: deps.now(),
      })
    }
    return synced.result
  }
  if (session.mode !== 'payment') return ignored(`unsupported session mode ${session.mode}`)
  if (session.payment_status !== 'paid') return ignored(`payment status ${session.payment_status}`)

  const [course] = meta.courseId
    ? await deps.db.select().from(courses).where(eq(courses.id, meta.courseId)).limit(1)
    : []
  if (!course) return ignored('session course not found')
  const buyer = await findUser(deps, meta.userId)
  if (!buyer) return ignored('session user not found')

  const paymentIntent =
    session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null
  const charge =
    paymentIntent?.latest_charge && typeof paymentIntent.latest_charge === 'object' ? paymentIntent.latest_charge : null
  const initialStatus: Order['status'] = charge?.refunded ? 'refunded' : charge?.disputed ? 'disputed' : 'paid'

  const inserted = await deps.db
    .insert(orders)
    .values({
      id: createId(),
      userId: buyer.id,
      courseId: course.id,
      stripeCheckoutSessionId: session.id,
      stripePaymentIntentId: idOf(session.payment_intent),
      amount: session.amount_total ?? course.priceAmount,
      currency: session.currency ?? course.currency,
      status: initialStatus,
      createdAt: deps.now(),
      updatedAt: deps.now(),
    })
    .onConflictDoNothing()
    .returning()
  const created = inserted.length > 0
  const [order] = created
    ? inserted
    : await deps.db.select().from(orders).where(eq(orders.stripeCheckoutSessionId, session.id)).limit(1)
  if (!order) return ignored('order not found')

  const usedCode = await recordRedemption(deps.db, {
    discountCodeId: meta.discountCodeId,
    userId: buyer.id,
    kind: 'course',
    targetId: course.id,
    sessionId: session.id,
    amountDiscounted: session.total_details?.amount_discount ?? 0,
    currency: order.currency,
    now: deps.now(),
  })

  if (order.status === 'paid') {
    await grantEntitlement(deps.db, {
      userId: buyer.id,
      scope: 'course',
      courseId: course.id,
      source: 'purchase',
      sourceId: order.id,
    })
  }
  if (created) {
    const price = formatMoney(order.amount, order.currency)
    await logActivity(deps.db, {
      type: 'order.paid',
      title: `${course.title} bought`,
      detail: `${price} · ${buyer.name || buyer.email}${usedCode ? ` · code ${usedCode}` : ''}`,
      createdAt: deps.now(),
    })
    if (order.status === 'paid') {
      await sendSafely('receipt', () => {
        const { html, text } = renderEmail({
          brandName: school.name,
          brandColor: school.brandColor,
          heading: `Thanks for buying ${course.title}`,
          body: [
            `You paid ${price} on ${formatDate(deps.now(), { year: true })}. The course is ready in your library.`,
            `Sign in on ${school.name} with this email address (${buyer.email}) to watch it.`,
          ],
          cta: { label: 'Go to my courses', url: siteUrl('/library') },
          footnote: `Your card statement will show the payment to ${school.name}. Reply to this email if anything looks wrong.`,
        })
        return deps.sendEmail({
          to: buyer.email,
          from: fromWithName(school.name),
          subject: `Your receipt for ${course.title}`,
          html,
          text,
        })
      })
    }
  }
  return processed
}

async function findOrderByPaymentIntent(deps: PaymentDeps, paymentIntentId: string | null): Promise<Order | null> {
  if (!paymentIntentId) return null
  const [order] = await deps.db.select().from(orders).where(eq(orders.stripePaymentIntentId, paymentIntentId)).limit(1)
  return order ?? null
}

async function courseTitle(deps: PaymentDeps, order: Order): Promise<string> {
  const [course] = await deps.db
    .select({ title: courses.title })
    .from(courses)
    .where(eq(courses.id, order.courseId))
    .limit(1)
  return course?.title ?? 'Course'
}

/**
 * `charge.refunded`: a full refund of a course order revokes that order's
 * access; a partial refund keeps it. Charges for subscription invoices have
 * no order and are left to the subscription status.
 */
async function handleChargeRefunded(deps: PaymentDeps, chargeId: string): Promise<HandlerResult> {
  const charge = await deps.stripe.charges.retrieve(chargeId)
  const order = await findOrderByPaymentIntent(deps, idOf(charge.payment_intent))
  if (!order) return ignored('refund is not for a course order')
  const fullyRefunded = charge.refunded || charge.amount_refunded >= charge.amount
  if (fullyRefunded) {
    if (order.status === 'refunded') return processed
    await deps.db.update(orders).set({ status: 'refunded', updatedAt: deps.now() }).where(eq(orders.id, order.id))
    await revokeEntitlements(deps.db, {
      source: 'purchase',
      sourceId: order.id,
      reason: 'refunded',
    })
    await logActivity(deps.db, {
      type: 'order.refunded',
      title: `Refund issued · ${await courseTitle(deps, order)}`,
      detail: `${formatMoney(order.amount, order.currency)} · access removed`,
      createdAt: deps.now(),
    })
    return processed
  }
  if (charge.amount_refunded > 0) {
    await logActivity(deps.db, {
      type: 'order.partially_refunded',
      title: `Partial refund · ${await courseTitle(deps, order)}`,
      detail: `${formatMoney(charge.amount_refunded, charge.currency)} of ${formatMoney(charge.amount, charge.currency)} · access kept`,
      createdAt: deps.now(),
    })
  }
  return processed
}

/** Open disputes (and lost ones) remove access; won/closed inquiries restore it. */
const DISPUTE_REVOKES: ReadonlySet<string> = new Set([
  'needs_response',
  'under_review',
  'appeal_needs_response',
  'appeal_under_review',
  'lost',
])
const DISPUTE_RESTORES: ReadonlySet<string> = new Set(['won', 'warning_closed', 'prevented'])

async function handleDispute(deps: PaymentDeps, disputeId: string, closedEvent: boolean): Promise<HandlerResult> {
  const dispute = await deps.stripe.disputes.retrieve(disputeId)
  let paymentIntentId = idOf(dispute.payment_intent)
  if (!paymentIntentId) {
    const chargeId = idOf(dispute.charge)
    if (chargeId) {
      const charge = await deps.stripe.charges.retrieve(chargeId)
      paymentIntentId = idOf(charge.payment_intent)
    }
  }
  const order = await findOrderByPaymentIntent(deps, paymentIntentId)
  if (!order) return ignored('dispute is not for a course order')
  const amount = formatMoney(order.amount, order.currency)
  const title = await courseTitle(deps, order)

  if (DISPUTE_REVOKES.has(dispute.status)) {
    if (order.status === 'paid') {
      await deps.db.update(orders).set({ status: 'disputed', updatedAt: deps.now() }).where(eq(orders.id, order.id))
      await revokeEntitlements(deps.db, {
        source: 'purchase',
        sourceId: order.id,
        reason: 'disputed',
      })
      await logActivity(deps.db, {
        type: 'order.disputed',
        title: `Payment disputed · ${title}`,
        detail: `${amount} · access removed`,
        createdAt: deps.now(),
      })
    } else if (closedEvent && dispute.status === 'lost' && order.status === 'disputed') {
      await logActivity(deps.db, {
        type: 'order.dispute_lost',
        title: `Dispute lost · ${title}`,
        detail: `${amount} · access stays removed`,
        createdAt: deps.now(),
      })
    }
    return processed
  }
  if (DISPUTE_RESTORES.has(dispute.status)) {
    if (order.status === 'disputed') {
      await deps.db.update(orders).set({ status: 'paid', updatedAt: deps.now() }).where(eq(orders.id, order.id))
      await grantEntitlement(deps.db, {
        userId: order.userId,
        scope: 'course',
        courseId: order.courseId,
        source: 'purchase',
        sourceId: order.id,
      })
      await logActivity(deps.db, {
        type: 'order.dispute_won',
        title: `Dispute won · ${title}`,
        detail: `${amount} · access restored`,
        createdAt: deps.now(),
      })
    }
    return processed
  }
  return ignored(`dispute status ${dispute.status} does not change access`)
}

function planLabel(plan: Pick<Plan, 'amount' | 'currency' | 'interval'>): string {
  return `${formatMoney(plan.amount, plan.currency)} a ${plan.interval}`
}

async function resolvePlan(
  deps: PaymentDeps,
  sub: Stripe.Subscription,
  existing: Subscription | null,
): Promise<Plan | null> {
  const findPlan = async (condition: SQL) => {
    const [row] = await deps.db.select().from(plans).where(condition).limit(1)
    return row ?? null
  }
  const metaPlan = sub.metadata?.planId
  if (metaPlan) {
    const plan = await findPlan(eq(plans.id, metaPlan))
    if (plan) return plan
  }
  const price = sub.items.data[0]?.price
  if (price?.id) {
    const plan = await findPlan(eq(plans.stripePriceId, price.id))
    if (plan) return plan
  }
  if (existing) {
    const plan = await findPlan(eq(plans.id, existing.planId))
    if (plan) return plan
  }
  const interval: string | undefined = price?.recurring?.interval
  const known = PLAN_INTERVALS.find((i) => i === interval)
  if (known) return findPlan(eq(plans.interval, known))
  return null
}

interface SubscriptionSync {
  result: HandlerResult
  row: Subscription | null
  previous: Subscription | null
  /** When All access ends as decided by setSubscriptionEntitlement (null: no access or open-ended). */
  accessUntil: Date | null
}

/** Re-fetches the subscription from Stripe and mirrors it; setSubscriptionEntitlement decides access. */
export async function syncSubscription(
  deps: PaymentDeps,
  school: School,
  subscriptionId: string,
): Promise<SubscriptionSync> {
  const none = (reason: string): SubscriptionSync => ({
    result: ignored(reason),
    row: null,
    previous: null,
    accessUntil: null,
  })
  const sub = await deps.stripe.subscriptions.retrieve(subscriptionId)
  const meta = sub.metadata ?? {}
  const [existing] = await deps.db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, sub.id))
    .limit(1)
  const customerId = idOf(sub.customer)
  let userId = existing?.userId ?? meta.userId ?? null
  if (!userId && customerId) {
    const [known] = await deps.db
      .select({ userId: stripeCustomers.userId })
      .from(stripeCustomers)
      .where(eq(stripeCustomers.stripeCustomerId, customerId))
      .limit(1)
    userId = known?.userId ?? null
  }
  const subscriber = await findUser(deps, userId)
  if (!subscriber) return none('subscription user not found')
  const plan = await resolvePlan(deps, sub, existing ?? null)
  if (!plan) return none('subscription plan not found')

  const item = sub.items.data[0]
  const currentPeriodStart = item?.current_period_start ? new Date(item.current_period_start * 1000) : null
  const currentPeriodEnd = item?.current_period_end ? new Date(item.current_period_end * 1000) : null
  const cancelAtPeriodEnd = sub.status !== 'canceled' && (sub.cancel_at_period_end || sub.cancel_at !== null)
  const values = {
    planId: plan.id,
    stripeCustomerId: customerId,
    status: sub.status,
    currentPeriodStart,
    currentPeriodEnd,
    paidThrough: nextPaidThrough(existing ?? null, {
      status: sub.status,
      currentPeriodStart,
      currentPeriodEnd,
    }),
    cancelAtPeriodEnd,
    updatedAt: deps.now(),
  }
  let row: Subscription | undefined
  if (existing) {
    ;[row] = await deps.db.update(subscriptions).set(values).where(eq(subscriptions.id, existing.id)).returning()
  } else {
    await deps.db
      .insert(subscriptions)
      .values({
        id: createId(),
        userId: subscriber.id,
        stripeSubscriptionId: sub.id,
        createdAt: deps.now(),
        ...values,
      })
      .onConflictDoNothing()
    ;[row] = await deps.db.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, sub.id)).limit(1)
  }
  if (!row) return none('subscription could not be stored')

  if (customerId) {
    await deps.db
      .insert(stripeCustomers)
      .values({ userId: subscriber.id, stripeCustomerId: customerId })
      .onConflictDoNothing()
  }
  const access = await setSubscriptionEntitlement(deps.db, row, {
    gracePeriodDays: school.gracePeriodDays,
    now: deps.now(),
  })
  const accessUntil = access.entitlement?.expiresAt ?? null

  const wasLive = existing ? ACTIVE_SUBSCRIPTION_STATUSES.has(existing.status) : false
  const isLive = ACTIVE_SUBSCRIPTION_STATUSES.has(row.status)
  const who = subscriber.name || subscriber.email
  if (isLive) await flagDuplicateSubscription(deps, row, who)
  const log = (type: string, title: string, detail: string) =>
    logActivity(deps.db, { type, title, detail, createdAt: deps.now() })
  if (!wasLive && (row.status === 'active' || row.status === 'trialing')) {
    await log('subscription.created', 'New All access subscriber', `${planLabel(plan)} · ${who}`)
  } else if (existing && existing.status !== 'canceled' && row.status === 'canceled') {
    await log('subscription.canceled', 'All access cancelled', `${who} · access removed`)
  } else if (wasLive && !isLive) {
    await log('subscription.ended', 'All access ended', `${who} · ${row.status.replace(/_/g, ' ')}`)
  } else if (existing && !existing.cancelAtPeriodEnd && row.cancelAtPeriodEnd && isLive) {
    const ends = row.currentPeriodEnd ? formatDate(row.currentPeriodEnd, { now: deps.now() }) : 'period end'
    await log('subscription.cancel_scheduled', 'All access set to cancel', `${who} · ends ${ends}`)
  }
  return { result: processed, row, previous: existing ?? null, accessUntil }
}

/**
 * A student with two live All access subscriptions on one school (two
 * tabs, two Checkout sessions) is paying twice. Tell the creator once per
 * pair, in the activity feed, so they can cancel one.
 */
async function flagDuplicateSubscription(deps: PaymentDeps, row: Subscription, who: string): Promise<void> {
  const others = await deps.db
    .select({ id: subscriptions.id, stripeSubscriptionId: subscriptions.stripeSubscriptionId })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, row.userId), inArray(subscriptions.status, [...ACTIVE_SUBSCRIPTION_STATUSES])))
  const live = others.filter((o) => o.id !== row.id)
  if (live.length === 0) return
  const pair = [row.stripeSubscriptionId, ...live.map((o) => o.stripeSubscriptionId)].sort().join('+')
  const marker = await deps.db
    .insert(webhookEvents)
    .values({
      id: `stripe:notice:duplicate_subscription:${pair}`,
      provider: 'stripe',
      type: 'notice.duplicate_subscription',
      account: null,
      payload: JSON.stringify({ userId: row.userId, subscriptions: pair.split('+') }),
      status: 'processed',
      receivedAt: deps.now(),
      processedAt: deps.now(),
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id })
  if (marker.length === 0) return
  await logActivity(deps.db, {
    type: 'subscription.duplicate',
    title: 'Student is paying for All access twice',
    detail: `${who} · ${live.length + 1} live subscriptions. Cancel the newer one on the Subscriptions page.`,
    createdAt: deps.now(),
  })
}

/**
 * `invoice.paid` / `invoice.payment_failed`: sync the invoice's
 * subscription. On failure, tell the student once per invoice (unless the
 * invoice has been paid since).
 */
async function handleInvoice(
  deps: PaymentDeps,
  school: School,
  invoice: Stripe.Invoice,
  failed: boolean,
): Promise<HandlerResult> {
  const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription)
  if (!subscriptionId) return ignored('invoice is not for a subscription')
  const sync = await syncSubscription(deps, school, subscriptionId)
  if (!failed || sync.result.status !== 'processed' || !sync.row || !invoice.id) {
    return sync.result
  }
  const current = await deps.stripe.invoices.retrieve(invoice.id)
  if (current.status === 'paid' || current.status === 'void') return sync.result

  // One notice per failing invoice, whatever the number of retries.
  const marker = await deps.db
    .insert(webhookEvents)
    .values({
      id: `stripe:notice:invoice_payment_failed:${invoice.id}`,
      provider: 'stripe',
      type: 'notice.invoice_payment_failed',
      account: null,
      payload: JSON.stringify({ invoice: invoice.id, subscription: subscriptionId }),
      status: 'processed',
      receivedAt: deps.now(),
      processedAt: deps.now(),
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id })
  if (marker.length === 0) return sync.result

  const student = await findUser(deps, sync.row.userId)
  if (!student) return sync.result
  const amount = formatMoney(current.amount_due, current.currency)
  // The date setSubscriptionEntitlement decided, so the email never promises more.
  const accessUntil = sync.accessUntil
  const stillOn = accessUntil !== null && accessUntil.getTime() > deps.now().getTime()
  await logActivity(deps.db, {
    type: 'subscription.payment_failed',
    title: 'All access payment failed',
    detail: `${amount} · ${student.name || student.email} · retrying card`,
    createdAt: deps.now(),
  })
  await sendSafely('payment failed notice', () => {
    const { html, text } = renderEmail({
      brandName: school.name,
      brandColor: school.brandColor,
      heading: 'Your payment did not go through',
      body: [
        `We could not take your All access payment of ${amount}. Your bank declined the card.`,
        stillOn
          ? `Stripe will try again automatically, and you keep access until ${formatDate(accessUntil, { year: true })}. Update your card to keep watching after that.`
          : 'Stripe will try again automatically. Your access is paused until the payment goes through, so update your card to keep watching.',
      ],
      cta: { label: 'Update your card', url: siteUrl('/library') },
      footnote: 'Open My courses and choose "Manage subscription" to change your card.',
    })
    return deps.sendEmail({
      to: student.email,
      from: fromWithName(school.name),
      subject: `Your ${school.name} payment did not go through`,
      html,
      text,
    })
  })
  return sync.result
}

/** Email is a courtesy: a failed send is logged, never fails the webhook. */
async function sendSafely(label: string, send: () => Promise<void>): Promise<void> {
  try {
    await send()
  } catch (error) {
    console.error(`[stripe] could not send ${label} email`, error)
  }
}

/**
 * Verifies the signature over the raw body (400 when it does not match).
 * 200 for processed, ignored and duplicate events; 500 when a handler fails
 * so Stripe retries.
 */
export async function handleStripeWebhookRequest(
  deps: PaymentDeps,
  request: Request,
  config: { secret: string; livemode: boolean | null },
): Promise<Response> {
  const signature = request.headers.get('stripe-signature')
  if (!signature) return Response.json({ error: 'missing signature' }, { status: 400 })
  const body = await request.text()
  let event: Stripe.Event
  try {
    event = await deps.stripe.webhooks.constructEventAsync(body, signature, config.secret)
  } catch {
    return Response.json({ error: 'bad signature' }, { status: 400 })
  }
  try {
    const outcome = await processStripeEvent(deps, event, { livemode: config.livemode })
    return Response.json({ received: true, ...outcome })
  } catch (error) {
    console.error(`[stripe] webhook ${event.id} (${event.type}) failed`, error)
    return Response.json({ error: 'handler failed' }, { status: 500 })
  }
}
