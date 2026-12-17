import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { and, eq } from 'drizzle-orm'
import { db } from '#/db'
import { courses, plans } from '#/db/schema'
import { formatMoney } from '#/lib/money'
import { enrolFree } from './enrolment'
import { createBillingPortal, createCourseCheckout, createSubscriptionCheckout } from './payments/checkout-sessions'
import { PaymentError } from './payments/deps'
import { discountLabel, resolveDiscount } from './payments/discounts'
import { getStripe } from './payments/stripe'
import { getSiteContext, requireSiteUser } from './session'
import { siteUrl } from './school'

/** Never grant entitlements here: Stripe webhooks do. */

function stripeOrThrow() {
  const stripe = getStripe()
  if (!stripe) throw new Error('Payments are not set up on this site yet. Please try again later.')
  return stripe
}

/** Re-throws PaymentErrors as-is and hides anything else behind a generic message. */
async function userFacing<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof PaymentError) throw new Error(error.message)
    console.error(`[stripe] ${label} failed`, error)
    throw new Error('We could not start the payment. Please try again in a moment.')
  }
}

const discountCode = z.string().max(64).nullish()

export interface DiscountPreview {
  /** As stored: "SPRING20". */
  code: string
  /** "20% off". */
  label: string
  /** What the buyer pays with the code: "£39.20". */
  priceLabel: string
  /** True for a plan: the code comes off the first payment only. */
  firstPaymentOnly: boolean
}

/**
 * Open to signed-out visitors, so a shared link can show the saving before
 * sign-in. Checkout checks the code again.
 */
export const previewDiscount = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      code: z.string().min(1).max(64),
      courseId: z.string().min(1).max(64).optional(),
      planId: z.string().min(1).max(64).optional(),
    }),
  )
  .handler(async ({ data }): Promise<{ ok: true; discount: DiscountPreview } | { ok: false; error: string }> => {
    await getSiteContext()
    const [target] = data.planId
      ? await db
          .select({ id: plans.id, amount: plans.amount, currency: plans.currency })
          .from(plans)
          .where(and(eq(plans.id, data.planId), eq(plans.active, true)))
          .limit(1)
      : data.courseId
        ? await db
            .select({ id: courses.id, amount: courses.priceAmount, currency: courses.currency })
            .from(courses)
            .where(and(eq(courses.id, data.courseId), eq(courses.status, 'published')))
            .limit(1)
        : []
    if (!target || target.amount <= 0)
      return { ok: false, error: 'That code is not valid here. Check it and try again.' }
    try {
      const applied = await resolveDiscount(db, {
        code: data.code,
        target: { kind: data.planId ? 'plan' : 'course', ...target },
      })
      return {
        ok: true,
        discount: {
          code: applied.row.code,
          label: discountLabel(applied.row),
          priceLabel: formatMoney(applied.finalAmount, target.currency),
          firstPaymentOnly: Boolean(data.planId),
        },
      }
    } catch (error) {
      if (error instanceof PaymentError) return { ok: false, error: error.message }
      throw error
    }
  })

export const startCourseCheckout = createServerFn({ method: 'POST' })
  .validator(z.object({ courseId: z.string().min(1), code: discountCode }))
  .handler(async ({ data }): Promise<{ url: string }> => {
    const { school, user, isAdmin } = await requireSiteUser()
    const stripe = stripeOrThrow()
    return userFacing('course checkout', () =>
      createCourseCheckout(
        { db, stripe },
        { school, user, isAdmin, courseId: data.courseId, code: data.code, url: (path) => siteUrl(path) },
      ),
    )
  })

export const startSubscriptionCheckout = createServerFn({ method: 'POST' })
  .validator(z.object({ planId: z.string().min(1), code: discountCode }))
  .handler(async ({ data }): Promise<{ url: string }> => {
    const { school, user, isAdmin } = await requireSiteUser()
    const stripe = stripeOrThrow()
    return userFacing('subscription checkout', () =>
      createSubscriptionCheckout(
        { db, stripe },
        { school, user, isAdmin, planId: data.planId, code: data.code, url: (path) => siteUrl(path) },
      ),
    )
  })

export const openBillingPortal = createServerFn({ method: 'POST' }).handler(async (): Promise<{ url: string }> => {
  const { school, user } = await requireSiteUser()
  const stripe = stripeOrThrow()
  return userFacing('billing portal', () =>
    createBillingPortal({ db, stripe }, { school, user, url: (path) => siteUrl(path) }),
  )
})

export const enrolInFreeCourse = createServerFn({ method: 'POST' })
  .validator(z.object({ courseId: z.string().min(1) }))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const { user } = await requireSiteUser()
    await enrolFree(db, { user, courseId: data.courseId })
    return { ok: true }
  })
