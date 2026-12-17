import { and, eq, inArray } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { attachments, courses, lessons, progress, type Course, type Lesson, type School, type User } from '#/db/schema'
import { grantEntitlement, setSubscriptionEntitlement } from '#/server/entitlements'
import type { MediaSigner, Viewer } from '#/server/storefront/catalog'
import { authoriseAttachment, loadLesson, recordProgress, setLessonCompleted } from '#/server/storefront/lesson'
import { loadCoursePage, loadLibrary, loadStorefrontHome } from '#/server/storefront/pages'
import {
  createCourse,
  createLesson,
  createModule,
  createPlan,
  createSubscription,
  createSchool,
  createTestDb,
  createUser,
  type TestDb,
} from '../helpers/db'

const media: MediaSigner = {
  embedUrl: (videoId, startAt) => `https://player.test/embed/${videoId}?t=${startAt}&token=signed`,
  imageUrl: (path) => `https://cdn.test/${path}?token=signed`,
  videoThumbnailUrl: (videoId) => `https://vz.test/${videoId}/thumbnail.jpg?token=signed`,
}

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

const asVisitor = (school: School): Viewer => ({ school, user: null, isAdmin: false })
const asUser = (school: School, user: User, isAdmin = false) => ({ school, user, isAdmin })

/** A published £49 course with a free first lesson, a paid second lesson and an attachment. */
async function setup(overrides: { slug?: string } = {}) {
  const admin = await createUser(t.db, { role: 'admin' })
  const school = await createSchool(t.db)
  const course = await createCourse(t.db, { slug: overrides.slug ?? 'platformer' })
  const mod = await createModule(t.db, course, { title: 'Getting moving' })
  const free = await createLesson(t.db, course, {
    moduleId: mod.id,
    title: 'A square that moves',
    position: 0,
    isFreePreview: true,
    videoId: 'vid-free',
    videoStatus: 'ready',
    durationSeconds: 582,
  })
  const paid = await createLesson(t.db, course, {
    moduleId: mod.id,
    title: 'Jumping that feels right',
    position: 1,
    videoId: 'vid-paid',
    videoStatus: 'ready',
    durationSeconds: 724,
  })
  const file = await attach(paid, 'level-one.json')
  return { admin, school, course, free, paid, file }
}

async function attach(lesson: Lesson, name: string) {
  const [file] = await t.db
    .insert(attachments)
    .values({
      id: `att_${lesson.id}_${name}`,
      lessonId: lesson.id,
      name,
      storagePath: `lessons/${lesson.id}/${name}`,
      sizeBytes: 4096,
    })
    .returning()

  return file!
}

async function buy(user: User, course: Course) {
  await grantEntitlement(t.db, {
    userId: user.id,
    scope: 'course',
    courseId: course.id,
    source: 'purchase',
    sourceId: `order_${user.id}_${course.id}`,
  })
}

describe('draft visibility', () => {
  it('hides drafts from the public and shows them to an admin', async () => {
    const s = await setup()
    const draft = await createCourse(t.db, { slug: 'draft-course', status: 'draft' })
    const lesson = await createLesson(t.db, draft, { isFreePreview: true })
    const student = await createUser(t.db)
    await buy(student, draft)

    expect(await loadCoursePage(t.db, asVisitor(s.school), 'draft-course', media)).toBeNull()
    expect(await loadCoursePage(t.db, asUser(s.school, student), 'draft-course', media)).toBeNull()
    expect(
      await loadLesson(t.db, asUser(s.school, student), { courseSlug: 'draft-course', lessonId: lesson.id }, media),
    ).toBeNull()
    const adminView = await loadCoursePage(t.db, asUser(s.school, s.admin, true), 'draft-course', media)
    expect(adminView?.course.status).toBe('draft')
    expect(adminView?.access).toBe('admin')

    const home = await loadStorefrontHome(t.db, asVisitor(s.school), media)
    expect(home.courses.map((c) => c.slug)).toEqual(['platformer'])
    const lib = await loadLibrary(t.db, asUser(s.school, student), media)
    expect(lib.courses.map((c) => c.slug)).toEqual([])
  })
})

