import { eq, inArray, notInArray } from 'drizzle-orm'
import { z } from 'zod'
import type { DbOrTx } from '#/db'
import {
  courses,
  entitlements,
  orders,
  plans,
  school as schoolTable,
  subscriptions,
  user as users,
  type School,
} from '#/db/schema'
import { createId } from '#/lib/id'
import { formatMoney, minimumPlanAmount, minorUnitDigits, parseMoneyInput } from '#/lib/money'
import { logActivity } from '#/server/activity'
import { fromWithName, renderEmail } from '#/server/email'
import {
  ACTIVE_SUBSCRIPTION_STATUSES,
  DUNNING_STATUSES,
  grantEntitlement,
  revokeEntitlements,
  setSubscriptionEntitlement,
} from '#/server/entitlements'
import { ACCESS_EMAIL_LIMIT, consumeRateLimit } from '#/server/rate-limit'
import { SCHOOL_ID, invalidateSchoolCache } from '#/server/school'
import type { PaymentDeps } from './deps'
import { PaymentError } from './deps'
import { syncSubscription } from './webhooks'

/** Refunds change access only when the `charge.refunded` webhook arrives. */

const GRACE_PERIOD_OPTIONS = [0, 3, 7, 14] as const

export const planFormSchema = z.object({
  monthly: z.string().max(20),
  yearly: z.string().max(20),
  includedCourseIds: z.array(z.string().min(1)).max(500),
  autoInclude: z.boolean(),
  gracePeriodDays: z.number().int(),
})
type PlanFormInput = z.infer<typeof planFormSchema>
export type PlanFormErrors = Partial<Record<'monthly' | 'yearly' | 'gracePeriodDays' | 'form', string>>

/**
 * A changed price clears the stored Stripe Price so the next checkout
 * creates a new one: existing subscriptions keep their price. An empty price
 * switches that interval off for new subscribers.
 */
export async function updateAllAccessPlan(
  db: DbOrTx,
  school: Pick<School, 'currency'>,
  input: PlanFormInput,
): Promise<{ ok: true } | { ok: false; errors: PlanFormErrors }> {
  const errors: PlanFormErrors = {}
  const parse = (raw: string, field: 'monthly' | 'yearly') => {
    if (raw.trim() === '') return null
    const amount = parseMoneyInput(raw, school.currency)
    if (amount === null) {
      errors[field] =
        minorUnitDigits(school.currency) === 0 ? 'Enter a whole price like 1200.' : 'Enter a price like 12 or 12.50.'
      return null
    }
    const min = minimumPlanAmount(school.currency)
    if (amount < min) {
      errors[field] = `Use at least ${formatMoney(min, school.currency)}.`
      return null
    }
    return amount
  }
  const amounts = { month: parse(input.monthly, 'monthly'), year: parse(input.yearly, 'yearly') }
  if (!GRACE_PERIOD_OPTIONS.includes(input.gracePeriodDays as (typeof GRACE_PERIOD_OPTIONS)[number])) {
    errors.gracePeriodDays = 'Choose one of the listed grace periods.'
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const existing = await db.select().from(plans)
  for (const interval of ['month', 'year'] as const) {
    const amount = amounts[interval]
    const plan = existing.find((p) => p.interval === interval)
    if (amount === null) {
      if (plan?.active) {
        await db.update(plans).set({ active: false }).where(eq(plans.id, plan.id))
      }
      continue
    }
    if (!plan) {
      await db.insert(plans).values({
        id: createId(),
        name: 'All access',
        description:
          interval === 'month'
            ? 'Every course, including new ones. Cancel any time.'
            : 'Every course, including new ones, billed once a year.',
        amount,
        currency: school.currency,
        interval,
        active: true,
      })
    } else if (plan.amount !== amount || plan.currency !== school.currency) {
      await db
        .update(plans)
        .set({ amount, currency: school.currency, active: true, stripePriceId: null })
        .where(eq(plans.id, plan.id))
    } else if (!plan.active) {
      await db.update(plans).set({ active: true }).where(eq(plans.id, plan.id))
    }
  }

  const ids = input.includedCourseIds
  await db
    .update(courses)
    .set({ includedInAllAccess: true })
    .where(inArray(courses.id, ids.length ? ids : ['-']))
  await db
    .update(courses)
    .set({ includedInAllAccess: false })
    .where(notInArray(courses.id, ids.length ? ids : ['-']))

  const [before] = await db
    .select({ grace: schoolTable.gracePeriodDays })
    .from(schoolTable)
    .where(eq(schoolTable.id, SCHOOL_ID))
  await db
    .update(schoolTable)
    .set({ allAccessAutoInclude: input.autoInclude, gracePeriodDays: input.gracePeriodDays })
    .where(eq(schoolTable.id, SCHOOL_ID))
  invalidateSchoolCache()
  if (before && before.grace !== input.gracePeriodDays) {
    // Re-apply the new grace period to everyone who has access now.
    const live = await db
      .select()
      .from(subscriptions)
      .where(inArray(subscriptions.status, [...ACTIVE_SUBSCRIPTION_STATUSES, ...DUNNING_STATUSES]))
    for (const row of live) {
      await setSubscriptionEntitlement(db, row, { gracePeriodDays: input.gracePeriodDays })
    }
  }
  return { ok: true }
}

export const grantFormSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  name: z.string().trim().max(120).optional(),
  /** A course id, or "all_access". */
  target: z.string().min(1, 'Choose a course or All access.'),
  notify: z.boolean(),
})
type GrantFormInput = z.infer<typeof grantFormSchema>

