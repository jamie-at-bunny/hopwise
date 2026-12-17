import { and, desc, eq, gte, inArray, lt, not, or, sql, type SQL } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import {
  activity,
  courses,
  orders,
  plans,
  progress,
  subscriptions,
  user as users,
  type Plan,
  type School,
} from '#/db/schema'
import { ACTIVE_SUBSCRIPTION_STATUSES, subscriptionAccess } from '#/server/entitlements'

/** Everything is computed from stored rows (no Stripe calls), so the pages render without keys. */

function monthBounds(now: Date): { start: Date; previousStart: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const previousStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  return { start, previousStart }
}

export interface OverviewStats {
  currency: string
  /** Paid (not refunded or disputed) course orders created this month. */
  courseRevenueThisMonth: number
  courseRevenueLastMonth: number
  courseSalesThisMonth: number
  /** Subscriptions with access right now (active, trialing, past due). */
  subscribers: number
  /** The monthly All access price, if there is an active monthly plan. */
  monthlyPlan: { amount: number; currency: string } | null
  secondsWatched: number
  recentActivity: ActivityItem[]
}

export async function getOverviewStats(
  db: DbOrTx,
  school: Pick<School, 'currency'>,
  now: Date,
): Promise<OverviewStats> {
  const { start, previousStart } = monthBounds(now)
  const orderTotals = async (from: Date, to: Date) => {
    const [row] = await db
      .select({
        total: sql<number>`coalesce(sum(${orders.amount}), 0)`,
        n: sql<number>`count(*)`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.status, 'paid'),
          eq(orders.currency, school.currency),
          gte(orders.createdAt, from),
          lt(orders.createdAt, to),
        ),
      )
    return { total: Number(row?.total ?? 0), n: Number(row?.n ?? 0) }
  }
  const thisMonth = await orderTotals(start, new Date(now.getTime() + 1))
  const lastMonth = await orderTotals(previousStart, start)

  const [subs] = await db
    .select({ n: sql<number>`count(*)` })
    .from(subscriptions)
    .where(inArray(subscriptions.status, [...ACTIVE_SUBSCRIPTION_STATUSES]))
  const [monthly] = await db
    .select({ amount: plans.amount, currency: plans.currency })
    .from(plans)
    .where(and(eq(plans.interval, 'month'), eq(plans.active, true)))
    .limit(1)
  const [watched] = await db
    .select({ seconds: sql<number>`coalesce(sum(${progress.positionSeconds}), 0)` })
    .from(progress)

  const recent = await db
    .select({
      id: activity.id,
      type: activity.type,
      title: activity.title,
      detail: activity.detail,
      createdAt: activity.createdAt,
    })
    .from(activity)
    .orderBy(desc(activity.createdAt))
    .limit(6)

  return {
    currency: school.currency,
    courseRevenueThisMonth: thisMonth.total,
    courseRevenueLastMonth: lastMonth.total,
    courseSalesThisMonth: thisMonth.n,
    subscribers: Number(subs?.n ?? 0),
    monthlyPlan: monthly ?? null,
    secondsWatched: Number(watched?.seconds ?? 0),
    recentActivity: recent,
  }
}

const ACTIVITY_PAGE_SIZE = 50

/**
 * Filters on the activity page, by the prefix of `activity.type`
 * (`order.paid` is a sale). `other` is everything the named groups leave
 * out (Stripe, domain and school events), so a new type always shows up
 * somewhere.
 */
export const ACTIVITY_FILTERS = ['all', 'sales', 'subscriptions', 'students', 'courses', 'other'] as const
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number]

const ACTIVITY_PREFIXES: Record<Exclude<ActivityFilter, 'all' | 'other'>, string[]> = {
  sales: ['order.'],
  subscriptions: ['subscription.'],
  students: ['enrolment.', 'access.'],
  courses: ['course.', 'video.'],
}

export interface ActivityItem {
  id: string
  type: string
  title: string
  detail: string | null
  createdAt: Date
}

export interface ActivityList {
  items: ActivityItem[]
  filter: ActivityFilter
  page: number
  pageSize: number
  total: number
}

/** `type` starts with one of the prefixes. Prefixes are constants, never user input. */
function typeStartsWith(prefixes: string[]): SQL {
  return or(...prefixes.map((p) => sql`substr(${activity.type}, 1, ${p.length}) = ${p}`))!
}

