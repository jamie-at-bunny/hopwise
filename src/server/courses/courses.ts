import { and, asc, count, desc, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '#/db'
import {
  attachments,
  courses,
  entitlements,
  lessons,
  modules,
  orders,
  progress,
  type Attachment,
  type Course,
  type Lesson,
  type Module,
  type School,
} from '#/db/schema'
import { createId } from '#/lib/id'
import { formatMoney, minimumChargeAmount } from '#/lib/money'
import { logActivity } from '../activity'
import { slugify } from '../school'
import { cleanupBestEffort, type CleanupDeps } from './deps'
import { CoursesError, notFound } from './errors'

const COURSE_SLUG_MAX = 80
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function parseInput<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  const field = issue?.path[0]
  throw new CoursesError(
    'invalid',
    issue?.message ?? 'Check the form and try again.',
    typeof field === 'string' ? field : undefined,
  )
}

/** "£49 · in All access", "£39", "Free". */
export function priceLabel(course: Pick<Course, 'priceAmount' | 'currency' | 'includedInAllAccess'>): string {
  if (course.priceAmount <= 0) return 'Free'
  const price = formatMoney(course.priceAmount, course.currency)
  return course.includedInAllAccess ? `${price} · in All access` : price
}

export async function getCourse(db: Db, courseId: string): Promise<Course> {
  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1)
  if (!course) throw notFound()
  return course
}

export interface CourseListItem {
  id: string
  title: string
  slug: string
  status: Course['status']
  priceLabel: string
  lessonCount: number
  studentCount: number
  updatedAt: Date
}

/**
 * Student counts are distinct people who can open the course right now: the
 * same rule as `canAccessCourse`, so it matches the Students page.
 */
export async function listCourses(db: Db, now = new Date()): Promise<CourseListItem[]> {
  const rows = await db.select().from(courses).orderBy(asc(courses.position), desc(courses.createdAt))
  if (rows.length === 0) return []

  const lessonCounts = await db
    .select({ courseId: lessons.courseId, n: count() })
    .from(lessons)
    .groupBy(lessons.courseId)
  const live = await db
    .selectDistinct({ scope: entitlements.scope, courseId: entitlements.courseId, userId: entitlements.userId })
    .from(entitlements)
    .where(and(eq(entitlements.status, 'active'), or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now))))
  const allAccessUsers = new Set(live.filter((e) => e.scope === 'all_access').map((e) => e.userId))
  const studentsBy = new Map<string, number>()
  for (const c of rows) {
    const people = new Set(c.includedInAllAccess ? allAccessUsers : [])
    for (const e of live) if (e.scope === 'course' && e.courseId === c.id) people.add(e.userId)
    studentsBy.set(c.id, people.size)
  }
  const lessonsBy = new Map(lessonCounts.map((r) => [r.courseId, r.n]))

  return rows.map((c) => ({
    id: c.id,
    title: c.title,
    slug: c.slug,
    status: c.status,
    priceLabel: priceLabel(c),
    lessonCount: lessonsBy.get(c.id) ?? 0,
    studentCount: studentsBy.get(c.id) ?? 0,
    updatedAt: c.updatedAt,
  }))
}

const createCourseSchema = z.object({
  title: z.string().trim().min(1, 'Give the course a title.').max(120, 'Use 120 characters or fewer.'),
})

