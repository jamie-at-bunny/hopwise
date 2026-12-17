import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import {
  checkoutSessions,
  courses,
  plans,
  stripeCustomers,
  school as schoolTable,
  subscriptions,
  type CheckoutKind,
  type Plan,
  type School,
} from '#/db/schema'
import { createId } from '#/lib/id'
import { ACTIVE_SUBSCRIPTION_STATUSES, canAccessCourse } from '#/server/entitlements'
import { invalidateSchoolCache } from '#/server/school'
import { PaymentError } from './deps'
import { ensureCoupon, resolveDiscount } from './discounts'
import type { Stripe, StripeClient } from './stripe'

/** Nothing here grants access: the webhook does, once Stripe says it is paid. */

type CheckoutSchool = Pick<School, 'id' | 'name' | 'stripePortalConfigurationId'>

interface Buyer {
  id: string
  email: string
  name: string
}

interface Deps {
  db: DbOrTx
  stripe: StripeClient
  now?: () => Date
}

/** A Checkout Session younger than this, still open and for the same price, is handed out again. */
const CHECKOUT_REUSE_MS = 30 * 60_000

/**
 * A still-open Checkout Session this user started for the same course or
 * plan (at the same price, with the same discount code) in the last
 * CHECKOUT_REUSE_MS, so a second tab or a double press
 * cannot become a second payment. A completed one means the payment is in
 * and the webhook is on its way: refuse rather than charge again.
 */
async function reusableSession(
  deps: Deps,
  args: {
    userId: string
    kind: CheckoutKind
    targetId: string
    /** Full price, before any discount code. */
    amount: number
    discountCodeId: string | null
  },
): Promise<string | null> {
  const now = (deps.now ?? (() => new Date()))()
  const recent = await deps.db
    .select()
    .from(checkoutSessions)
    .where(
      and(
        eq(checkoutSessions.userId, args.userId),
        eq(checkoutSessions.kind, args.kind),
        eq(checkoutSessions.targetId, args.targetId),
        gte(checkoutSessions.createdAt, new Date(now.getTime() - CHECKOUT_REUSE_MS)),
      ),
    )
    .orderBy(desc(checkoutSessions.createdAt))
    .limit(3)
  for (const row of recent) {
    let session: Stripe.Checkout.Session
    try {
      session = await deps.stripe.checkout.sessions.retrieve(row.stripeSessionId)
    } catch {
      continue
    }
    if (session.status === 'complete') {
      throw new PaymentError(
        args.kind === 'plan'
          ? 'Your All access payment has gone through and is being confirmed. It will show in My courses in a moment.'
          : 'Your payment for this course has gone through and is being confirmed. It will show in My courses in a moment.',
        args.kind === 'plan' ? 'already_subscribed' : 'already_owned',
      )
    }
    // Compare the price before discounts, and the code: a session made with
    // another code (or none) is not the one the buyer is asking for now.
    const listed = session.amount_subtotal ?? session.amount_total
    const samePrice = typeof listed !== 'number' || listed === args.amount
    const sameCode = (session.metadata?.discountCodeId ?? null) === args.discountCodeId
    const notExpired = !session.expires_at || session.expires_at * 1000 > now.getTime() + 60_000
    if (session.status === 'open' && samePrice && sameCode && notExpired && session.url) return session.url
  }
  return null
}

async function rememberSession(
  deps: Deps,
  args: { userId: string; kind: CheckoutKind; targetId: string; sessionId: string; url: string },
): Promise<void> {
  await deps.db.insert(checkoutSessions).values({
    id: createId(),
    userId: args.userId,
    kind: args.kind,
    targetId: args.targetId,
    stripeSessionId: args.sessionId,
    url: args.url,
    createdAt: (deps.now ?? (() => new Date()))(),
  })
}

type SiteUrlFn = (path: string) => string

/** `success_url` with Stripe's literal `{CHECKOUT_SESSION_ID}` placeholder. */
function successUrl(url: SiteUrlFn): string {
  return `${url('/checkout/success')}?session_id={CHECKOUT_SESSION_ID}`
}

async function getOrCreateCustomer(deps: Deps, args: { user: Buyer }): Promise<string> {
  const { user } = args
  const [existing] = await deps.db
    .select({ id: stripeCustomers.stripeCustomerId })
    .from(stripeCustomers)
    .where(eq(stripeCustomers.userId, user.id))
    .limit(1)
  if (existing) return existing.id
  const customer = await deps.stripe.customers.create(
    {
      email: user.email,
      ...(user.name ? { name: user.name } : {}),
      metadata: { userId: user.id },
    },
    { idempotencyKey: `hopwise-customer-${user.id}` },
  )
  await deps.db.insert(stripeCustomers).values({ userId: user.id, stripeCustomerId: customer.id }).onConflictDoNothing()
  const [stored] = await deps.db
    .select({ id: stripeCustomers.stripeCustomerId })
    .from(stripeCustomers)
    .where(eq(stripeCustomers.userId, user.id))
    .limit(1)
  return stored?.id ?? customer.id
}

