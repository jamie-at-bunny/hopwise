import { and, eq, gt, inArray, isNull, or, type SQL } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import {
  courses,
  entitlements,
  school,
  type Course,
  type Entitlement,
  type EntitlementScope,
  type EntitlementSource,
  type Lesson,
  type Subscription,
} from '#/db/schema'
import { createId } from '#/lib/id'

/**
 * Entitlements change ONLY from Stripe webhooks, manual grants, or free
 * enrolment. Never from a redirect or success page.
 */

const DAY_MS = 86_400_000

export const ACTIVE_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set(['active', 'trialing', 'past_due'])

const PAID_STATUSES: ReadonlySet<string> = new Set(['active', 'trialing'])

/**
 * A renewal has failed. Stripe has already moved the period on, so the
 * current period is unpaid: access runs only to the end of the last paid
 * period plus the grace days.
 */
export const DUNNING_STATUSES: ReadonlySet<string> = new Set(['past_due', 'unpaid'])

type SubscriptionPeriods = Pick<Subscription, 'status' | 'currentPeriodStart' | 'currentPeriodEnd' | 'paidThrough'>

/**
 * Moves only while the subscription is active or trialing; past_due and
 * unpaid keep the last paid period's end however often Stripe rolls the
 * period forward.
 */
export function nextPaidThrough(
  previous: Pick<Subscription, 'status' | 'currentPeriodEnd' | 'paidThrough'> | null,
  next: Pick<Subscription, 'status' | 'currentPeriodStart' | 'currentPeriodEnd'>,
): Date | null {
  if (PAID_STATUSES.has(next.status)) return next.currentPeriodEnd
  if (previous?.paidThrough) return previous.paidThrough
  if (DUNNING_STATUSES.has(next.status)) {
    // No paid period on record yet: a row from before paid_through existed,
    // whose period end was the paid one, or the unpaid period's start.
    if (previous && PAID_STATUSES.has(previous.status) && previous.currentPeriodEnd) {
      return previous.currentPeriodEnd
    }
    return next.currentPeriodStart
  }
  return null
}

/**
 * What a subscription grants: whether it keeps All access and until when.
 * active / trialing: current_period_end + grace. past_due / unpaid: the end
 * of the last paid period + grace (never the unpaid period's end; with no
 * paid period known, access ends now). Anything else: no access.
 */
export function subscriptionAccess(
  subscription: SubscriptionPeriods,
  graceDays: number,
  now: Date = new Date(),
): { keep: boolean; expiresAt: Date | null } {
  const grace = (d: Date) => new Date(d.getTime() + graceDays * DAY_MS)
  if (PAID_STATUSES.has(subscription.status)) {
    return { keep: true, expiresAt: subscription.currentPeriodEnd ? grace(subscription.currentPeriodEnd) : null }
  }
  if (DUNNING_STATUSES.has(subscription.status)) {
    const paid = subscription.paidThrough ?? subscription.currentPeriodStart
    return { keep: true, expiresAt: paid ? grace(paid) : now }
  }
  return { keep: false, expiresAt: null }
}

function liveAt(now: Date): SQL {
  return and(eq(entitlements.status, 'active'), or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)))!
}

type CourseForAccess = Pick<Course, 'id' | 'includedInAllAccess'>

export async function canAccessCourse(
  db: DbOrTx,
  args: { userId: string; course: CourseForAccess; now?: Date },
): Promise<boolean> {
  const { userId, course } = args
  const scopeMatch = course.includedInAllAccess
    ? or(
        and(eq(entitlements.scope, 'course'), eq(entitlements.courseId, course.id)),
        eq(entitlements.scope, 'all_access'),
      )
    : and(eq(entitlements.scope, 'course'), eq(entitlements.courseId, course.id))
  const rows = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(and(eq(entitlements.userId, userId), liveAt(args.now ?? new Date()), scopeMatch))
    .limit(1)
  return rows.length > 0
}

type WatchReason = 'admin' | 'preview' | 'entitled' | 'signed_out' | 'not_entitled'

export async function canWatchLesson(
  db: DbOrTx,
  args: {
    user: { id: string } | null
    course: CourseForAccess & Pick<Course, 'status'>
    lesson: Pick<Lesson, 'courseId' | 'isFreePreview'>
    isAdmin: boolean
    now?: Date
  },
): Promise<{ allowed: boolean; reason: WatchReason }> {
  const { user, course, lesson } = args
  if (lesson.courseId !== course.id) {
    return { allowed: false, reason: user ? 'not_entitled' : 'signed_out' }
  }
  if (args.isAdmin) return { allowed: true, reason: 'admin' }
  if (course.status === 'published' && lesson.isFreePreview) {
    return { allowed: true, reason: 'preview' }
  }
  if (!user) return { allowed: false, reason: 'signed_out' }
  const entitled = await canAccessCourse(db, {
    userId: user.id,
    course,
    now: args.now,
  })
  return entitled ? { allowed: true, reason: 'entitled' } : { allowed: false, reason: 'not_entitled' }
}

interface GrantInput {
  userId: string
  scope: EntitlementScope
  /** Required for scope `course`, must be null/omitted for `all_access`. */
  courseId?: string | null
  source: EntitlementSource
  /** Order id, subscription id, or null (manual grant / free). */
  sourceId?: string | null
  /** null = never expires. */
  expiresAt?: Date | null
}

function identity(input: {
  userId: string
  scope: EntitlementScope
  courseId: string | null
  source: EntitlementSource
  sourceId: string | null
}): SQL {
  return and(
    eq(entitlements.userId, input.userId),
    eq(entitlements.scope, input.scope),
    input.courseId === null ? isNull(entitlements.courseId) : eq(entitlements.courseId, input.courseId),
    eq(entitlements.source, input.source),
    input.sourceId === null ? isNull(entitlements.sourceId) : eq(entitlements.sourceId, input.sourceId),
  )!
}