describe('course thumbnails', () => {
  it("falls back to the first ready video's poster frame until an image is uploaded", async () => {
    const s = await setup()
    await t.db.update(lessons).set({ videoStatus: 'processing' }).where(eq(lessons.id, s.free.id))

    const home = await loadStorefrontHome(t.db, asVisitor(s.school), media)
    expect(home.courses[0]?.thumbnailUrl).toBe('https://vz.test/vid-paid/thumbnail.jpg?token=signed')

    await t.db.update(courses).set({ thumbnailPath: 'images/course/cover.png' }).where(eq(courses.id, s.course.id))
    const page = await loadCoursePage(t.db, asVisitor(s.school), 'platformer', media)
    expect(page?.course.thumbnailUrl).toBe('https://cdn.test/images/course/cover.png?token=signed')
  })

  it('skips a ready video the signer has no thumbnail for', async () => {
    const s = await setup()
    const skipFree: MediaSigner = {
      ...media,
      videoThumbnailUrl: (videoId) => (videoId === 'vid-free' ? null : media.videoThumbnailUrl(videoId)),
    }

    const home = await loadStorefrontHome(t.db, asVisitor(s.school), skipFree)
    expect(home.courses[0]?.thumbnailUrl).toBe('https://vz.test/vid-paid/thumbnail.jpg?token=signed')
  })

  it('leaves the placeholder when no video is ready', async () => {
    const s = await setup()
    await t.db.update(lessons).set({ videoStatus: 'processing' })

    const home = await loadStorefrontHome(t.db, asVisitor(s.school), media)
    expect(home.courses[0]?.thumbnailUrl).toBeNull()
  })
})

describe('course page', () => {
  it('describes the course, totals and access for a signed-out visitor', async () => {
    const s = await setup()
    await createPlan(t.db, { interval: 'year', amount: 12000 })
    await createPlan(t.db, { interval: 'month', amount: 1200 })
    const page = await loadCoursePage(t.db, asVisitor(s.school), 'platformer', media)
    expect(page).toMatchObject({
      access: 'preview-only',
      lessonCount: 2,
      durationSeconds: 582 + 724,
      hasAttachments: true,
      stripeReady: false,
      resumeLessonId: null,
      firstLessonId: s.free.id,
      course: { priceLabel: '£49', isFree: false },
    })
    expect(page?.plans.map((p) => [p.interval, p.priceLabel])).toEqual([
      ['month', '£12'],
      ['year', '£120'],
    ])
    expect(page?.preview).toMatchObject({
      lessonId: s.free.id,
      player: { kind: 'embed', url: expect.stringContaining('vid-free') },
    })
    expect(page?.modules[0]?.lessons.map((l) => l.locked)).toEqual([false, true])
  })

  it('unlocks everything once entitled and offers the resume lesson', async () => {
    const s = await setup()
    const student = await createUser(t.db)
    await buy(student, s.course)
    await setLessonCompleted(t.db, asUser(s.school, student), { lessonId: s.free.id, completed: true })
    const page = await loadCoursePage(t.db, asUser(s.school, student), 'platformer', media)
    expect(page?.access).toBe('entitled')
    expect(page?.modules[0]?.lessons.map((l) => [l.locked, l.completed])).toEqual([
      [false, true],
      [false, false],
    ])
    expect(page?.resumeLessonId).toBe(s.paid.id)
  })
})

