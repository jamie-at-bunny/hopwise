import { createServerFn } from '@tanstack/react-start'
import { asc } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db'
import { courses, plans } from '#/db/schema'
import { features } from '#/lib/env'
import { listCourses, type CourseListItem } from '#/server/courses/courses'
import { sendEmail } from '#/server/email'
import { ACCESS_EMAIL_LIMIT } from '#/server/rate-limit'
import { requireAdmin } from '#/server/session'
import { siteUrl } from '#/server/school'
import {
  cancelSubscription,
  grantAccess,
  grantFormSchema,
  pendingRefundOrderIds,
  planFormSchema,
  refundOrder,
  revokeAccess,
  updateAllAccessPlan,
  type PlanFormErrors,
} from './actions'
import {
  ACTIVITY_FILTERS,
  getOverviewStats,
  listActivity,
  type ActivityList,
  getSubscriptionsOverview,
  type OverviewStats,
  type SubscriptionsOverview,
} from './dashboard-data'
import {
  STUDENTS_PAGE_SIZE,
  getStudentDetail,
  listStudents,
  type StudentDetail,
  type StudentRow,
  type StudentsList,
} from './students-data'
import { PaymentError } from './deps'
import {
  createDiscountCode,
  deleteDiscountCode,
  listDiscountCodes,
  setDiscountCodeActive,
  type DiscountCodeRow,
  type DiscountFormErrors,
} from './discounts'
import { getStripe, requireStripe, stripeErrorMessage } from './stripe'
import { ensureStripeWebhook, getStripeWebhookSecret } from './stripe-webhook'

/** Every server function here starts with `requireAdmin()`. */

type ActionResult = { ok: true; message?: string } | { ok: false; error: string }

const STRIPE_MISSING: ActionResult = { ok: false, error: 'Payments are not set up on this server yet.' }

function failure(error: unknown, fallback: string): ActionResult {
  if (error instanceof PaymentError) return { ok: false, error: error.message }
  console.error(`[payments] ${fallback}`, error)
  const detail = stripeErrorMessage(error)
  return { ok: false, error: detail ? `${fallback} ${detail}` : fallback }
}

interface StripeBannerState {
  /** STRIPE_SECRET_KEY is set: checkout works. */
  configured: boolean
  /** A webhook signing secret is known too: payments turn into access. */
  webhooks: boolean
}

async function stripeState(): Promise<StripeBannerState> {
  return {
    configured: features.stripe,
    webhooks: features.stripe && Boolean(await getStripeWebhookSecret(db)),
  }
}

/** The banner's button: creates the webhook endpoint on the site's Stripe account. */
export const setUpStripeWebhook = createServerFn({ method: 'POST' }).handler(async (): Promise<ActionResult> => {
  await requireAdmin()
  const stripe = getStripe()
  if (!stripe) return STRIPE_MISSING
  try {
    const result = await ensureStripeWebhook(db, stripe, { url: siteUrl('/api/stripe/webhook') })
    if (result === 'localhost') {
      return { ok: false, error: 'Stripe cannot reach localhost. Run `stripe listen` and set STRIPE_WEBHOOK_SECRET.' }
    }

    return { ok: true }
  } catch (error) {
    return failure(error, 'Stripe would not create the webhook endpoint.')
  }
})

interface OverviewData {
  stats: OverviewStats
  courses: CourseListItem[]
  stripe: StripeBannerState
}

export const fetchOverview = createServerFn({ method: 'GET' }).handler(async (): Promise<OverviewData> => {
  const { school } = await requireAdmin()
  const now = new Date()
  const [stats, courseList] = await Promise.all([getOverviewStats(db, school, now), listCourses(db, now)])
  return { stats, courses: courseList, stripe: await stripeState() }
})

const activityQuerySchema = z.object({
  filter: z.enum(ACTIVITY_FILTERS).optional(),
  page: z.number().int().min(1).max(100_000).optional(),
})
export type ActivitySearch = z.infer<typeof activityQuerySchema>

export const fetchActivity = createServerFn({ method: 'GET' })
  .validator(activityQuerySchema)
  .handler(async ({ data }): Promise<ActivityList> => {
    await requireAdmin()
    return listActivity(db, { filter: data.filter, page: data.page })
  })

