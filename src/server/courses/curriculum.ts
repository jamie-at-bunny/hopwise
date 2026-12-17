import { eq, inArray, max } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '#/db'
import { attachments, lessons, modules, progress, type Lesson, type Module } from '#/db/schema'
import { createId } from '#/lib/id'
import { LESSON_CONTENT_MAX_CHARS, sanitizeLessonContent } from '#/lib/lesson-content'
import { getCourse, parseInput } from './courses'
import { cleanupBestEffort, type CleanupDeps } from './deps'
import { CoursesError, notFound } from './errors'

const title = (what: string) =>
  z.string().trim().min(1, `Give the ${what} a title.`).max(160, 'Use 160 characters or fewer.')

async function getModule(db: Db, moduleId: string): Promise<Module> {
  const [row] = await db.select().from(modules).where(eq(modules.id, moduleId)).limit(1)
  if (!row) throw notFound('Module')
  return row
}

export async function getLesson(db: Db, lessonId: string): Promise<Lesson> {
  const [row] = await db.select().from(lessons).where(eq(lessons.id, lessonId)).limit(1)
  if (!row) throw notFound('Lesson')
  return row
}

const addModuleSchema = z.object({
  courseId: z.string().min(1),
  title: title('module').optional(),
})

export async function addModule(db: Db, input: unknown): Promise<Module> {
  const data = parseInput(addModuleSchema, input)
  const course = await getCourse(db, data.courseId)
  const [last] = await db
    .select({ pos: max(modules.position) })
    .from(modules)
    .where(eq(modules.courseId, course.id))
  const [row] = await db
    .insert(modules)
    .values({
      id: createId(),
      courseId: course.id,
      title: data.title ?? 'New module',
      position: (last?.pos ?? -1) + 1,
    })
    .returning()
  return row!
}

const renameModuleSchema = z.object({ moduleId: z.string().min(1), title: title('module') })

export async function renameModule(db: Db, input: unknown): Promise<Module> {
  const data = parseInput(renameModuleSchema, input)
  const mod = await getModule(db, data.moduleId)
  const [row] = await db.update(modules).set({ title: data.title }).where(eq(modules.id, mod.id)).returning()
  return row!
}

export async function deleteModule(db: Db, moduleId: string, cleanup: CleanupDeps = {}): Promise<{ id: string }> {
  const mod = await getModule(db, moduleId)
  const lessonRows = await db
    .select({ id: lessons.id, videoId: lessons.videoId })
    .from(lessons)
    .where(eq(lessons.moduleId, mod.id))
  const ids = lessonRows.map((l) => l.id)
  const files = ids.length
    ? await db.select({ path: attachments.storagePath }).from(attachments).where(inArray(attachments.lessonId, ids))
    : []
  const moduleLessons = db.select({ id: lessons.id }).from(lessons).where(eq(lessons.moduleId, mod.id))
  await db.batch([
    db.delete(attachments).where(inArray(attachments.lessonId, moduleLessons)),
    db.delete(progress).where(inArray(progress.lessonId, moduleLessons)),
    db.delete(lessons).where(eq(lessons.moduleId, mod.id)),
    db.delete(modules).where(eq(modules.id, mod.id)),
  ])
  await cleanupBestEffort(cleanup, {
    videoIds: lessonRows.map((l) => l.videoId),
    paths: files.map((f) => f.path),
  })
  return { id: mod.id }
}

const addLessonSchema = z.object({
  moduleId: z.string().min(1),
  title: title('lesson').optional(),
})

export async function addLesson(db: Db, input: unknown): Promise<Lesson> {
  const data = parseInput(addLessonSchema, input)
  const mod = await getModule(db, data.moduleId)
  const [last] = await db
    .select({ pos: max(lessons.position) })
    .from(lessons)
    .where(eq(lessons.moduleId, mod.id))
  const [row] = await db
    .insert(lessons)
    .values({
      id: createId(),
      courseId: mod.courseId,
      moduleId: mod.id,
      title: data.title ?? 'New lesson',
      position: (last?.pos ?? -1) + 1,
    })
    .returning()
  return row!
}

