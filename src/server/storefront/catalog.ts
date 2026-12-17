import { and, asc, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import {
  courses,
  entitlements,
  lessons,
  modules,
  plans,
  progress,
  subscriptions,
  type Course,
  type Lesson,
  type Plan,
  type Progress,
  type School,
} from '#/db/schema'
import { ACTIVE_SUBSCRIPTION_STATUSES } from '#/server/entitlements'
import { formatMoney } from '#/lib/money'
import type { CoursePrice, PlanSummary, PlayerSource, SubscriptionSummary } from './types'

export interface Viewer {
  school: School
  user: { id: string; email: string } | null
  isAdmin: boolean
}

/**
 * Side effects that need configuration (signing). Injected so the loaders
 * can be unit tested without keys.
 */
export interface MediaSigner {
  /** Signed embed URL, or null when Stream cannot play this video here. */
  embedUrl(videoId: string, startAt: number): string | null
  /** Signed image URL for a storage path, or null. */
  imageUrl(path: string): string | null
  /** Signed Bunny Stream poster frame for a video, or null. */
  videoThumbnailUrl(videoId: string): string | null
}

/**
 * The course's uploaded image, else the poster frame of its first ready
 * video, so a course shows a real picture before anyone uploads one.
 */
export function courseThumbnailUrl(course: Course, list: Lesson[], media: MediaSigner): string | null {
  if (course.thumbnailPath) return media.imageUrl(course.thumbnailPath)
  for (const lesson of list) {
    if (lesson.videoStatus !== 'ready' || !lesson.videoId) continue
    // Null for videos the signer will not serve (the seed's demo ids), so
    // keep looking rather than give up on the course.
    const url = media.videoThumbnailUrl(lesson.videoId)
    if (url) return url
  }

  return null
}

export const COMPLETE_THRESHOLD = 0.9

export function coursePrice(course: Course): CoursePrice {
  const isFree = course.priceAmount === 0
  return {
    priceAmount: course.priceAmount,
    currency: course.currency,
    priceLabel: isFree ? 'Free' : formatMoney(course.priceAmount, course.currency),
    isFree,
    includedInAllAccess: course.includedInAllAccess,
  }
}

function planSummary(plan: Plan): PlanSummary {
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    amount: plan.amount,
    currency: plan.currency,
    interval: plan.interval,
    priceLabel: formatMoney(plan.amount, plan.currency),
  }
}

/** Active plans, monthly first. */
export async function loadPlans(db: DbOrTx): Promise<PlanSummary[]> {
  const rows = await db.select().from(plans).where(eq(plans.active, true))
  return rows.sort((a, b) => (a.interval === b.interval ? 0 : a.interval === 'month' ? -1 : 1)).map(planSummary)
}

/** The viewer's current subscription (live statuses only), newest first. */
export async function loadSubscription(db: DbOrTx, userId: string): Promise<SubscriptionSummary | null> {
  const rows = await db
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.createdAt))
  const live = rows.find((r) => ACTIVE_SUBSCRIPTION_STATUSES.has(r.sub.status))
  if (!live) return null
  const { sub, plan } = live
  return {
    planName: plan.name,
    priceLabel: `${formatMoney(plan.amount, plan.currency)} a ${plan.interval}`,
    status: sub.status,
    periodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.getTime() : null,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    pastDue: sub.status === 'past_due',
  }
}

interface OutlineModule {
  id: string
  title: string
  lessons: Lesson[]
}

/**
 * Lesson notes are left out (`content` is always null here): they can be
 * large, and only the lesson page needs them (see loadLesson).
 */
export async function loadOutlines(db: DbOrTx, courseIds: string[]): Promise<Map<string, OutlineModule[]>> {
  const out = new Map<string, OutlineModule[]>(courseIds.map((id) => [id, []]))
  if (courseIds.length === 0) return out
  const [moduleRows, lessonRows] = await Promise.all([
    db
      .select()
      .from(modules)
      .where(inArray(modules.courseId, courseIds))
      .orderBy(asc(modules.position), asc(modules.id)),
    db
      .select({ ...getTableColumns(lessons), content: sql<string | null>`null` })
      .from(lessons)
      .where(inArray(lessons.courseId, courseIds))
      .orderBy(asc(lessons.position), asc(lessons.id)),
  ])
  const byModule = new Map<string, OutlineModule>()
  for (const m of moduleRows) {
    const entry: OutlineModule = { id: m.id, title: m.title, lessons: [] }
    byModule.set(m.id, entry)
    out.get(m.courseId)?.push(entry)
  }
  for (const l of lessonRows) byModule.get(l.moduleId)?.lessons.push(l)
  return out
}