/** Granting is an idempotent upsert, so webhook retries are safe. */
export type GrantResult = Entitlement & {
  /** True when a new row was inserted (false for re-grants / updates). */
  created: boolean
}

export async function grantEntitlement(db: DbOrTx, input: GrantInput): Promise<GrantResult> {
  const courseId = input.courseId ?? null
  const sourceId = input.sourceId ?? null
  if (input.scope === 'course' && !courseId) {
    throw new Error('grantEntitlement: scope "course" needs a courseId')
  }
  if (input.scope === 'all_access' && courseId) {
    throw new Error('grantEntitlement: scope "all_access" must not have a courseId')
  }
  if (courseId) {
    const [course] = await db.select({ id: courses.id }).from(courses).where(eq(courses.id, courseId)).limit(1)
    if (!course) throw new Error('grantEntitlement: course not found')
  }
  const key = { ...input, courseId, sourceId }
  const expiresAt = input.expiresAt ?? null
  const [existing] = await db.select().from(entitlements).where(identity(key)).limit(1)
  if (existing) {
    const [updated] = await db
      .update(entitlements)
      .set({ status: 'active', revokedReason: null, expiresAt, updatedAt: new Date() })
      .where(eq(entitlements.id, existing.id))
      .returning()
    return { ...updated!, created: false }
  }
  const [created] = await db
    .insert(entitlements)
    .values({
      id: createId(),
      userId: input.userId,
      scope: input.scope,
      courseId,
      source: input.source,
      sourceId,
      status: 'active',
      expiresAt,
    })
    .returning()
  return { ...created!, created: true }
}

interface RevokeInput {
  source: EntitlementSource
  /** Order / subscription id. When null, `userId` is required. */
  sourceId: string | null
  /** Narrow to one user (required for sourceless grants/free enrolments). */
  userId?: string
  courseId?: string
  /**
   * Narrow to exactly one row (e.g. the creator revoking one manual grant).
   * The other filters still apply, so an id from another source matches
   * nothing.
   */
  entitlementId?: string
  /** Stored on the row, e.g. `refunded`, `disputed`, `subscription_canceled`. */
  reason: string
}

export async function revokeEntitlements(db: DbOrTx, input: RevokeInput): Promise<number> {
  if (input.sourceId === null && !input.userId) {
    throw new Error('revokeEntitlements: a null sourceId needs a userId')
  }
  const conditions: SQL[] = [
    eq(entitlements.source, input.source),
    eq(entitlements.status, 'active'),
    input.sourceId === null ? isNull(entitlements.sourceId) : eq(entitlements.sourceId, input.sourceId),
  ]
  if (input.userId) conditions.push(eq(entitlements.userId, input.userId))
  if (input.courseId) conditions.push(eq(entitlements.courseId, input.courseId))
  if (input.entitlementId) conditions.push(eq(entitlements.id, input.entitlementId))
  const rows = await db
    .update(entitlements)
    .set({ status: 'revoked', revokedReason: input.reason, updatedAt: new Date() })
    .where(and(...conditions))
    .returning({ id: entitlements.id })
  return rows.length
}

/** The only place that decides a subscriber's access (see subscriptionAccess). */
export async function setSubscriptionEntitlement(
  db: DbOrTx,
  subscription: Pick<Subscription, 'id' | 'userId'> & SubscriptionPeriods,
  opts: { gracePeriodDays?: number; now?: Date } = {},
): Promise<{ active: boolean; entitlement: Entitlement | null }> {
  let graceDays = opts.gracePeriodDays
  if (graceDays === undefined) {
    const [row] = await db.select({ gracePeriodDays: school.gracePeriodDays }).from(school).limit(1)
    graceDays = row?.gracePeriodDays ?? 0
  }
  const access = subscriptionAccess(subscription, graceDays, opts.now)
  if (access.keep) {
    const entitlement = await grantEntitlement(db, {
      userId: subscription.userId,
      scope: 'all_access',
      source: 'subscription',
      sourceId: subscription.id,
      expiresAt: access.expiresAt,
    })
    return { active: true, entitlement }
  }
  await revokeEntitlements(db, {
    source: 'subscription',
    sourceId: subscription.id,
    reason: `subscription_${subscription.status}`,
  })
  return { active: false, entitlement: null }
}

export async function listAccessibleCourseIds(db: DbOrTx, userId: string, now: Date = new Date()): Promise<string[]> {
  const rows = await db
    .select({ scope: entitlements.scope, courseId: entitlements.courseId })
    .from(entitlements)
    .where(and(eq(entitlements.userId, userId), liveAt(now)))
  const ids = new Set<string>()
  const direct = rows.flatMap((r) => (r.scope === 'course' && r.courseId ? [r.courseId] : []))
  if (direct.length > 0) {
    // Only ids of courses that still exist.
    const owned = await db.select({ id: courses.id }).from(courses).where(inArray(courses.id, direct))
    for (const c of owned) ids.add(c.id)
  }
  if (rows.some((r) => r.scope === 'all_access')) {
    const included = await db.select({ id: courses.id }).from(courses).where(eq(courses.includedInAllAccess, true))
    for (const c of included) ids.add(c.id)
  }
  return [...ids]
}

export async function hasAllAccess(db: DbOrTx, userId: string, now: Date = new Date()): Promise<boolean> {
  const rows = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(and(eq(entitlements.userId, userId), eq(entitlements.scope, 'all_access'), liveAt(now)))
    .limit(1)
  return rows.length > 0
}
