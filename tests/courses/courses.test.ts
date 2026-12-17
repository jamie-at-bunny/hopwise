import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activity, attachments, courses, lessons, modules, orders } from '#/db/schema'
import { grantEntitlement } from '#/server/entitlements'
import {
  createCourse,
  deleteCourse,
  getCourseTree,
  listCourses,
  publishCourse,
  unpublishCourse,
  updateCourse,
} from '#/server/courses/courses'
import { toResult } from '#/server/courses/errors'
import {
  createCourse as makeCourse,
  createLesson,
  createModule,
  createSchool,
  createTestDb,
  createUser,
  type TestDb,
} from '../helpers/db'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

async function failure<T extends object>(fn: () => Promise<T>) {
  const r = await toResult(fn)
  if (r.ok) throw new Error('expected a failure')
  return r
}

describe('createCourse', () => {
  it('slugs titles uniquely and takes defaults from the school', async () => {
    const school = await createSchool(t.db, { currency: 'eur', allAccessAutoInclude: false })
    const first = await createCourse(t.db, school, { title: 'Build a tiny platformer' })
    const second = await createCourse(t.db, school, { title: 'Build a  tiny platformer!' })
    expect(first.slug).toBe('build-a-tiny-platformer')
    expect(second.slug).toBe('build-a-tiny-platformer-2')
    expect(first).toMatchObject({ status: 'draft', priceAmount: 0, currency: 'eur', includedInAllAccess: false })
    const third = await createCourse(t.db, { currency: 'gbp', allAccessAutoInclude: true }, { title: 'Other' })
    expect(third.includedInAllAccess).toBe(true)
  })
})

describe('listCourses', () => {
  it('counts lessons and live course entitlements, and labels prices', async () => {
    await createSchool(t.db)
    const course = await makeCourse(t.db, { title: 'Game feel', priceAmount: 3900 })
    const free = await makeCourse(t.db, { title: 'Zero', priceAmount: 0 })
    await createLesson(t.db, course)
    await createLesson(t.db, course)
    const [u1, u2] = [await createUser(t.db), await createUser(t.db)]
    await grantEntitlement(t.db, { userId: u1.id, scope: 'course', courseId: course.id, source: 'grant' })
    await grantEntitlement(t.db, { userId: u1.id, scope: 'course', courseId: course.id, source: 'free' })
    await grantEntitlement(t.db, {
      userId: u2.id,
      scope: 'course',
      courseId: course.id,
      source: 'grant',
      expiresAt: new Date(Date.now() - 1000),
    })
    const list = await listCourses(t.db)
    const row = list.find((c) => c.id === course.id)!
    expect(row).toMatchObject({ lessonCount: 2, studentCount: 1, priceLabel: '£39 · in All access' })
    expect(list.find((c) => c.id === free.id)).toMatchObject({ lessonCount: 0, studentCount: 0, priceLabel: 'Free' })

    // Live All access counts for every included course, once per person.
    const excluded = await makeCourse(t.db, { title: 'Workshop', priceAmount: 9900 })
    await t.db.update(courses).set({ includedInAllAccess: false }).where(eq(courses.id, excluded.id))
    const u3 = await createUser(t.db)
    await grantEntitlement(t.db, { userId: u3.id, scope: 'all_access', source: 'grant' })
    await grantEntitlement(t.db, { userId: u1.id, scope: 'all_access', source: 'grant' })
    const after = await listCourses(t.db)
    expect(after.find((c) => c.id === course.id)?.studentCount).toBe(2)
    expect(after.find((c) => c.id === excluded.id)?.studentCount).toBe(0)
  })
})

describe('updateCourse', () => {
  it('updates details and rejects a slug another course uses', async () => {
    await createSchool(t.db)
    const a = await makeCourse(t.db, { slug: 'alpha', status: 'draft' })
    await makeCourse(t.db, { slug: 'beta' })
    const updated = await updateCourse(
      t.db,
      { paymentsReady: false },
      {
        courseId: a.id,
        title: 'Alpha',
        summary: '  A summary ',
        description: '',
        outcomesTitle: 'What you will build',
        priceAmount: 4900,
        includedInAllAccess: false,
        slug: 'Alpha-Two',
      },
    )
    expect(updated).toMatchObject({
      title: 'Alpha',
      summary: 'A summary',
      description: null,
      slug: 'alpha-two',
      priceAmount: 4900,
      includedInAllAccess: false,
    })
    expect(
      await failure(() => updateCourse(t.db, { paymentsReady: false }, { courseId: a.id, slug: 'beta' })),
    ).toMatchObject({
      field: 'slug',
      error: 'Another course already uses this address.',
    })
    expect(
      await failure(() => updateCourse(t.db, { paymentsReady: false }, { courseId: a.id, slug: 'no spaces' })),
    ).toMatchObject({ field: 'slug' })
    expect(
      await failure(() => updateCourse(t.db, { paymentsReady: false }, { courseId: a.id, priceAmount: 20 })),
    ).toMatchObject({ field: 'priceAmount' })
  })

  it('will not charge for a published course before Stripe is ready', async () => {
    await createSchool(t.db)
    const c = await makeCourse(t.db, { priceAmount: 0, status: 'published' })
    expect(
      await failure(() => updateCourse(t.db, { paymentsReady: false }, { courseId: c.id, priceAmount: 4900 })),
    ).toMatchObject({
      code: 'blocked',
      field: 'priceAmount',
    })
    const ready = { paymentsReady: true }
    expect((await updateCourse(t.db, ready, { courseId: c.id, priceAmount: 4900 })).priceAmount).toBe(4900)
  })
})