describe('lesson', () => {
  it('sends lesson notes only to viewers who may watch', async () => {
    const s = await setup()
    const notes = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'secret-notes-marker' }] }],
    })
    await t.db
      .update(lessons)
      .set({ content: notes })
      .where(inArray(lessons.id, [s.free.id, s.paid.id]))

    const input = (lessonId: string) => ({ courseSlug: 'platformer', lessonId })
    const preview = await loadLesson(t.db, asVisitor(s.school), input(s.free.id), media)
    if (!preview?.allowed) throw new Error('expected allowed')
    expect(preview.content).toBe(notes)

    const locked = await loadLesson(t.db, asVisitor(s.school), input(s.paid.id), media)
    expect(locked?.allowed).toBe(false)
    // Not in the lesson itself, and not in the curriculum of other lessons either.
    expect(JSON.stringify(locked)).not.toContain('secret-notes-marker')
  })

  it('plays a free preview for a signed-out visitor', async () => {
    const s = await setup()
    const data = await loadLesson(t.db, asVisitor(s.school), { courseSlug: 'platformer', lessonId: s.free.id }, media)
    expect(data?.allowed).toBe(true)
    if (!data?.allowed) throw new Error('expected allowed')
    expect(data.reason).toBe('preview')
    expect(data.player).toMatchObject({ kind: 'embed' })
    expect(data.next).toEqual({ id: s.paid.id, title: 'Jumping that feels right', locked: true })
  })

  it("keeps a free preview's downloads for students with the course", async () => {
    const s = await setup()
    const sheet = await attach(s.free, 'cheat-sheet.pdf')
    const stranger = await createUser(t.db)
    const student = await createUser(t.db)
    await buy(student, s.course)
    const input = { courseSlug: 'platformer', lessonId: s.free.id }

    for (const viewer of [asVisitor(s.school), asUser(s.school, stranger)]) {
      const data = await loadLesson(t.db, viewer, input, media)
      if (!data?.allowed) throw new Error('expected allowed')
      expect(data.attachments).toEqual([])
      expect(data.lockedDownloads).toBe(1)
      expect(JSON.stringify(data)).not.toContain('cheat-sheet')
      expect(await authoriseAttachment(t.db, viewer, sheet.id)).toBeNull()
    }

    const data = await loadLesson(t.db, asUser(s.school, student), input, media)
    if (!data?.allowed) throw new Error('expected allowed')
    expect(data.attachments).toEqual([{ id: sheet.id, name: 'cheat-sheet.pdf', sizeBytes: 4096 }])
    expect(data.lockedDownloads).toBe(0)
    expect(await authoriseAttachment(t.db, asUser(s.school, student), sheet.id)).not.toBeNull()
  })

  it('treats a free preview watched by an entitled student as entitled', async () => {
    const s = await setup()
    const student = await createUser(t.db)
    await buy(student, s.course)
    const data = await loadLesson(
      t.db,
      asUser(s.school, student),
      { courseSlug: 'platformer', lessonId: s.free.id },
      media,
    )
    expect(data?.reason).toBe('entitled')
    expect(data?.next?.locked).toBe(false)
  })

  it('never sends an embed URL or attachments for a locked lesson', async () => {
    const s = await setup()
    const stranger = await createUser(t.db)
    for (const viewer of [asVisitor(s.school), asUser(s.school, stranger)]) {
      const data = await loadLesson(t.db, viewer, { courseSlug: 'platformer', lessonId: s.paid.id }, media)
      expect(data?.allowed).toBe(false)
      expect(data?.reason).toBe(viewer.user ? 'not_entitled' : 'signed_out')
      const json = JSON.stringify(data)
      expect(json).not.toContain('vid-paid')
      expect(json).not.toContain('player.test')
      expect(json).not.toContain('level-one')
      expect(data).not.toHaveProperty('player')
      expect(data).not.toHaveProperty('attachments')
    }
  })

  it('returns the player, attachments and resume point when entitled', async () => {
    const s = await setup()
    const student = await createUser(t.db)
    await buy(student, s.course)
    await recordProgress(t.db, asUser(s.school, student), {
      lessonId: s.paid.id,
      positionSeconds: 300,
      durationSeconds: 724,
    })
    const data = await loadLesson(
      t.db,
      asUser(s.school, student),
      { courseSlug: 'platformer', lessonId: s.paid.id },
      media,
    )
    if (!data?.allowed) throw new Error('expected allowed')
    expect(data.player).toEqual({
      kind: 'embed',
      url: 'https://player.test/embed/vid-paid?t=300&token=signed',
      startAt: 300,
    })
    expect(data.attachments).toEqual([{ id: s.file.id, name: 'level-one.json', sizeBytes: 4096 }])
    expect(data.previous?.id).toBe(s.free.id)
    expect(data.lesson.number).toBe(2)
  })
})

describe('progress', () => {
  async function row(user: User, lesson: Lesson) {
    const [r] = await t.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, user.id), eq(progress.lessonId, lesson.id)))
    return r
  }

  it('upserts the position and auto-completes at 90%', async () => {
    const s = await setup()
    const student = await createUser(t.db)
    await buy(student, s.course)
    const viewer = asUser(s.school, student)
    const save = (positionSeconds: number) =>
      recordProgress(t.db, viewer, { lessonId: s.paid.id, positionSeconds, durationSeconds: 1000 })

    expect(await save(100)).toEqual({ completed: false })
    expect((await row(student, s.paid))?.positionSeconds).toBe(100)
    expect(await save(899)).toEqual({ completed: false })
    expect(await save(900)).toEqual({ completed: true })
    const completedAt = (await row(student, s.paid))?.completedAt
    expect(completedAt).toBeInstanceOf(Date)
    // Rewatching from the start keeps it complete.
    expect(await save(20)).toEqual({ completed: true })
    expect((await row(student, s.paid))?.completedAt?.getTime()).toBe(completedAt?.getTime())

    expect(await setLessonCompleted(t.db, viewer, { lessonId: s.paid.id, completed: false })).toEqual({
      completed: false,
    })
    expect((await row(student, s.paid))?.completedAt).toBeNull()
    expect((await row(student, s.paid))?.positionSeconds).toBe(20)
  })

  it('refuses progress on a lesson the user cannot watch', async () => {
    const s = await setup()
    const stranger = await createUser(t.db)
    const viewer = asUser(s.school, stranger)
    expect(
      await recordProgress(t.db, viewer, { lessonId: s.paid.id, positionSeconds: 5, durationSeconds: 10 }),
    ).toBeNull()
    expect(await setLessonCompleted(t.db, viewer, { lessonId: s.paid.id, completed: true })).toBeNull()
    // The free preview is fine.
    expect(await setLessonCompleted(t.db, viewer, { lessonId: s.free.id, completed: true })).toEqual({
      completed: true,
    })
  })
})

