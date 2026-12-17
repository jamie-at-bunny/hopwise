import { and, asc, eq, sql } from 'drizzle-orm'
import { features } from '#/lib/env'
import type { DbOrTx } from '#/db'
import { attachments, courses, lessons, progress, type Course, type Lesson } from '#/db/schema'
import { canAccessCourse, canWatchLesson } from '#/server/entitlements'
import {
  COMPLETE_THRESHOLD,
  coursePrice,
  findCourseBySlug,
  flatLessons,
  loadOutlines,
  loadPlans,
  loadProgress,
  playerFor,
  resumePosition,
  type MediaSigner,
  type Viewer,
} from './catalog'
import type { LessonData, LessonNav } from './types'

type SignedInViewer = Viewer & { user: { id: string; email: string } }

/**
 * Null when the course or lesson is not visible (404). When the viewer may
 * not watch, the payload carries no player and no attachments.
 */
export async function loadLesson(
  db: DbOrTx,
  viewer: Viewer,
  input: { courseSlug: string; lessonId: string },
  media: MediaSigner,
  now: Date = new Date(),
): Promise<LessonData | null> {
  const { user, isAdmin } = viewer
  const course = await findCourseBySlug(db, viewer, input.courseSlug)
  if (!course) return null
  const outline = (await loadOutlines(db, [course.id])).get(course.id) ?? []
  const list = flatLessons(outline)
  const index = list.findIndex((l) => l.id === input.lessonId)
  const lesson = list[index]
  if (!lesson) return null

  const watch = await canWatchLesson(db, { user, course, lesson, isAdmin, now })
  const fullAccess =
    isAdmin ||
    watch.reason === 'entitled' ||
    (user ? await canAccessCourse(db, { userId: user.id, course, now }) : false)
  const published = course.status === 'published'
  const locked = (l: Lesson) => !(fullAccess || (published && l.isFreePreview))
  const [progressRows, plans] = await Promise.all([
    user ? loadProgress(db, user.id, [course.id]) : Promise.resolve(new Map()),
    loadPlans(db),
  ])
  const nav = (l: Lesson | undefined): LessonNav | null => (l ? { id: l.id, title: l.title, locked: locked(l) } : null)
  const moduleIndex = outline.findIndex((m) => m.id === lesson.moduleId)

  const base = {
    course: {
      id: course.id,
      slug: course.slug,
      title: course.title,
      status: course.status,
      ...coursePrice(course),
    },
    lesson: {
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      durationSeconds: lesson.durationSeconds,
      isFreePreview: lesson.isFreePreview,
      moduleTitle: outline[moduleIndex]?.title ?? '',
      moduleNumber: moduleIndex + 1,
      number: index + 1,
    },
    curriculum: outline.map((m) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        durationSeconds: l.durationSeconds,
        isFreePreview: l.isFreePreview,
        ready: l.videoStatus === 'ready',
        locked: locked(l),
        completed: Boolean(progressRows.get(l.id)?.completedAt),
      })),
    })),
    lessonCount: list.length,
    completedCount: list.filter((l) => progressRows.get(l.id)?.completedAt).length,
    previous: nav(list[index - 1]),
    next: nav(list[index + 1]),
    signedIn: Boolean(user),
    isAdmin,
    plans,
    stripeReady: features.stripe,
  }

  if (!watch.allowed) {
    return {
      ...base,
      allowed: false,
      reason: watch.reason === 'signed_out' ? 'signed_out' : 'not_entitled',
    }
  }

  const files = await db
    .select({ id: attachments.id, name: attachments.name, sizeBytes: attachments.sizeBytes })
    .from(attachments)
    .where(eq(attachments.lessonId, lesson.id))
    .orderBy(asc(attachments.createdAt), asc(attachments.name))
  // The outline carries no notes; read this lesson's now that it may be watched.
  const [notes] = await db.select({ content: lessons.content }).from(lessons).where(eq(lessons.id, lesson.id)).limit(1)
  const row = progressRows.get(lesson.id)
  return {
    ...base,
    allowed: true,
    // A free preview watched by someone who has the course counts as entitled.
    reason: isAdmin ? 'admin' : fullAccess ? 'entitled' : 'preview',
    player: playerFor(lesson, resumePosition(row, lesson.durationSeconds), media),
    content: notes?.content ?? null,
    // Downloads need the course, even on a free preview.
    attachments: fullAccess ? files : [],
    lockedDownloads: fullAccess ? 0 : files.length,
    progress: row ? { positionSeconds: row.positionSeconds, completed: Boolean(row.completedAt) } : null,
  }
}

