import { asc, count, eq, inArray } from 'drizzle-orm'
import { features } from '#/lib/env'
import type { DbOrTx } from '#/db'
import { attachments, courses, lessons, type Course } from '#/db/schema'
import { canAccessCourse, hasAllAccess, listAccessibleCourseIds } from '#/server/entitlements'
import { siteUrl } from '#/server/school'
import {
  courseEntitlementSources,
  coursePrice,
  courseThumbnailUrl,
  findCourseBySlug,
  flatLessons,
  loadOutlines,
  loadPlans,
  loadProgress,
  loadSubscription,
  pickResumeLesson,
  playerFor,
  resumePosition,
  totalDuration,
  type MediaSigner,
  type Viewer,
} from './catalog'
import type {
  AccessLabel,
  AccessState,
  CourseCard,
  CoursePageData,
  LibraryCourse,
  LibraryData,
  StorefrontHome,
} from './types'

export async function loadStorefrontHome(
  db: DbOrTx,
  viewer: Viewer,
  media: MediaSigner,
  now: Date = new Date(),
): Promise<StorefrontHome> {
  const { school, user } = viewer
  const rows = await db
    .select()
    .from(courses)
    .where(eq(courses.status, 'published'))
    .orderBy(asc(courses.position), asc(courses.createdAt))
  const ids = rows.map((c) => c.id)
  const [outlines, accessible, plans, subscribed, subscription] = await Promise.all([
    loadOutlines(db, ids),
    user ? listAccessibleCourseIds(db, user.id, now) : Promise.resolve([]),
    loadPlans(db),
    user ? hasAllAccess(db, user.id, now) : Promise.resolve(false),
    user ? loadSubscription(db, user.id) : Promise.resolve(null),
  ])
  const accessibleSet = new Set(accessible)
  const cards: CourseCard[] = rows.map((c) => {
    const list = flatLessons(outlines.get(c.id) ?? [])
    return {
      id: c.id,
      slug: c.slug,
      title: c.title,
      summary: c.summary,
      thumbnailUrl: courseThumbnailUrl(c, list, media),
      lessonCount: list.length,
      durationSeconds: totalDuration(list),
      hasAccess: viewer.isAdmin || accessibleSet.has(c.id),
      ...coursePrice(c),
    }
  })
  return {
    school: { name: school.name, tagline: school.tagline, description: school.description },
    courses: cards,
    plans,
    subscribed,
    subscription,
    stripeReady: features.stripe,
    canonicalUrl: siteUrl('/'),
  }
}

/** The public course page. Null when the course is not visible here. */
export async function loadCoursePage(
  db: DbOrTx,
  viewer: Viewer,
  slug: string,
  media: MediaSigner,
  now: Date = new Date(),
): Promise<CoursePageData | null> {
  const { school, user, isAdmin } = viewer
  const course = await findCourseBySlug(db, viewer, slug)
  if (!course) return null
  const outline = (await loadOutlines(db, [course.id])).get(course.id) ?? []
  const list = flatLessons(outline)
  const entitled = !isAdmin && user ? await canAccessCourse(db, { userId: user.id, course, now }) : false
  const published = course.status === 'published'
  const [progressRows, plans, subscribed, attachmentCount] = await Promise.all([
    user ? loadProgress(db, user.id, [course.id]) : Promise.resolve(new Map()),
    loadPlans(db),
    user ? hasAllAccess(db, user.id, now) : Promise.resolve(false),
    countAttachments(db, course.id),
  ])

  const canWatch = (l: (typeof list)[number]) => isAdmin || entitled || (published && l.isFreePreview)
  const previewLesson = list.find((l) => l.isFreePreview && (published || isAdmin)) ?? null
  const access: AccessState = isAdmin ? 'admin' : entitled ? 'entitled' : previewLesson ? 'preview-only' : 'none'

  return {
    schoolName: school.name,
    course: {
      id: course.id,
      slug: course.slug,
      title: course.title,
      summary: course.summary,
      description: course.description,
      outcomesTitle: course.outcomesTitle,
      outcomesBody: course.outcomesBody,
      thumbnailUrl: courseThumbnailUrl(course, list, media),
      status: course.status,
      ...coursePrice(course),
    },
    modules: outline.map((m) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        durationSeconds: l.durationSeconds,
        isFreePreview: l.isFreePreview,
        ready: l.videoStatus === 'ready',
        locked: !canWatch(l),
        completed: Boolean(progressRows.get(l.id)?.completedAt),
      })),
    })),
    lessonCount: list.length,
    durationSeconds: totalDuration(list),
    hasAttachments: attachmentCount > 0,
    access,
    signedIn: Boolean(user),
    preview: previewLesson
      ? {
          lessonId: previewLesson.id,
          title: previewLesson.title,
          durationSeconds: previewLesson.durationSeconds,
          player: playerFor(
            previewLesson,
            resumePosition(progressRows.get(previewLesson.id), previewLesson.durationSeconds),
            media,
          ),
        }
      : null,
    firstLessonId: list[0]?.id ?? null,
    resumeLessonId: isAdmin || entitled ? (pickResumeLesson(list, progressRows)?.id ?? null) : null,
    plans,
    subscribed,
    stripeReady: features.stripe,
    canonicalUrl: siteUrl(`/courses/${course.slug}`),
  }
}