describe('library', () => {
  it('labels access, counts progress and picks continue watching', async () => {
    const s = await setup()
    const freeCourse = await createCourse(t.db, {
      slug: 'zero',
      priceAmount: 0,
      position: 2,
    })
    const zeroLesson = await createLesson(t.db, freeCourse, { durationSeconds: 300 })
    const other = await createCourse(t.db, { slug: 'game-feel', position: 1 })
    const otherLesson = await createLesson(t.db, other, { durationSeconds: 600 })
    const notIncluded = await createCourse(t.db, {
      slug: 'extra',
      includedInAllAccess: false,
    })

    const student = await createUser(t.db)
    await buy(student, s.course)
    const plan = await createPlan(t.db)
    const sub = await createSubscription(t.db, plan, student, { cancelAtPeriodEnd: true })
    await setSubscriptionEntitlement(t.db, sub)
    const viewer = asUser(s.school, student)
    await setLessonCompleted(t.db, viewer, { lessonId: s.free.id, completed: true })
    await recordProgress(t.db, viewer, {
      lessonId: s.paid.id,
      positionSeconds: 124,
      durationSeconds: 724,
    })
    await setLessonCompleted(t.db, viewer, { lessonId: zeroLesson.id, completed: true })

    const lib = await loadLibrary(t.db, viewer, media)
    const byId = new Map(lib.courses.map((c) => [c.id, c]))
    expect(byId.has(notIncluded.id)).toBe(false)
    expect(byId.get(s.course.id)).toMatchObject({
      accessLabel: 'Bought',
      completedCount: 1,
      lessonCount: 2,
      percent: 50,
      state: 'in_progress',
      resume: { lessonId: s.paid.id, number: 2, secondsLeft: 600 },
    })
    expect(byId.get(other.id)).toMatchObject({
      accessLabel: 'All access',
      state: 'not_started',
      resume: { lessonId: otherLesson.id },
    })
    expect(byId.get(freeCourse.id)).toMatchObject({ accessLabel: 'Free', state: 'completed' })
    expect(lib.courses.map((c) => c.state)).toEqual(['in_progress', 'not_started', 'completed'])
    expect(lib.continueWatching?.id).toBe(s.course.id)
    expect(lib.subscription).toMatchObject({
      priceLabel: '£12 a month',
      cancelAtPeriodEnd: true,
      pastDue: false,
    })

    const home = await loadStorefrontHome(t.db, viewer, media)
    expect(home.subscribed).toBe(true)
    expect(home.courses.find((c) => c.id === notIncluded.id)?.hasAccess).toBe(false)
    expect(home.courses.find((c) => c.id === other.id)?.hasAccess).toBe(true)
  })
})

describe('attachments', () => {
  it('authorises downloads only for viewers who can watch the lesson', async () => {
    const s = await setup()
    const student = await createUser(t.db)
    const stranger = await createUser(t.db)
    await buy(student, s.course)

    expect(await authoriseAttachment(t.db, asVisitor(s.school), s.file.id)).toBeNull()
    expect(await authoriseAttachment(t.db, asUser(s.school, stranger), s.file.id)).toBeNull()
    expect(await authoriseAttachment(t.db, asUser(s.school, student), s.file.id)).toEqual({
      storagePath: s.file.storagePath,
      name: 'level-one.json',
    })
    expect(await authoriseAttachment(t.db, asUser(s.school, s.admin, true), s.file.id)).not.toBeNull()
    expect(await authoriseAttachment(t.db, asUser(s.school, student), 'missing')).toBeNull()
  })
})