/** Null unless this viewer may watch the lesson. Drafts are only visible to admins. */
async function watchableLesson(
  db: DbOrTx,
  viewer: Viewer,
  lessonId: string,
  now: Date,
): Promise<{ lesson: Lesson; course: Course } | null> {
  const [found] = await db
    .select({ lesson: lessons, course: courses })
    .from(lessons)
    .innerJoin(courses, eq(courses.id, lessons.courseId))
    .where(and(eq(lessons.id, lessonId)))
    .limit(1)
  if (!found) return null
  if (found.course.status !== 'published' && !viewer.isAdmin) return null
  const watch = await canWatchLesson(db, {
    user: viewer.user,
    course: found.course,
    lesson: found.lesson,
    isAdmin: viewer.isAdmin,
    now,
  })
  return watch.allowed ? found : null
}

/**
 * Saves the playback position. A lesson completes once 90% has been
 * watched; saving a position never un-completes it. Null when the viewer
 * may not watch the lesson.
 */
export async function recordProgress(
  db: DbOrTx,
  viewer: SignedInViewer,
  input: { lessonId: string; positionSeconds: number; durationSeconds: number },
  now: Date = new Date(),
): Promise<{ completed: boolean } | null> {
  const found = await watchableLesson(db, viewer, input.lessonId, now)
  if (!found) return null
  const duration = Math.max(0, Math.round(input.durationSeconds))
  let position = Math.max(0, Math.round(input.positionSeconds))
  if (duration > 0) position = Math.min(position, duration)
  const reached = duration > 0 && position / duration >= COMPLETE_THRESHOLD
  const [row] = await db
    .insert(progress)
    .values({
      userId: viewer.user.id,
      courseId: found.course.id,
      lessonId: found.lesson.id,
      positionSeconds: position,
      durationSeconds: duration || null,
      completedAt: reached ? now : null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [progress.userId, progress.lessonId],
      set: {
        positionSeconds: position,
        durationSeconds: duration || sql`${progress.durationSeconds}`,
        completedAt: reached ? sql`coalesce(${progress.completedAt}, ${now.getTime()})` : sql`${progress.completedAt}`,
        updatedAt: now,
      },
    })
    .returning({ completedAt: progress.completedAt })
  return { completed: Boolean(row?.completedAt) }
}

/** The mark complete toggle (and the player's `ended` event). */
export async function setLessonCompleted(
  db: DbOrTx,
  viewer: SignedInViewer,
  input: { lessonId: string; completed: boolean },
  now: Date = new Date(),
): Promise<{ completed: boolean } | null> {
  const found = await watchableLesson(db, viewer, input.lessonId, now)
  if (!found) return null
  const completedAt = input.completed ? now : null
  await db
    .insert(progress)
    .values({
      userId: viewer.user.id,
      courseId: found.course.id,
      lessonId: found.lesson.id,
      positionSeconds: 0,
      durationSeconds: found.lesson.durationSeconds,
      completedAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [progress.userId, progress.lessonId],
      set: {
        completedAt: input.completed ? sql`coalesce(${progress.completedAt}, ${now.getTime()})` : null,
        updatedAt: now,
      },
    })
  return { completed: input.completed }
}

/**
 * The storage path of an attachment, else null. Downloads need the course
 * (or All access), so a free preview's video is open but its files are not.
 */
export async function authoriseAttachment(
  db: DbOrTx,
  viewer: Viewer,
  attachmentId: string,
  now: Date = new Date(),
): Promise<{ storagePath: string; name: string } | null> {
  const [file] = await db.select().from(attachments).where(eq(attachments.id, attachmentId)).limit(1)
  if (!file) return null
  const [found] = await db
    .select({ course: courses })
    .from(lessons)
    .innerJoin(courses, eq(courses.id, lessons.courseId))
    .where(eq(lessons.id, file.lessonId))
    .limit(1)
  if (!found) return null
  const { user, isAdmin } = viewer
  const allowed =
    isAdmin ||
    (found.course.status === 'published' &&
      user !== null &&
      (await canAccessCourse(db, { userId: user.id, course: found.course, now })))

  return allowed ? { storagePath: file.storagePath, name: file.name } : null
}
