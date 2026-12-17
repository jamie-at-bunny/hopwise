import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import { courses, orders, subscriptions } from '#/db/schema'
import { ACTIVE_SUBSCRIPTION_STATUSES, canAccessCourse } from '#/server/entitlements'
import { idOf, type Stripe, type StripeClient } from './stripe'

/**
 * Polled by /checkout/success. It only READS: the session is retrieved from
 * Stripe to check it belongs to this user, and access is looked up in our
 * tables, which only the webhook writes.
 */

export type CheckoutStatus =
  | { status: 'ready'; kind: 'course'; course: { slug: string; title: string } }
  | { status: 'ready'; kind: 'subscription' }
  | { status: 'pending'; kind: 'course' | 'subscription' }
  /** A delayed payment method (e.g. bank debit) is still clearing. */
  | { status: 'processing' }
  | { status: 'unpaid' }
  | { status: 'not_found' }

export async function getCheckoutStatus(
  deps: { db: DbOrTx; stripe: StripeClient },
  args: {
    userId: string
    sessionId: string
    now?: Date
  },
): Promise<CheckoutStatus> {
  const { userId } = args
  let session: Stripe.Checkout.Session
  try {
    session = await deps.stripe.checkout.sessions.retrieve(args.sessionId)
  } catch {
    return { status: 'not_found' }
  }
  const meta = session.metadata ?? {}
  if (meta.userId !== userId) return { status: 'not_found' }
  if (session.status !== 'complete') return { status: 'unpaid' }

  if (session.mode === 'subscription') {
    const subscriptionId = idOf(session.subscription)
    if (subscriptionId) {
      const [row] = await deps.db
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, userId), eq(subscriptions.stripeSubscriptionId, subscriptionId)))
        .limit(1)
      if (row && ACTIVE_SUBSCRIPTION_STATUSES.has(row.status)) {
        return { status: 'ready', kind: 'subscription' }
      }
    }
    return { status: 'pending', kind: 'subscription' }
  }

  const [course] = meta.courseId
    ? await deps.db.select().from(courses).where(eq(courses.id, meta.courseId)).limit(1)
    : []
  if (!course) return { status: 'not_found' }
  const [order] = await deps.db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.stripeCheckoutSessionId, session.id))
    .limit(1)
  if (order && (await canAccessCourse(deps.db, { userId, course, now: args.now }))) {
    return { status: 'ready', kind: 'course', course: { slug: course.slug, title: course.title } }
  }
  if (session.payment_status === 'unpaid') return { status: 'processing' }
  return { status: 'pending', kind: 'course' }
}