describe('publishCourse', () => {
  it('needs a ready video, and Stripe for a paid course', async () => {
    await createSchool(t.db)
    const course = await makeCourse(t.db, {
      status: 'draft',
      priceAmount: 4900,
      publishedAt: null,
      title: 'Platformer',
    })
    await createLesson(t.db, course, { videoStatus: 'processing' })
    expect(await failure(() => publishCourse(t.db, { paymentsReady: false }, course.id))).toMatchObject({
      code: 'blocked',
      error: 'Add at least one lesson with a ready video before publishing.',
    })
    await createLesson(t.db, course, { videoStatus: 'ready', videoId: 'v1' })
    expect((await failure(() => publishCourse(t.db, { paymentsReady: false }, course.id))).error).toMatch(
      /STRIPE_SECRET_KEY/,
    )

    const published = await publishCourse(t.db, { paymentsReady: true }, course.id)
    expect(published.status).toBe('published')
    expect(published.publishedAt).toBeInstanceOf(Date)
    const feed = await t.db.select().from(activity)
    expect(feed.map((a) => [a.type, a.title])).toEqual([['course.published', 'Platformer published']])

    expect((await unpublishCourse(t.db, course.id)).status).toBe('draft')
  })

  it('publishes a free course without Stripe', async () => {
    await createSchool(t.db)
    const course = await makeCourse(t.db, { status: 'draft', priceAmount: 0 })
    await createLesson(t.db, course, { videoStatus: 'ready', videoId: 'v2' })
    expect((await publishCourse(t.db, { paymentsReady: false }, course.id)).status).toBe('published')
  })
})

describe('deleteCourse', () => {
  it('deletes the tree and cleans up videos and files best-effort', async () => {
    await createSchool(t.db)
    const course = await makeCourse(t.db, { thumbnailPath: 'images/thumb.png' })
    const lesson = await createLesson(t.db, course, { videoId: 'vid-1' })
    await t.db.insert(attachments).values({
      id: 'att-1',
      lessonId: lesson.id,
      name: 'a.yaml',
      storagePath: 'lessons/a.yaml',
    })
    const student = await createUser(t.db)
    await grantEntitlement(t.db, { userId: student.id, scope: 'course', courseId: course.id, source: 'free' })
    const deleteVideo = vi.fn().mockRejectedValue(new Error('Bunny is down'))
    const deleteFile = vi.fn().mockResolvedValue(undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await deleteCourse(t.db, course.id, { deleteVideo, deleteFile })
    warn.mockRestore()
    expect(deleteVideo).toHaveBeenCalledWith('vid-1')
    expect(deleteFile.mock.calls.map((c) => c[0]).sort()).toEqual(['images/thumb.png', 'lessons/a.yaml'])
    expect(await t.db.select().from(courses).where(eq(courses.id, course.id))).toEqual([])
    expect(await t.db.select().from(modules).where(eq(modules.courseId, course.id))).toEqual([])
    expect(await t.db.select().from(lessons).where(eq(lessons.courseId, course.id))).toEqual([])
  })

  it('is blocked while someone holds a paid or granted entitlement, or an order exists', async () => {
    await createSchool(t.db)
    const course = await makeCourse(t.db)
    const student = await createUser(t.db)
    await grantEntitlement(t.db, { userId: student.id, scope: 'course', courseId: course.id, source: 'grant' })
    expect((await failure(() => deleteCourse(t.db, course.id))).error).toMatch(/Unpublish it instead/)

    const other = await makeCourse(t.db)
    await t.db.insert(orders).values({
      id: 'ord-1',
      userId: student.id,
      courseId: other.id,
      amount: 4900,
      currency: 'gbp',
      status: 'refunded',
    })
    expect((await failure(() => deleteCourse(t.db, other.id))).code).toBe('blocked')
  })
})

describe('getCourseTree', () => {
  it('returns modules and lessons in position order with attachments', async () => {
    await createSchool(t.db)
    const course = await makeCourse(t.db)
    const m2 = await createModule(t.db, course, { title: 'Two', position: 1 })
    const m1 = await createModule(t.db, course, { title: 'One', position: 0 })
    await createLesson(t.db, course, { moduleId: m1.id, title: 'B', position: 1 })
    const a = await createLesson(t.db, course, { moduleId: m1.id, title: 'A', position: 0 })
    await t.db.insert(attachments).values({ id: 'att-2', lessonId: a.id, name: 'x', storagePath: 'p' })
    const tree = await getCourseTree(t.db, course.id)
    expect(tree.modules.map((m) => m.title)).toEqual(['One', 'Two'])
    expect(tree.modules[0]!.lessons.map((l) => l.title)).toEqual(['A', 'B'])
    expect(tree.modules[0]!.lessons[0]!.attachments.map((x) => x.id)).toEqual(['att-2'])
    expect(tree.modules.find((m) => m.id === m2.id)!.lessons).toEqual([])
  })
})