async function countAttachments(db: DbOrTx, courseId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(attachments)
    .innerJoin(lessons, eq(lessons.id, attachments.lessonId))
    .where(eq(lessons.courseId, courseId))
  return row?.n ?? 0
}

function accessLabel(course: Course, sources: Set<string> | undefined, isAdmin: boolean): AccessLabel {
  if (isAdmin) return 'Your course'
  if (sources?.has('purchase')) return 'Bought'
  if (sources?.has('grant')) return 'Granted'
  if (sources?.has('free')) return 'Free'
  return course.priceAmount === 0 ? 'Free' : 'All access'
}

const STATE_ORDER = { in_progress: 0, not_started: 1, completed: 2 } as const

export async function loadLibrary(
  db: DbOrTx,
  viewer: Viewer & { user: { id: string; email: string } },
  media: MediaSigner,
  now: Date = new Date(),
): Promise<LibraryData> {
  const { user, isAdmin } = viewer
  const ids = isAdmin
    ? (await db.select({ id: courses.id }).from(courses)).map((r) => r.id)
    : await listAccessibleCourseIds(db, user.id, now)

  const rows =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(courses)
          .where(inArray(courses.id, ids))
          .orderBy(asc(courses.position), asc(courses.createdAt))
  const visible = rows.filter((c) => isAdmin || c.status === 'published')
  const visibleIds = visible.map((c) => c.id)
  const [outlines, progressRows, sources, subscription] = await Promise.all([
    loadOutlines(db, visibleIds),
    loadProgress(db, user.id, visibleIds),
    courseEntitlementSources(db, user.id, now),
    loadSubscription(db, user.id),
  ])

  const items: LibraryCourse[] = visible.map((c) => {
    const list = flatLessons(outlines.get(c.id) ?? [])
    const mine = list.map((l) => progressRows.get(l.id)).filter((r) => r !== undefined)
    const completedCount = mine.filter((r) => r.completedAt).length
    const lessonCount = list.length
    const resumeLesson = pickResumeLesson(list, progressRows)
    const resumeRow = resumeLesson ? progressRows.get(resumeLesson.id) : undefined
    const duration = resumeLesson?.durationSeconds ?? resumeRow?.durationSeconds ?? null
    const state: LibraryCourse['state'] =
      lessonCount > 0 && completedCount === lessonCount
        ? 'completed'
        : mine.length === 0
          ? 'not_started'
          : 'in_progress'
    return {
      id: c.id,
      slug: c.slug,
      title: c.title,
      thumbnailUrl: courseThumbnailUrl(c, list, media),
      lessonCount,
      completedCount,
      percent: lessonCount === 0 ? 0 : Math.round((completedCount / lessonCount) * 100),
      state,
      accessLabel: accessLabel(c, sources.get(c.id), isAdmin),
      resume: resumeLesson
        ? {
            lessonId: resumeLesson.id,
            title: resumeLesson.title,
            number: list.indexOf(resumeLesson) + 1,
            secondsLeft:
              duration === null
                ? null
                : Math.max(0, duration - (resumeRow && !resumeRow.completedAt ? resumeRow.positionSeconds : 0)),
          }
        : null,
      lastActivityAt: mine.length ? Math.max(...mine.map((r) => r.updatedAt.getTime())) : null,
    }
  })

  items.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))
  const continueWatching =
    items
      .filter((c) => c.state === 'in_progress' && c.resume)
      .sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0] ?? null

  return { email: user.email, courses: items, continueWatching, subscription }
}