export async function listActivity(
  db: DbOrTx,
  query: { filter?: ActivityFilter; page?: number; pageSize?: number } = {},
): Promise<ActivityList> {
  const filter = query.filter ?? 'all'
  const pageSize = Math.min(Math.max(Math.floor(query.pageSize ?? ACTIVITY_PAGE_SIZE), 1), 200)
  const conditions: SQL[] = []
  if (filter === 'other') {
    conditions.push(not(typeStartsWith(Object.values(ACTIVITY_PREFIXES).flat())))
  } else if (filter !== 'all') {
    conditions.push(typeStartsWith(ACTIVITY_PREFIXES[filter]))
  }
  const where = and(...conditions)

  const [countRow] = await db.select({ n: sql<number>`count(*)` }).from(activity).where(where)
  const total = Number(countRow?.n ?? 0)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(Math.floor(query.page ?? 1), 1), pages)
  const items = await db
    .select({
      id: activity.id,
      type: activity.type,
      title: activity.title,
      detail: activity.detail,
      createdAt: activity.createdAt,
    })
    .from(activity)
    .where(where)
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
  return { items, filter, page, pageSize, total }
}

export interface SubscriptionsOverview {
  currency: string
  /** Monthly recurring revenue at each subscriber's plan's current price. */
  mrr: number
  activeSubscribers: number
  monthlySubscribers: number
  yearlySubscribers: number
  cancelledThisMonth: number
  cancelledYearlyThisMonth: number
  plans: { month: Plan | null; year: Plan | null }
  courses: Array<{ id: string; title: string; status: string; included: boolean }>
  autoInclude: boolean
  gracePeriodDays: number
  subscribers: Array<{
    id: string
    userId: string
    name: string
    email: string
    interval: 'month' | 'year' | null
    planAmount: number | null
    planCurrency: string | null
    status: string
    cancelAtPeriodEnd: boolean
    currentPeriodEnd: Date | null
    graceEndsAt: Date | null
  }>
}

export async function getSubscriptionsOverview(
  db: DbOrTx,
  school: Pick<School, 'currency' | 'allAccessAutoInclude' | 'gracePeriodDays'>,
  now: Date,
): Promise<SubscriptionsOverview> {
  const { start } = monthBounds(now)
  const planRows = await db.select().from(plans)
  const rows = await db
    .select({ sub: subscriptions, name: users.name, email: users.email })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .orderBy(desc(subscriptions.createdAt))
  const planOf = new Map(planRows.map((p) => [p.id, p]))
  const live = rows.filter((r) => ACTIVE_SUBSCRIPTION_STATUSES.has(r.sub.status))
  const paying = live.filter((r) => r.sub.status === 'active' || r.sub.status === 'past_due')
  const mrr = paying.reduce((sum, r) => {
    const plan = planOf.get(r.sub.planId)
    if (!plan || plan.currency !== school.currency) return sum
    return sum + (plan.interval === 'year' ? Math.round(plan.amount / 12) : plan.amount)
  }, 0)
  const cancelled = rows.filter((r) => r.sub.status === 'canceled' && r.sub.updatedAt.getTime() >= start.getTime())
  const courseRows = await db
    .select({
      id: courses.id,
      title: courses.title,
      status: courses.status,
      included: courses.includedInAllAccess,
    })
    .from(courses)
    .orderBy(courses.position, courses.createdAt)

  return {
    currency: school.currency,
    mrr,
    activeSubscribers: live.length,
    monthlySubscribers: live.filter((r) => planOf.get(r.sub.planId)?.interval === 'month').length,
    yearlySubscribers: live.filter((r) => planOf.get(r.sub.planId)?.interval === 'year').length,
    cancelledThisMonth: cancelled.length,
    cancelledYearlyThisMonth: cancelled.filter((r) => planOf.get(r.sub.planId)?.interval === 'year').length,
    plans: {
      month: planRows.find((p) => p.interval === 'month') ?? null,
      year: planRows.find((p) => p.interval === 'year') ?? null,
    },
    courses: courseRows,
    autoInclude: school.allAccessAutoInclude,
    gracePeriodDays: school.gracePeriodDays,
    subscribers: rows
      .filter((r) => r.sub.status !== 'canceled' && r.sub.status !== 'incomplete_expired')
      .map((r) => {
        const plan = planOf.get(r.sub.planId) ?? null
        return {
          id: r.sub.id,
          userId: r.sub.userId,
          name: r.name,
          email: r.email,
          interval: plan?.interval ?? null,
          planAmount: plan?.amount ?? null,
          planCurrency: plan?.currency ?? null,
          status: r.sub.status,
          cancelAtPeriodEnd: r.sub.cancelAtPeriodEnd,
          currentPeriodEnd: r.sub.currentPeriodEnd,
          graceEndsAt:
            r.sub.status === 'past_due' ? subscriptionAccess(r.sub, school.gracePeriodDays, now).expiresAt : null,
        }
      }),
  }
}