/**
 * The optional email is limited to ACCESS_EMAIL_LIMIT per school per day;
 * the grant itself is never limited.
 */
export async function grantAccess(
  deps: Pick<PaymentDeps, 'db' | 'sendEmail'>,
  args: {
    school: Pick<School, 'name' | 'brandColor'>
    input: GrantFormInput
    libraryUrl: string
  },
): Promise<{ userId: string; created: boolean; label: string; email: 'sent' | 'limited' | 'off' }> {
  const { db } = deps
  const { school, input } = args
  let courseId: string | null = null
  let label = 'All access'
  if (input.target !== 'all_access') {
    const [course] = await db
      .select({ id: courses.id, title: courses.title })
      .from(courses)
      .where(eq(courses.id, input.target))
      .limit(1)
    if (!course) throw new PaymentError('Choose one of your courses.', 'not_found')
    courseId = course.id
    label = course.title
  }
  let [student] = await db.select().from(users).where(eq(users.email, input.email)).limit(1)
  if (!student) {
    const fallbackName = input.email.split('@')[0] ?? input.email
    await db
      .insert(users)
      .values({ id: createId(), name: input.name || fallbackName, email: input.email, emailVerified: false })
      .onConflictDoNothing()
    ;[student] = await db.select().from(users).where(eq(users.email, input.email)).limit(1)
  }
  if (!student) throw new Error('Could not create the student')
  const result = await grantEntitlement(db, {
    userId: student.id,
    scope: courseId ? 'course' : 'all_access',
    courseId,
    source: 'grant',
  })
  const who = student.name || student.email
  await logActivity(db, {
    type: 'access.granted',
    title: `Access granted to ${who}`,
    detail: label,
  })
  let email: 'sent' | 'limited' | 'off' = 'off'
  if (input.notify) {
    const limit = await consumeRateLimit(db, 'access-email', ACCESS_EMAIL_LIMIT)
    if (!limit.allowed) {
      return { userId: student.id, created: result.created, label, email: 'limited' }
    }
    email = 'sent'
    const { html, text } = renderEmail({
      brandName: school.name,
      brandColor: school.brandColor,
      heading: `You have access to ${label}`,
      body: [
        `${school.name} gave you access to ${label}. There is nothing to pay.`,
        `Sign in with this email address (${student.email}) to start watching.`,
      ],
      cta: { label: 'Go to my courses', url: args.libraryUrl },
    })
    try {
      await deps.sendEmail({
        to: student.email,
        from: fromWithName(school.name),
        subject: `You have access to ${label}`,
        html,
        text,
      })
    } catch (error) {
      console.error('[payments] could not send the access email', error)
    }
  }
  return { userId: student.id, created: result.created, label, email }
}

/**
 * Manual grants and free enrolments only: purchases and subscriptions are
 * changed through refunds and cancellations instead.
 */