export async function createCourseCheckout(
  deps: Deps,
  args: {
    school: CheckoutSchool
    user: Buyer
    isAdmin: boolean
    courseId: string
    /** A discount code the buyer entered, if any. A bad one stops the checkout. */
    code?: string | null
    url: SiteUrlFn
  },
): Promise<{ url: string }> {
  const { user } = args
  const [course] = await deps.db.select().from(courses).where(eq(courses.id, args.courseId)).limit(1)
  if (course?.status !== 'published') {
    throw new PaymentError('That course is not available.', 'not_found')
  }
  if (course.priceAmount <= 0) {
    throw new PaymentError('This course is free. Enrol instead.', 'not_for_sale')
  }
  if (args.isAdmin) {
    throw new PaymentError('This is your own school, so you already have every course.', 'already_owned')
  }
  if (await canAccessCourse(deps.db, { userId: user.id, course })) {
    throw new PaymentError('You already have this course. Find it in My courses.', 'already_owned')
  }
  const discount = args.code?.trim()
    ? await resolveDiscount(deps.db, {
        code: args.code,
        target: { kind: 'course', id: course.id, amount: course.priceAmount, currency: course.currency },
        now: deps.now?.(),
      })
    : null
  const reuse = await reusableSession(deps, {
    userId: user.id,
    kind: 'course',
    targetId: course.id,
    amount: course.priceAmount,
    discountCodeId: discount?.row.id ?? null,
  })
  if (reuse) return { url: reuse }
  const customer = await getOrCreateCustomer(deps, { user })
  const coupon = discount ? await ensureCoupon(deps, { row: discount.row }) : null
  const metadata = {
    userId: user.id,
    courseId: course.id,
    ...(discount ? { discountCodeId: discount.row.id } : {}),
  }
  const session = await deps.stripe.checkout.sessions.create({
    mode: 'payment',
    customer,
    client_reference_id: user.id,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: course.currency,
          unit_amount: course.priceAmount,
          product_data: {
            name: course.title,
            ...(course.summary ? { description: course.summary } : {}),
            metadata: { courseId: course.id },
          },
        },
      },
    ],
    payment_intent_data: { metadata },
    ...(coupon ? { discounts: [{ coupon }] } : {}),
    metadata,
    success_url: successUrl(args.url),
    cancel_url: args.url(`/courses/${course.slug}`),
  })
  if (!session.url) throw new Error('Stripe did not return a checkout URL')
  await rememberSession(deps, {
    userId: user.id,
    kind: 'course',
    targetId: course.id,
    sessionId: session.id,
    url: session.url,
  })
  return { url: session.url }
}

/**
 * The plan's Stripe Price, created lazily. A price change
 * clears `stripe_price_id` (see updateAllAccessPlan), so the next checkout
 * creates a new Price and existing subscriptions keep theirs. Monthly and
 * yearly share one Product.
 */
async function ensurePlanPrice(deps: Deps, args: { school: Pick<School, 'name'>; plan: Plan }): Promise<string> {
  const { school, plan } = args
  if (plan.stripePriceId) return plan.stripePriceId
  let productId = plan.stripeProductId
  if (!productId) {
    const [sibling] = await deps.db
      .select({ productId: plans.stripeProductId })
      .from(plans)
      .where(isNotNull(plans.stripeProductId))
      .limit(1)
    productId = sibling?.productId ?? null
  }
  if (!productId) {
    const product = await deps.stripe.products.create(
      {
        name: `${plan.name} · ${school.name}`,
      },
      { idempotencyKey: `hopwise-product-${plan.id}` },
    )
    productId = product.id
  }
  const price = await deps.stripe.prices.create(
    {
      product: productId,
      currency: plan.currency,
      unit_amount: plan.amount,
      recurring: { interval: plan.interval },
      metadata: { planId: plan.id },
    },
    {
      idempotencyKey: `hopwise-price-${plan.id}-${plan.amount}-${plan.currency}-${plan.updatedAt.getTime()}`,
    },
  )
  await deps.db
    .update(plans)
    .set({ stripeProductId: productId, stripePriceId: price.id })
    .where(and(eq(plans.id, plan.id), eq(plans.amount, plan.amount)))
  return price.id
}

/**
 * Statuses that block a new All access checkout: live ones, plus
 * `incomplete` (a first payment still being confirmed or authenticated).
 */
