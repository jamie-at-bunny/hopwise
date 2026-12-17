import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { activity } from '#/db/schema'
import { enrolFree } from '#/server/enrolment'
import { canAccessCourse } from '#/server/entitlements'
import { createCourse, createTestDb, createUser, type TestDb } from './helpers/db'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

describe('enrolFree', () => {
  it('grants a free published course once, with activity', async () => {
    const user = await createUser(t.db, { name: 'Dev Patel' })
    const course = await createCourse(t.db, { priceAmount: 0, title: 'Pixel art from zero' })

    expect(await enrolFree(t.db, { user, courseId: course.id })).toEqual({ created: true })
    expect(await enrolFree(t.db, { user, courseId: course.id })).toEqual({ created: false })
    expect(await canAccessCourse(t.db, { userId: user.id, course })).toBe(true)
    const feed = await t.db.select().from(activity)
    expect(feed.map((a) => a.title)).toEqual(['Dev Patel enrolled in Pixel art from zero'])
  })

  it('refuses paid, draft and missing courses', async () => {
    const user = await createUser(t.db)
    const paid = await createCourse(t.db, { priceAmount: 4900 })
    const draft = await createCourse(t.db, { priceAmount: 0, status: 'draft' })
    await expect(enrolFree(t.db, { user, courseId: paid.id })).rejects.toMatchObject({ code: 'not_free' })
    await expect(enrolFree(t.db, { user, courseId: draft.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(enrolFree(t.db, { user, courseId: 'nope' })).rejects.toMatchObject({ code: 'not_found' })
  })
})