export async function revokeAccess(db: DbOrTx, entitlementId: string): Promise<void> {
  const [row] = await db.select().from(entitlements).where(eq(entitlements.id, entitlementId)).limit(1)
  if (!row) throw new PaymentError('That access no longer exists.', 'not_found')
  if (row.source !== 'grant' && row.source !== 'free') {
    throw new PaymentError('Paid access is removed by refunding the order or cancelling the subscription.', 'invalid')
  }
  if (row.status !== 'active') return
  await revokeEntitlements(db, {
    source: row.source,
    sourceId: row.sourceId,
    userId: row.userId,
    entitlementId: row.id,
    reason: 'revoked_by_owner',
  })
  const [student] = await db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, row.userId))
  let label = 'All access'
  if (row.courseId) {
    const [course] = await db.select({ title: courses.title }).from(courses).where(eq(courses.id, row.courseId))
    label = course?.title ?? 'Course'
  }
  await logActivity(db, {
    type: 'access.revoked',
    title: `Access removed for ${student?.name || student?.email || 'a student'}`,
    detail: label,
  })
}

/** Access is removed by the `charge.refunded` webhook, not here. */
export async function refundOrder(
  deps: Pick<PaymentDeps, 'db' | 'stripe'>,
  orderId: string,
): Promise<{ refundId: string; status: string | null }> {
  const [order] = await deps.db.select().from(orders).where(eq(orders.id, orderId)).limit(1)
  if (!order) throw new PaymentError('That order does not exist.', 'not_found')
  if (order.status !== 'paid') throw new PaymentError('Only paid orders can be refunded.', 'invalid')
  if (!order.stripePaymentIntentId) {
    throw new PaymentError('This order has no Stripe payment to refund.', 'invalid')
  }
  const refund = await deps.stripe.refunds.create(
    {
      payment_intent: order.stripePaymentIntentId,
      reason: 'requested_by_customer',
      metadata: { orderId: order.id },
    },
    { idempotencyKey: `hopwise-refund-${order.id}` },
  )
  return { refundId: refund.id, status: refund.status ?? null }
}

/** Refunds requested this long ago without a `charge.refunded` yet are not worth looking for. */
const REFUND_LOOKBACK_MS = 7 * 86_400_000

/**
 * Paid orders that Stripe already has a refund for (the webhook has not
 * marked them refunded yet), so the dialog shows "refund requested"
 * instead of the button. One `refunds.list` call on the account for the
 * last REFUND_LOOKBACK_MS, whatever the number of orders. A second press
 * on an older one is still safe: the refund uses an idempotency key and
 * Stripe refuses to refund a charge twice.
 */
export async function pendingRefundOrderIds(
  deps: Pick<PaymentDeps, 'stripe'>,
  studentOrders: ReadonlyArray<{ id: string; status: string; stripePaymentIntentId: string | null }>,
  now: Date,
): Promise<string[]> {
  const byIntent = new Map<string, string>()
  for (const o of studentOrders) {
    if (o.status === 'paid' && o.stripePaymentIntentId) byIntent.set(o.stripePaymentIntentId, o.id)
  }
  if (byIntent.size === 0) return []
  const list = await deps.stripe.refunds.list({
    created: { gte: Math.floor((now.getTime() - REFUND_LOOKBACK_MS) / 1000) },
    limit: 100,
  })
  const found = new Set<string>()
  for (const refund of list.data) {
    if (refund.status === 'failed' || refund.status === 'canceled') continue
    const intent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id
    const orderId = intent ? byIntent.get(intent) : undefined
    if (orderId) found.add(orderId)
  }
  return [...found]
}

export async function cancelSubscription(
  deps: PaymentDeps,
  school: School,
  args: { subscriptionId: string; when: 'period_end' | 'now' },
): Promise<void> {
  const [row] = await deps.db.select().from(subscriptions).where(eq(subscriptions.id, args.subscriptionId)).limit(1)
  if (!row) throw new PaymentError('That subscription does not exist.', 'not_found')
  if (row.status === 'canceled') throw new PaymentError('This subscription has already ended.', 'invalid')
  if (args.when === 'now') {
    await deps.stripe.subscriptions.cancel(row.stripeSubscriptionId)
  } else {
    await deps.stripe.subscriptions.update(row.stripeSubscriptionId, { cancel_at_period_end: true })
  }
  await syncSubscription(deps, school, row.stripeSubscriptionId)
}