/** A unique course slug: `title`, `title-2`, `title-3`, ... */
async function uniqueCourseSlug(db: Db, base: string, excludeCourseId?: string): Promise<string> {
  const root =
    slugify(base)
      .slice(0, COURSE_SLUG_MAX - 4)
      .replace(/-+$/, '') || 'course'
  const taken = new Set(
    (
      await db
        .select({ slug: courses.slug })
        .from(courses)
        .where(and(excludeCourseId ? ne(courses.id, excludeCourseId) : undefined))
    ).map((r) => r.slug),
  )
  if (!taken.has(root)) return root
  for (let n = 2; ; n++) {
    const candidate = `${root}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}

export async function createCourse(
  db: Db,
  school: Pick<School, 'currency' | 'allAccessAutoInclude'>,
  input: unknown,
): Promise<Course> {
  const { title } = parseInput(createCourseSchema, input)
  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = await uniqueCourseSlug(db, title)
    try {
      const [row] = await db
        .insert(courses)
        .values({
          id: createId(),
          slug,
          title,
          status: 'draft',
          priceAmount: 0,
          currency: school.currency,
          includedInAllAccess: school.allAccessAutoInclude,
        })
        .returning()
      return row!
    } catch (error) {
      // Lost a race for the slug: pick the next free one.
      if (!String(error).includes('UNIQUE')) throw error
    }
  }
  throw new CoursesError('invalid', 'Could not create the course. Try again.', 'title')
}

export type BuilderLesson = Lesson & { attachments: Attachment[] }
export type BuilderModule = Module & { lessons: BuilderLesson[] }
interface CourseTree {
  course: Course
  modules: BuilderModule[]
}

export async function getCourseTree(db: Db, courseId: string): Promise<CourseTree> {
  const course = await getCourse(db, courseId)
  const moduleRows = await db
    .select()
    .from(modules)
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(modules.position), asc(modules.id))
  const lessonRows = await db
    .select()
    .from(lessons)
    .where(eq(lessons.courseId, courseId))
    .orderBy(asc(lessons.position), asc(lessons.createdAt))
  const attachmentRows = lessonRows.length
    ? await db
        .select()
        .from(attachments)
        .where(
          and(
            inArray(
              attachments.lessonId,
              lessonRows.map((l) => l.id),
            ),
          ),
        )
        .orderBy(asc(attachments.createdAt))
    : []
  const attachmentsBy = new Map<string, Attachment[]>()
  for (const a of attachmentRows) {
    attachmentsBy.set(a.lessonId, [...(attachmentsBy.get(a.lessonId) ?? []), a])
  }
  const lessonsBy = new Map<string, BuilderLesson[]>()
  for (const l of lessonRows) {
    lessonsBy.set(l.moduleId, [
      ...(lessonsBy.get(l.moduleId) ?? []),
      { ...l, attachments: attachmentsBy.get(l.id) ?? [] },
    ])
  }
  return {
    course,
    modules: moduleRows.map((m) => ({ ...m, lessons: lessonsBy.get(m.id) ?? [] })),
  }
}

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()

const updateCourseSchema = z.object({
  courseId: z.string().min(1),
  title: z.string().trim().min(1, 'Give the course a title.').max(120, 'Use 120 characters or fewer.').optional(),
  slug: z.string().trim().toLowerCase().optional(),
  summary: optionalText(300, 'The summary'),
  description: optionalText(20_000, 'The description'),
  outcomesTitle: optionalText(120, 'The heading'),
  outcomesBody: optionalText(5_000, 'This section'),
  priceAmount: z
    .number()
    .int('Enter a whole amount.')
    .min(0, 'The price cannot be negative.')
    .max(10_000_000, 'That price is too high.')
    .optional(),
  includedInAllAccess: z.boolean().optional(),
  removeThumbnail: z.boolean().optional(),
})
export type UpdateCourseInput = z.input<typeof updateCourseSchema>

function minimumPrice(currency: string): number {
  return minimumChargeAmount(currency)
}

/** The school plus whether Stripe is configured (STRIPE_SECRET_KEY), for the paid-course rules. */
interface Selling {
  paymentsReady: boolean
}

export async function updateCourse(
  db: Db,
  selling: Selling,
  input: unknown,
  cleanup: CleanupDeps = {},
): Promise<Course> {
  const data = parseInput(updateCourseSchema, input)
  const course = await getCourse(db, data.courseId)
  const patch: Partial<typeof courses.$inferInsert> = {}

  if (data.title !== undefined) patch.title = data.title
  if (data.slug !== undefined && data.slug !== course.slug) {
    const slug = data.slug
    if (!slug) throw new CoursesError('invalid', 'Give the course a web address.', 'slug')
    if (slug.length > COURSE_SLUG_MAX) {
      throw new CoursesError('invalid', `Use ${COURSE_SLUG_MAX} characters or fewer.`, 'slug')
    }
    if (!SLUG_RE.test(slug)) {
      throw new CoursesError('invalid', 'Use lowercase letters, numbers and single hyphens only.', 'slug')
    }
    const [clash] = await db
      .select({ id: courses.id })
      .from(courses)
      .where(and(eq(courses.slug, slug), ne(courses.id, course.id)))
      .limit(1)
    if (clash) throw new CoursesError('invalid', 'Another course already uses this address.', 'slug')
    patch.slug = slug
  }
  for (const key of ['summary', 'description', 'outcomesTitle', 'outcomesBody'] as const) {
    if (data[key] !== undefined) patch[key] = data[key]
  }
  if (data.priceAmount !== undefined) {
    const min = minimumPrice(course.currency)
    if (data.priceAmount > 0 && data.priceAmount < min) {
      throw new CoursesError(
        'invalid',
        `Set a price of at least ${formatMoney(min, course.currency)}, or 0 for a free course.`,
        'priceAmount',
      )
    }
    if (course.status === 'published' && data.priceAmount > 0 && !selling.paymentsReady) {
      throw new CoursesError(
        'blocked',
        'Set STRIPE_SECRET_KEY on the server before charging for a published course.',
        'priceAmount',
      )
    }
    patch.priceAmount = data.priceAmount
  }
  if (data.includedInAllAccess !== undefined) patch.includedInAllAccess = data.includedInAllAccess
  if (data.removeThumbnail) patch.thumbnailPath = null

  if (Object.keys(patch).length === 0) return course
  try {
    const [row] = await db.update(courses).set(patch).where(eq(courses.id, course.id)).returning()
    if (data.removeThumbnail && course.thumbnailPath) {
      await cleanupBestEffort(cleanup, { paths: [course.thumbnailPath] })
    }
    return row!
  } catch (error) {
    if (String(error).includes('UNIQUE')) {
      throw new CoursesError('invalid', 'Another course already uses this address.', 'slug')
    }
    throw error
  }
}

async function publishBlocker(db: Db, selling: Selling, course: Course): Promise<string | null> {
  const [ready] = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(and(eq(lessons.courseId, course.id), eq(lessons.videoStatus, 'ready')))
    .limit(1)
  if (!ready) return 'Add at least one lesson with a ready video before publishing.'
  if (course.priceAmount > 0 && !selling.paymentsReady) {
    return 'Set STRIPE_SECRET_KEY on the server before publishing a paid course, or make the course free.'
  }
  return null
}

export async function publishCourse(db: Db, selling: Selling, courseId: string): Promise<Course> {
  const course = await getCourse(db, courseId)
  if (course.status === 'published') return course
  const blocker = await publishBlocker(db, selling, course)
  if (blocker) throw new CoursesError('blocked', blocker)
  const [row] = await db
    .update(courses)
    .set({ status: 'published', publishedAt: course.publishedAt ?? new Date() })
    .where(eq(courses.id, course.id))
    .returning()
  await logActivity(db, {
    type: 'course.published',
    title: `${course.title} published`,
    detail: priceLabel(course),
  })
  return row!
}

export async function unpublishCourse(db: Db, courseId: string): Promise<Course> {
  const course = await getCourse(db, courseId)
  if (course.status === 'draft') return course
  const [row] = await db.update(courses).set({ status: 'draft' }).where(eq(courses.id, course.id)).returning()
  return row!
}

/**
 * Deletes a course nobody has paid for or been granted. Free enrolments,
 * progress, modules, lessons and attachments go with it; Stream videos and
 * Storage files are removed best-effort afterwards.
 */
export async function deleteCourse(db: Db, courseId: string, cleanup: CleanupDeps = {}): Promise<{ id: string }> {
  const course = await getCourse(db, courseId)
  const [held] = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(
      and(eq(entitlements.courseId, course.id), eq(entitlements.status, 'active'), ne(entitlements.source, 'free')),
    )
    .limit(1)
  const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.courseId, course.id)).limit(1)
  if (held || order) {
    throw new CoursesError(
      'blocked',
      'Students have bought or been given this course, so it cannot be deleted. Unpublish it instead.',
    )
  }

  const lessonRows = await db
    .select({ id: lessons.id, videoId: lessons.videoId })
    .from(lessons)
    .where(eq(lessons.courseId, course.id))
  const lessonIds = lessonRows.map((l) => l.id)
  const files = lessonIds.length
    ? await db
        .select({ path: attachments.storagePath })
        .from(attachments)
        .where(inArray(attachments.lessonId, lessonIds))
    : []

  // Children first, so this works whether or not FK cascades are enforced.
  const courseLessons = db.select({ id: lessons.id }).from(lessons).where(eq(lessons.courseId, course.id))
  await db.batch([
    db.delete(attachments).where(inArray(attachments.lessonId, courseLessons)),
    db.delete(progress).where(eq(progress.courseId, course.id)),
    db.delete(entitlements).where(eq(entitlements.courseId, course.id)),
    db.delete(lessons).where(eq(lessons.courseId, course.id)),
    db.delete(modules).where(eq(modules.courseId, course.id)),
    db.delete(courses).where(eq(courses.id, course.id)),
  ])

  await cleanupBestEffort(cleanup, {
    videoIds: lessonRows.map((l) => l.videoId),
    paths: [...files.map((f) => f.path), course.thumbnailPath],
  })
  return { id: course.id }
}
