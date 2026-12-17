import { asc, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachments, lessons, modules } from '#/db/schema'
import {
  addLesson,
  addModule,
  deleteLesson,
  deleteModule,
  renameModule,
  reorderCurriculum,
  updateLesson,
} from '#/server/courses/curriculum'
import { toResult } from '#/server/courses/errors'
import { createCourse, createLesson, createModule, createTestDb, type TestDb } from '../helpers/db'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

describe('modules and lessons', () => {
  it('adds at the end, renames, updates and deletes', async () => {
    const course = await createCourse(t.db)
    const m1 = await addModule(t.db, { courseId: course.id })
    const m2 = await addModule(t.db, { courseId: course.id, title: 'Building the world' })
    expect([m1.title, m1.position, m2.position]).toEqual(['New module', 0, 1])
    expect((await renameModule(t.db, { moduleId: m1.id, title: ' Getting moving ' })).title).toBe('Getting moving')

    const l1 = await addLesson(t.db, { moduleId: m1.id })
    const l2 = await addLesson(t.db, { moduleId: m1.id, title: 'Second' })
    expect([l1.title, l1.position, l2.position, l1.courseId]).toEqual(['New lesson', 0, 1, course.id])

    const updated = await updateLesson(t.db, {
      lessonId: l1.id,
      title: 'A square that moves',
      description: 'Intro',
      isFreePreview: true,
    })
    expect(updated).toMatchObject({ title: 'A square that moves', description: 'Intro', isFreePreview: true })
    const bad = await toResult(() => updateLesson(t.db, { lessonId: l1.id, title: '' }))
    expect(bad).toMatchObject({ ok: false, field: 'title' })

    // Lesson notes are stored sanitised; empty notes and null clear them.
    const notes = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hi', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }],
        },
        { type: 'image', attrs: { src: 'https://example.com/x.png' } },
      ],
    }
    const withNotes = await updateLesson(t.db, { lessonId: l1.id, content: JSON.stringify(notes) })
    expect(JSON.parse(withNotes.content!)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }],
    })
    expect(withNotes.description).toBe('Intro')
    const badNotes = await toResult(() => updateLesson(t.db, { lessonId: l1.id, content: '{nope' }))
    expect(badNotes).toMatchObject({ ok: false, field: 'content' })
    const emptied = await updateLesson(t.db, {
      lessonId: l1.id,
      content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }),
    })
    expect(emptied.content).toBeNull()

    const deleteVideo = vi.fn().mockResolvedValue(undefined)
    const deleteFile = vi.fn().mockResolvedValue(undefined)
    await t.db.update(lessons).set({ videoId: 'v-l2' }).where(eq(lessons.id, l2.id))
    await t.db.insert(attachments).values({ id: 'a-l2', lessonId: l2.id, name: 'f', storagePath: 'p/l2' })
    await deleteLesson(t.db, l2.id, { deleteVideo, deleteFile })
    expect(deleteVideo).toHaveBeenCalledWith('v-l2')
    expect(deleteFile).toHaveBeenCalledWith('p/l2')
    expect(await t.db.select().from(attachments).where(eq(attachments.lessonId, l2.id))).toEqual([])

    await deleteModule(t.db, m1.id, { deleteVideo, deleteFile })
    expect(await t.db.select().from(lessons).where(eq(lessons.moduleId, m1.id))).toEqual([])
    expect((await t.db.select().from(modules).where(eq(modules.courseId, course.id))).map((m) => m.id)).toEqual([m2.id])
  })
})

describe('reorderCurriculum', () => {
  it('persists module order and moves lessons within and across modules', async () => {
    const course = await createCourse(t.db)
    const m1 = await createModule(t.db, course, { position: 0 })
    const m2 = await createModule(t.db, course, { position: 1 })
    const a = await createLesson(t.db, course, { moduleId: m1.id, position: 0 })
    const b = await createLesson(t.db, course, { moduleId: m1.id, position: 1 })
    const c = await createLesson(t.db, course, { moduleId: m2.id, position: 0 })

    await reorderCurriculum(t.db, {
      courseId: course.id,
      modules: [
        { id: m2.id, lessonIds: [c.id, a.id] },
        { id: m1.id, lessonIds: [b.id] },
      ],
    })
    const mods = await t.db.select().from(modules).where(eq(modules.courseId, course.id)).orderBy(asc(modules.position))
    expect(mods.map((m) => m.id)).toEqual([m2.id, m1.id])
    const rows = await t.db.select().from(lessons).where(eq(lessons.courseId, course.id))
    const at = (id: string) => rows.find((r) => r.id === id)!
    expect([at(c.id).moduleId, at(c.id).position]).toEqual([m2.id, 0])
    expect([at(a.id).moduleId, at(a.id).position]).toEqual([m2.id, 1])
    expect([at(b.id).moduleId, at(b.id).position]).toEqual([m1.id, 0])
  })

  it('refuses a layout that does not match the course exactly', async () => {
    const course = await createCourse(t.db)
    const m1 = await createModule(t.db, course)
    const a = await createLesson(t.db, course, { moduleId: m1.id })
    const other = await createLesson(t.db, await createCourse(t.db))
    for (const layout of [
      [{ id: m1.id, lessonIds: [] }],
      [{ id: m1.id, lessonIds: [a.id, a.id] }],
      [{ id: m1.id, lessonIds: [a.id, other.id] }],
      [{ id: other.moduleId, lessonIds: [a.id] }],
    ]) {
      const r = await toResult(() => reorderCurriculum(t.db, { courseId: course.id, modules: layout }))
      expect(r).toMatchObject({ ok: false, code: 'invalid' })
    }
  })
})