const updateLessonSchema = z.object({
  lessonId: z.string().min(1),
  title: title('lesson').optional(),
  description: z
    .string()
    .trim()
    .max(10_000, 'Use 10,000 characters or fewer.')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  /** Lesson notes: a Tiptap document as a JSON string, or null to clear them. */
  content: z
    .string()
    .max(LESSON_CONTENT_MAX_CHARS, 'These notes are too long. Shorten them, or move some into an attachment.')
    .nullable()
    .optional(),
  isFreePreview: z.boolean().optional(),
})
export type UpdateLessonInput = z.input<typeof updateLessonSchema>

/**
 * What goes in `lessons.content`: the allow-listed document, re-serialised,
 * or null when there is nothing to show.
 */
function storedLessonContent(json: string | null): string | null {
  if (json === null || json.trim() === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new CoursesError('invalid', 'We could not read these notes. Reload the page and try again.', 'content')
  }
  const doc = sanitizeLessonContent(parsed)
  if (!doc) return null
  const stored = JSON.stringify(doc)
  if (stored.length > LESSON_CONTENT_MAX_CHARS) {
    throw new CoursesError(
      'invalid',
      'These notes are too long. Shorten them, or move some into an attachment.',
      'content',
    )
  }
  return stored
}

export async function updateLesson(db: Db, input: unknown): Promise<Lesson> {
  const data = parseInput(updateLessonSchema, input)
  const lesson = await getLesson(db, data.lessonId)
  const patch: Partial<typeof lessons.$inferInsert> = {}
  if (data.title !== undefined) patch.title = data.title
  if (data.description !== undefined) patch.description = data.description
  if (data.content !== undefined) patch.content = storedLessonContent(data.content)
  if (data.isFreePreview !== undefined) patch.isFreePreview = data.isFreePreview
  if (Object.keys(patch).length === 0) return lesson
  const [row] = await db.update(lessons).set(patch).where(eq(lessons.id, lesson.id)).returning()
  return row!
}

export async function deleteLesson(db: Db, lessonId: string, cleanup: CleanupDeps = {}): Promise<{ id: string }> {
  const lesson = await getLesson(db, lessonId)
  const files = await db
    .select({ path: attachments.storagePath })
    .from(attachments)
    .where(eq(attachments.lessonId, lesson.id))
  await db.batch([
    db.delete(attachments).where(eq(attachments.lessonId, lesson.id)),
    db.delete(progress).where(eq(progress.lessonId, lesson.id)),
    db.delete(lessons).where(eq(lessons.id, lesson.id)),
  ])
  await cleanupBestEffort(cleanup, { videoIds: [lesson.videoId], paths: files.map((f) => f.path) })
  return { id: lesson.id }
}

const reorderSchema = z.object({
  courseId: z.string().min(1),
  modules: z.array(z.object({ id: z.string().min(1), lessonIds: z.array(z.string().min(1)).max(1000) })).max(500),
})
export type ReorderInput = z.input<typeof reorderSchema>

/**
 * The layout must list exactly the course's modules and lessons. Lessons
 * carry their module, so they can move across modules.
 */
export async function reorderCurriculum(db: Db, input: unknown): Promise<{ courseId: string }> {
  const data = parseInput(reorderSchema, input)
  const course = await getCourse(db, data.courseId)
  const currentModules = await db.select({ id: modules.id }).from(modules).where(eq(modules.courseId, course.id))
  const currentLessons = await db.select({ id: lessons.id }).from(lessons).where(eq(lessons.courseId, course.id))

  const sameSet = (a: string[], b: string[]) =>
    a.length === b.length && new Set(a).size === a.length && a.every((id) => b.includes(id))
  const givenModules = data.modules.map((m) => m.id)
  const givenLessons = data.modules.flatMap((m) => m.lessonIds)
  if (
    !sameSet(
      givenModules,
      currentModules.map((m) => m.id),
    ) ||
    !sameSet(
      givenLessons,
      currentLessons.map((l) => l.id),
    )
  ) {
    throw new CoursesError('invalid', 'The curriculum changed in another tab. Reload and try again.')
  }

  const statements = data.modules.flatMap((m, moduleIndex) => [
    db.update(modules).set({ position: moduleIndex }).where(eq(modules.id, m.id)),
    ...m.lessonIds.map((lessonId, lessonIndex) =>
      db.update(lessons).set({ moduleId: m.id, position: lessonIndex }).where(eq(lessons.id, lessonId)),
    ),
  ])
  const [first, ...rest] = statements
  if (first) await db.batch([first, ...rest])
  return { courseId: course.id }
}