const BLOCKING_SUBSCRIPTION_STATUSES = [...ACTIVE_SUBSCRIPTION_STATUSES, 'incomplete']

/** One live subscription per user. */
export async function createSubscriptionCheckout(
  deps: Deps,
  args: {
    school: CheckoutSchool
    user: Buyer
    isAdmin: boolean
    planId: string
    /** A discount code the buyer entered, if any. It comes off the first payment. */
    code?: string | null
    url: SiteUrlFn
  },
): Promise<{ url: string }> {
  const { school, user } = args
  const [plan] = await deps.db.select().from(plans).where(eq(plans.id, args.planId)).limit(1)
  if (!plan?.active || plan.amount <= 0) {
    throw new PaymentError('That plan is not available.', 'not_found')
  }
  if (args.isAdmin) {
    throw new PaymentError('This is your own school, so you already have every course.', 'already_owned')
  }
  const [live] = await deps.db
    .select({ id: subscriptions.id, status: subscriptions.status })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, user.id), inArray(subscriptions.status, BLOCKING_SUBSCRIPTION_STATUSES)))
    .limit(1)
  if (live) {
    throw new PaymentError(
      live.status === 'incomplete'
        ? 'Your All access payment is still being confirmed. Check My courses in a moment, or manage billing there.'
        : 'You already have All access. Manage it from My courses.',
      'already_subscribed',
    )
  }
  const discount = args.code?.trim()
    ? await resolveDiscount(deps.db, {
        code: args.code,
        target: { kind: 'plan', id: plan.id, amount: plan.amount, currency: plan.currency },
        now: deps.now?.(),
      })
    : null
  const reuse = await reusableSession(deps, {
    userId: user.id,
    kind: 'plan',
    targetId: plan.id,
    amount: plan.amount,
    discountCodeId: discount?.row.id ?? null,
  })
  if (reuse) return { url: reuse }
  const price = await ensurePlanPrice(deps, { school, plan })
  const customer = await getOrCreateCustomer(deps, { user })
  const coupon = discount ? await ensureCoupon(deps, { row: discount.row }) : null
  const metadata = {
    userId: user.id,
    planId: plan.id,
    ...(discount ? { discountCodeId: discount.row.id } : {}),
  }
  const session = await deps.stripe.checkout.sessions.create({
    mode: 'subscription',
    customer,
    client_reference_id: user.id,
    line_items: [{ quantity: 1, price }],
    subscription_data: { metadata },
    ...(coupon ? { discounts: [{ coupon }] } : {}),
    metadata,
    success_url: successUrl(args.url),
    cancel_url: args.url('/all-access'),
  })
  if (!session.url) throw new Error('Stripe did not return a checkout URL')
  await rememberSession(deps, {
    userId: user.id,
    kind: 'plan',
    targetId: plan.id,
    sessionId: session.id,
    url: session.url,
  })
  return { url: session.url }
}

/**
 * The billing portal configuration this app uses, created once and stored
 * on the school row, so the portal works without any Stripe dashboard setup.
 */
async function ensurePortalConfiguration(
  deps: Deps,
  args: { school: CheckoutSchool; url: SiteUrlFn },
): Promise<string> {
  const { school } = args
  if (school.stripePortalConfigurationId) return school.stripePortalConfigurationId
  const configuration = await deps.stripe.billingPortal.configurations.create(
    {
      business_profile: { headline: `${school.name}: manage your All access subscription` },
      default_return_url: args.url('/library'),
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: 'at_period_end' },
        customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
      },
    },
    { idempotencyKey: `hopwise-portal-${school.id}` },
  )
  await deps.db
    .update(schoolTable)
    .set({ stripePortalConfigurationId: configuration.id })
    .where(eq(schoolTable.id, school.id))
  invalidateSchoolCache()
  return configuration.id
}

export async function createBillingPortal(
  deps: Deps,
  args: { school: CheckoutSchool; user: Pick<Buyer, 'id'>; url: SiteUrlFn },
): Promise<{ url: string }> {
  const { school, user } = args
  const [customer] = await deps.db
    .select({ id: stripeCustomers.stripeCustomerId })
    .from(stripeCustomers)
    .where(eq(stripeCustomers.userId, user.id))
    .limit(1)
  if (!customer) {
    throw new PaymentError('There is no billing to manage here yet.', 'no_billing')
  }
  const configuration = await ensurePortalConfiguration(deps, {
    school,
    url: args.url,
  })
  const session = await deps.stripe.billingPortal.sessions.create({
    customer: customer.id,
    configuration,
    return_url: args.url('/library'),
  })
  return { url: session.url }
}