interface StudentsData extends StudentsList {
  courses: Array<{ id: string; title: string; status: string }>
  gracePeriodDays: number
  search: string
}

const studentsQuerySchema = z.object({
  q: z.string().max(200).optional(),
  filter: z.enum(['all', 'allAccess', 'bought', 'freeOnly']).optional(),
  page: z.number().int().min(1).max(100_000).optional(),
})
export type StudentsSearch = z.infer<typeof studentsQuerySchema>

export const fetchStudents = createServerFn({ method: 'GET' })
  .validator(studentsQuerySchema)
  .handler(async ({ data }): Promise<StudentsData> => {
    const { school } = await requireAdmin()
    const list = await listStudents(db, new Date(), {
      search: data.q,
      filter: data.filter,
      page: data.page,
      pageSize: STUDENTS_PAGE_SIZE,
    })
    const courseRows = await db
      .select({ id: courses.id, title: courses.title, status: courses.status })
      .from(courses)
      .orderBy(asc(courses.position), asc(courses.createdAt))
    return { ...list, courses: courseRows, gracePeriodDays: school.gracePeriodDays, search: data.q ?? '' }
  })

/** Rows of a CSV export, in pages so one request never holds the whole school at once. */
const EXPORT_PAGE = 500
const EXPORT_MAX = 20_000

export const exportStudents = createServerFn({ method: 'GET' })
  .validator(studentsQuerySchema.omit({ page: true }))
  .handler(async ({ data }): Promise<{ rows: StudentRow[]; truncated: boolean }> => {
    await requireAdmin()
    const now = new Date()
    const rows: StudentRow[] = []
    for (let page = 1; rows.length < EXPORT_MAX; page++) {
      const list = await listStudents(db, now, {
        search: data.q,
        filter: data.filter,
        page,
        pageSize: EXPORT_PAGE,
      })
      rows.push(...list.students)
      if (page * EXPORT_PAGE >= list.total) return { rows, truncated: false }
    }
    return { rows: rows.slice(0, EXPORT_MAX), truncated: true }
  })

export type StudentDetailData =
  | { found: false }
  | {
      found: true
      student: StudentDetail
      /** Order ids Stripe already has a refund for (webhook not processed yet). */
      refundRequested: string[]
      stripeReady: boolean
    }

export const fetchStudentDetail = createServerFn({ method: 'GET' })
  .validator(z.object({ userId: z.string().min(1) }))
  .handler(async ({ data }): Promise<StudentDetailData> => {
    await requireAdmin()
    const now = new Date()
    const student = await getStudentDetail(db, data.userId, now)
    if (!student) return { found: false }
    const stripe = getStripe()
    let refundRequested: string[] = []
    if (stripe) {
      try {
        // One list call for the whole student, not one per order.
        refundRequested = await pendingRefundOrderIds({ stripe }, student.orders, now)
      } catch (error) {
        console.error('[payments] could not check refunds', error)
      }
    }
    return {
      found: true,
      student,
      refundRequested,
      stripeReady: Boolean(stripe),
    }
  })

export type GrantResult =
  { ok: true; message: string } | { ok: false; errors: Partial<Record<'email' | 'name' | 'target' | 'form', string>> }

export const grantAccessFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }): Promise<GrantResult> => {
    const { school } = await requireAdmin()
    const parsed = grantFormSchema.safeParse(data)
    if (!parsed.success) {
      const errors: Partial<Record<'email' | 'name' | 'target' | 'form', string>> = {}
      for (const issue of parsed.error.issues) {
        const field = issue.path[0]
        const key = field === 'email' || field === 'name' || field === 'target' ? field : 'form'
        errors[key] ??= issue.message
      }
      return { ok: false, errors }
    }
    try {
      const result = await grantAccess(
        { db, sendEmail },
        { school, input: parsed.data, libraryUrl: siteUrl('/library') },
      )
      const granted = result.created
        ? `${parsed.data.email} now has ${result.label}.`
        : `${parsed.data.email} already had ${result.label}. Access is on.`
      return {
        ok: true,
        message:
          result.email === 'limited'
            ? `${granted} We did not email them: a school can send ${ACCESS_EMAIL_LIMIT.max} access emails a day. Let them know yourself, or try again tomorrow.`
            : granted,
      }
    } catch (error) {
      if (error instanceof PaymentError) return { ok: false, errors: { target: error.message } }
      console.error('[payments] grant failed', error)
      return { ok: false, errors: { form: 'We could not grant access. Try again.' } }
    }
  })

