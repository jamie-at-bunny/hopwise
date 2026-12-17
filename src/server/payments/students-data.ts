import { and, asc, desc, eq, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import {
  courses,
  entitlements,
  lessons,
  orders,
  plans,
  progress,
  subscriptions,
  user as users,
  type Entitlement,
  type Order,
  type Plan,
  type Subscription,
} from '#/db/schema'
import { plural } from '#/lib/format'

/** Every user except an admin is a student. */
const notAdmin: SQL = sql`${users.role} <> 'admin'`

function isLive(e: Pick<Entitlement, 'status' | 'expiresAt'>, now: Date): boolean {
  return e.status === 'active' && (!e.expiresAt || e.expiresAt.getTime() > now.getTime())
}

type AccessKind = 'payment_failing' | 'all_access' | 'bought' | 'granted' | 'free' | 'refunded' | 'cancelled' | 'none'

export interface StudentRow {
  id: string
  name: string
  email: string
  access: AccessKind
  boughtCount: number
  /** "4 courses", "Game feel that sticks", "Access removed", ... */
  coursesLabel: string
  /** 0-100 over the lessons of the courses they can open. */
  progressPct: number
  lastActive: Date | null
  hasAllAccess: boolean
  hasBought: boolean
  freeOnly: boolean
  /** When access is payment_failing: when the grace period ends. */
  graceEndsAt: Date | null
}

export type StudentFilter = 'all' | 'allAccess' | 'bought' | 'freeOnly'

interface StudentsQuery {
  /** Matches name or email, case-insensitive. */
  search?: string
  filter?: StudentFilter
  /** 1-based. */
  page?: number
  pageSize?: number
}

export const STUDENTS_PAGE_SIZE = 50

interface FailingStudent {
  id: string
  name: string
  email: string
  /** When their All access ends unless the card is fixed. */
  graceEndsAt: Date | null
}

export interface StudentsList {
  /** One page, most recently active first. */
  students: StudentRow[]
  /** Chip counts for the current search (all filters). */
  counts: { all: number; allAccess: number; bought: number; freeOnly: number }
  page: number
  pageSize: number
  total: number
  /** Students whose All access payment is failing (for the cards under the table). */
  failing: FailingStudent[]
}

/** `%` and `_` typed by the creator are literal, not wildcards. */
function likePattern(search: string): string {
  return `%${search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

const FAILING_LIMIT = 20

/**
 * The Students page: search, filter, counts and paging run in SQL, and the
 * per-student details (labels, progress) are worked out for one page only,
 * so the cost does not grow with the size of the school.
 */
export async function listStudents(db: DbOrTx, now: Date, query: StudentsQuery = {}): Promise<StudentsList> {
  const pageSize = Math.min(Math.max(query.pageSize ?? STUDENTS_PAGE_SIZE, 1), 1000)
  const nowMs = now.getTime()
  const live = (extra: SQL) => sql`exists (
    select 1 from ${entitlements} e
    where e.user_id = ${users.id}
      and e.status = 'active' and (e.expires_at is null or e.expires_at > ${nowMs})
      and ${extra})`
  const hasAllAccess = live(sql`e.scope = 'all_access'`)
  const hasBought = live(sql`e.source = 'purchase'`)
  const freeOnly = sql`(${live(sql`e.source = 'free'`)} and not ${live(sql`e.source <> 'free'`)})`
  const lastActive = sql<number | null>`(select max(p.updated_at) from ${progress} p
    where p.user_id = ${users.id})`

  const search = query.search?.trim().slice(0, 200) ?? ''
  const conditions: SQL[] = [notAdmin]
  if (search) {
    const pattern = likePattern(search)
    conditions.push(
      sql`(lower(${users.name}) like ${pattern} escape '\\' or lower(${users.email}) like ${pattern} escape '\\')`,
    )
  }
  const matching = and(...conditions)

  const [countRow] = await db
    .select({
      all: sql<number>`count(*)`,
      allAccess: sql<number>`coalesce(sum(${hasAllAccess}), 0)`,
      bought: sql<number>`coalesce(sum(${hasBought}), 0)`,
      freeOnly: sql<number>`coalesce(sum(${freeOnly}), 0)`,
    })
    .from(users)
    .where(matching)
  const counts = {
    all: Number(countRow?.all ?? 0),
    allAccess: Number(countRow?.allAccess ?? 0),
    bought: Number(countRow?.bought ?? 0),
    freeOnly: Number(countRow?.freeOnly ?? 0),
  }
  const filter = query.filter ?? 'all'
  const total = counts[filter]
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(Math.floor(query.page ?? 1), 1), pages)

  const filtered =
    filter === 'allAccess'
      ? and(matching, hasAllAccess)
      : filter === 'bought'
        ? and(matching, hasBought)
        : filter === 'freeOnly'
          ? and(matching, freeOnly)
          : matching
  const members = await db
    .select({ id: users.id, name: users.name, email: users.email, lastActive })
    .from(users)
    .where(filtered)
    .orderBy(sql`${lastActive} is null`, sql`${lastActive} desc`, asc(users.name), asc(users.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)

  const students = await studentRows(db, now, members)
  const failing = await failingStudents(db, now)
  return { students, counts, page, pageSize, total, failing }
}

async function studentRows(
  db: DbOrTx,
  now: Date,
  members: Array<{ id: string; name: string; email: string }>,
): Promise<StudentRow[]> {
  if (members.length === 0) return []
  const ids = members.map((m) => m.id)

  const courseRows = await db
    .select({ id: courses.id, title: courses.title, included: courses.includedInAllAccess })
    .from(courses)

  const titleOf = new Map(courseRows.map((c) => [c.id, c.title]))
  const includedIds = courseRows.filter((c) => c.included).map((c) => c.id)

  const lessonCounts = await db
    .select({ courseId: lessons.courseId, n: sql<number>`count(*)` })
    .from(lessons)
    .groupBy(lessons.courseId)
  const lessonsIn = new Map(lessonCounts.map((r) => [r.courseId, Number(r.n)]))

  const ents = await db.select().from(entitlements).where(inArray(entitlements.userId, ids))
  const orderRows = await db
    .select({ userId: orders.userId, status: orders.status })
    .from(orders)
    .where(inArray(orders.userId, ids))
  const subRows = await db
    .select()
    .from(subscriptions)
    .where(inArray(subscriptions.userId, ids))
    .orderBy(desc(subscriptions.createdAt))
  const progressRows = await db
    .select({
      userId: progress.userId,
      courseId: progress.courseId,
      completed: sql<number>`sum(case when ${progress.completedAt} is not null then 1 else 0 end)`,
      lastActive: sql<number>`max(${progress.updatedAt})`,
    })
    .from(progress)
    .where(inArray(progress.userId, ids))
    .groupBy(progress.userId, progress.courseId)

  const group = <T extends { userId: string }>(rows: T[]) => {
    const map = new Map<string, T[]>()
    for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r])
    return map
  }
  const entsBy = group(ents)
  const ordersBy = group(orderRows)
  const subsBy = group(subRows)
  const progressBy = group(progressRows)

  return members.map((m): StudentRow => {
    const live = (entsBy.get(m.id) ?? []).filter((e) => isLive(e, now))
    const userOrders = ordersBy.get(m.id) ?? []
    const sub = subsBy.get(m.id)?.[0] ?? null
    const allAccessRows = live.filter((e) => e.scope === 'all_access')
    const allAccess = allAccessRows.length > 0
    const purchases = live.filter((e) => e.source === 'purchase')
    const grants = live.filter((e) => e.source === 'grant')
    const free = live.filter((e) => e.source === 'free')
    const failing = Boolean(sub && sub.status === 'past_due' && allAccess)

    const accessible = new Set<string>()
    for (const e of live) {
      if (e.scope === 'course' && e.courseId) accessible.add(e.courseId)
    }
    if (allAccess) for (const id of includedIds) accessible.add(id)
    const userProgress = progressBy.get(m.id) ?? []
    let total = 0
    let done = 0
    for (const id of accessible) total += lessonsIn.get(id) ?? 0
    for (const p of userProgress) if (accessible.has(p.courseId)) done += Number(p.completed)
    const lastActiveMs = userProgress.reduce((max, p) => Math.max(max, Number(p.lastActive) || 0), 0)

    const titles = (courseIds: Array<string | null>) =>
      courseIds.flatMap((id) => (id && titleOf.has(id) ? [titleOf.get(id)!] : []))
    const label = (courseIds: Array<string | null>) => {
      const t = [...new Set(titles(courseIds))]
      return t.length === 1 ? t[0]! : plural(t.length, 'course')
    }

    let access: AccessKind
    let coursesLabel: string
    if (failing) {
      access = 'payment_failing'
      coursesLabel = 'All access, retrying card'
    } else if (allAccess) {
      access = 'all_access'
      coursesLabel = plural(accessible.size, 'course')
    } else if (purchases.length > 0) {
      access = 'bought'
      coursesLabel = label([...purchases, ...grants, ...free].map((e) => e.courseId))
    } else if (grants.length > 0) {
      access = 'granted'
      coursesLabel = label([...grants, ...free].map((e) => e.courseId))
    } else if (free.length > 0) {
      access = 'free'
      coursesLabel = label(free.map((e) => e.courseId))
    } else if (userOrders.some((o) => o.status === 'refunded' || o.status === 'disputed')) {
      access = 'refunded'
      coursesLabel = 'Access removed'
    } else if (sub) {
      access = 'cancelled'
      coursesLabel = 'Subscription ended'
    } else {
      access = 'none'
      coursesLabel = 'No courses'
    }

    // The entitlement setSubscriptionEntitlement wrote is the real end date.
    const subscriptionAccessRow = sub
      ? allAccessRows.find((e) => e.source === 'subscription' && e.sourceId === sub.id)
      : undefined

    return {
      id: m.id,
      name: m.name,
      email: m.email,
      access,
      boughtCount: new Set(purchases.map((e) => e.courseId)).size,
      coursesLabel,
      progressPct: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0,
      lastActive: lastActiveMs > 0 ? new Date(lastActiveMs) : null,
      hasAllAccess: allAccess,
      hasBought: purchases.length > 0,
      freeOnly: free.length > 0 && live.every((e) => e.source === 'free'),
      graceEndsAt: failing ? (subscriptionAccessRow?.expiresAt ?? null) : null,
    }
  })
}

/** Past-due subscribers who still have All access, soonest to lose it first. */
async function failingStudents(db: DbOrTx, now: Date): Promise<FailingStudent[]> {
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email, expiresAt: entitlements.expiresAt })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .innerJoin(
      entitlements,
      and(
        eq(entitlements.source, 'subscription'),
        eq(entitlements.sourceId, subscriptions.id),
        eq(entitlements.status, 'active'),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ),
    )
    .where(eq(subscriptions.status, 'past_due'))
    .orderBy(asc(entitlements.expiresAt))
    .limit(FAILING_LIMIT)
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, graceEndsAt: r.expiresAt }))
}

export interface StudentDetail {
  id: string
  name: string
  email: string
  joinedAt: Date
  entitlements: Array<
    Pick<Entitlement, 'id' | 'scope' | 'source' | 'status' | 'expiresAt' | 'revokedReason' | 'createdAt'> & {
      courseTitle: string | null
      live: boolean
    }
  >
  orders: Array<
    Pick<Order, 'id' | 'amount' | 'currency' | 'status' | 'createdAt' | 'stripePaymentIntentId'> & {
      courseTitle: string
    }
  >
  subscriptions: Array<
    Pick<Subscription, 'id' | 'status' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'createdAt'> & {
      plan: Pick<Plan, 'amount' | 'currency' | 'interval'> | null
    }
  >
}

/** One student, or null when there is no such user (or it is an admin). */
export async function getStudentDetail(db: DbOrTx, userId: string, now: Date): Promise<StudentDetail | null> {
  const [member] = await db
    .select({ id: users.id, name: users.name, email: users.email, joinedAt: users.createdAt })
    .from(users)
    .where(and(eq(users.id, userId), notAdmin))
    .limit(1)
  if (!member) return null
  const courseRows = await db.select({ id: courses.id, title: courses.title }).from(courses)

  const titleOf = new Map(courseRows.map((c) => [c.id, c.title]))
  const ents = await db
    .select()
    .from(entitlements)
    .where(eq(entitlements.userId, userId))
    .orderBy(desc(entitlements.createdAt))
  const orderRows = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt))
  const subRows = await db
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .leftJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.createdAt))
  return {
    ...member,
    entitlements: ents.map((e) => ({
      id: e.id,
      scope: e.scope,
      source: e.source,
      status: e.status,
      expiresAt: e.expiresAt,
      revokedReason: e.revokedReason,
      createdAt: e.createdAt,
      courseTitle: e.courseId ? (titleOf.get(e.courseId) ?? null) : null,
      live: isLive(e, now),
    })),
    orders: orderRows.map((o) => ({
      id: o.id,
      amount: o.amount,
      currency: o.currency,
      status: o.status,
      createdAt: o.createdAt,
      stripePaymentIntentId: o.stripePaymentIntentId,
      courseTitle: titleOf.get(o.courseId) ?? 'Course',
    })),
    subscriptions: subRows.map(({ sub, plan }) => ({
      id: sub.id,
      status: sub.status,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      createdAt: sub.createdAt,
      plan: plan ? { amount: plan.amount, currency: plan.currency, interval: plan.interval } : null,
    })),
  }
}