export function flatLessons(outline: OutlineModule[]): Lesson[] {
  return outline.flatMap((m) => m.lessons)
}

export function totalDuration(list: Lesson[]): number {
  return list.reduce((sum, l) => sum + (l.durationSeconds ?? 0), 0)
}

export async function loadProgress(db: DbOrTx, userId: string, courseIds: string[]): Promise<Map<string, Progress>> {
  if (courseIds.length === 0) return new Map()
  const rows = await db
    .select()
    .from(progress)
    .where(and(eq(progress.userId, userId), inArray(progress.courseId, courseIds)))
  return new Map(rows.map((r) => [r.lessonId, r]))
}

/**
 * Where to pick a course back up:
 * - nothing watched yet, or everything finished: the first lesson
 * - the most recently touched lesson if it is unfinished
 * - otherwise the next unfinished lesson after it (then any unfinished one)
 */
export function pickResumeLesson(ordered: Lesson[], progressByLesson: Map<string, Progress>): Lesson | null {
  if (ordered.length === 0) return null
  const touched = ordered
    .map((lesson, index) => ({ lesson, index, row: progressByLesson.get(lesson.id) }))
    .filter((x) => x.row)
  if (touched.length === 0) return ordered[0]!
  const done = (l: Lesson) => Boolean(progressByLesson.get(l.id)?.completedAt)
  if (ordered.every(done)) return ordered[0]!
  const latest = touched.reduce((a, b) => (b.row!.updatedAt.getTime() > a.row!.updatedAt.getTime() ? b : a))
  if (!latest.row!.completedAt) return latest.lesson
  return ordered.slice(latest.index + 1).find((l) => !done(l)) ?? ordered.find((l) => !done(l))!
}

/** Demo video ids from scripts/seed.ts never exist on Bunny Stream. */
export function isDemoVideoId(videoId: string): boolean {
  return videoId.startsWith('5eed0000-')
}

/** Only call after an access check. */
export function playerFor(lesson: Lesson, startAt: number, media: MediaSigner): PlayerSource {
  if (lesson.videoStatus === 'uploading' || lesson.videoStatus === 'processing') {
    return { kind: 'processing' }
  }
  if (lesson.videoStatus !== 'ready' || !lesson.videoId) return { kind: 'missing' }
  const url = media.embedUrl(lesson.videoId, startAt)
  return url ? { kind: 'embed', url, startAt } : { kind: 'unconfigured' }
}

/** Resume position for the embed: only for a lesson part way through. */
export function resumePosition(row: Progress | undefined, durationSeconds: number | null): number {
  if (!row || row.completedAt) return 0
  const pos = row.positionSeconds
  const duration = durationSeconds ?? row.durationSeconds ?? 0
  if (pos < 5) return 0
  if (duration > 0 && pos > duration - 10) return 0
  return pos
}

/** A published course by slug, or a draft too for an admin. */
export async function findCourseBySlug(db: DbOrTx, viewer: Viewer, slug: string): Promise<Course | null> {
  const [course] = await db.select().from(courses).where(eq(courses.slug, slug)).limit(1)
  if (!course) return null
  if (course.status !== 'published' && !viewer.isAdmin) return null
  return course
}

/**
 * The viewer's live course-level entitlement sources, keyed by course id,
 * for the "Bought / Granted / Free" labels.
 */
export async function courseEntitlementSources(
  db: DbOrTx,
  userId: string,
  now: Date,
): Promise<Map<string, Set<string>>> {
  const rows = await db
    .select({
      courseId: entitlements.courseId,
      source: entitlements.source,
      expiresAt: entitlements.expiresAt,
    })
    .from(entitlements)
    .where(and(eq(entitlements.userId, userId), eq(entitlements.scope, 'course'), eq(entitlements.status, 'active')))
  const out = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!r.courseId || (r.expiresAt && r.expiresAt <= now)) continue
    const set = out.get(r.courseId) ?? new Set<string>()
    set.add(r.source)
    out.set(r.courseId, set)
  }
  return out
}