export const revokeAccessFn = createServerFn({ method: 'POST' })
  .validator(z.object({ entitlementId: z.string().min(1) }))
  .handler(async ({ data }): Promise<ActionResult> => {
    await requireAdmin()
    try {
      await revokeAccess(db, data.entitlementId)
      return { ok: true, message: 'Access removed.' }
    } catch (error) {
      return failure(error, 'We could not remove access.')
    }
  })

export const refundOrderFn = createServerFn({ method: 'POST' })
  .validator(z.object({ orderId: z.string().min(1) }))
  .handler(async ({ data }): Promise<ActionResult> => {
    await requireAdmin()
    if (!features.stripe) return STRIPE_MISSING
    try {
      await refundOrder({ db, stripe: requireStripe() }, data.orderId)
      return {
        ok: true,
        message: 'Refund requested. Access is removed as soon as Stripe confirms it.',
      }
    } catch (error) {
      return failure(error, 'Stripe could not refund this order.')
    }
  })

export const cancelSubscriptionFn = createServerFn({ method: 'POST' })
  .validator(z.object({ subscriptionId: z.string().min(1), when: z.enum(['period_end', 'now']) }))
  .handler(async ({ data }): Promise<ActionResult> => {
    const { school } = await requireAdmin()
    if (!features.stripe) return STRIPE_MISSING
    try {
      await cancelSubscription({ db, stripe: requireStripe(), sendEmail, now: () => new Date() }, school, data)
      return {
        ok: true,
        message:
          data.when === 'now'
            ? 'Subscription cancelled. Access has ended.'
            : 'Subscription will cancel at the end of the current period.',
      }
    } catch (error) {
      return failure(error, 'Stripe could not cancel this subscription.')
    }
  })

export interface DiscountsData {
  codes: DiscountCodeRow[]
  /** Published and draft courses, for the "applies to" list. */
  courses: Array<{ id: string; title: string }>
  currency: string
  hasPlans: boolean
  storefrontUrl: string
}

export const fetchDiscounts = createServerFn({ method: 'GET' }).handler(async (): Promise<DiscountsData> => {
  const { school } = await requireAdmin()
  const [codes, courseRows, planRows] = await Promise.all([
    listDiscountCodes(db),
    db
      .select({ id: courses.id, title: courses.title })
      .from(courses)
      .orderBy(asc(courses.position), asc(courses.createdAt)),
    db.select({ id: plans.id }).from(plans).limit(1),
  ])
  return {
    codes,
    courses: courseRows,
    currency: school.currency,
    hasPlans: planRows.length > 0,
    storefrontUrl: siteUrl('/'),
  }
})

export const createDiscountFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; errors: DiscountFormErrors }> => {
    const { school } = await requireAdmin()
    const result = await createDiscountCode(db, school, data)
    return result.ok ? { ok: true } : result
  })

export const setDiscountActiveFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(64), active: z.boolean() }))
  .handler(async ({ data }): Promise<ActionResult> => {
    await requireAdmin()
    return (await setDiscountCodeActive(db, data)) ? { ok: true } : { ok: false, error: 'That code no longer exists.' }
  })

export const deleteDiscountFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().min(1).max(64) }))
  .handler(async ({ data }): Promise<ActionResult> => {
    await requireAdmin()
    await deleteDiscountCode(db, data.id)
    return { ok: true }
  })

interface SubscriptionsData extends SubscriptionsOverview {
  stripe: StripeBannerState
}

export const fetchSubscriptions = createServerFn({ method: 'GET' }).handler(async (): Promise<SubscriptionsData> => {
  const { school } = await requireAdmin()
  const overview = await getSubscriptionsOverview(db, school, new Date())
  return {
    ...overview,
    stripe: await stripeState(),
  }
})

export const saveAllAccessPlan = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; errors: PlanFormErrors }> => {
    const { school } = await requireAdmin()
    const parsed = planFormSchema.safeParse(data)
    if (!parsed.success) return { ok: false, errors: { form: 'Check the form and try again.' } }
    return updateAllAccessPlan(db, school, parsed.data)
  })
