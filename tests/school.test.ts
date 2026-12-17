import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { school } from '#/db/schema'
import { checkSetupCode, claimFirstAdmin, ensureSetupCode, hasAdmin } from '#/server/admins'
import { SCHOOL_ID, getSchool, invalidateSchoolCache } from '#/server/school'
import { createTestDb, createUser, type TestDb } from './helpers/db'

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(() => t.cleanup())
beforeEach(() => invalidateSchoolCache())

describe('getSchool', () => {
  it('creates the one school row on first use and returns it after', async () => {
    const first = await getSchool(t.db)
    invalidateSchoolCache()
    const second = await getSchool(t.db)
    expect(first.id).toBe(SCHOOL_ID)
    expect(second.id).toBe(SCHOOL_ID)
    expect(await t.db.select().from(school)).toHaveLength(1)
  })
})

describe('first admin', () => {
  it('needs the setup code, lets only the first claim win, and uses the code up', async () => {
    const teacher = await createUser(t.db, { email: 'teacher@example.com' })
    const stranger = await createUser(t.db, { email: 'stranger@example.com' })
    expect(await hasAdmin(t.db)).toBe(false)

    const code = await ensureSetupCode(t.db)
    expect(await ensureSetupCode(t.db)).toBe(code)
    expect(await checkSetupCode(t.db, code)).toBe(true)
    expect(await checkSetupCode(t.db, 'wrong')).toBe(false)
    expect(await checkSetupCode(t.db, undefined)).toBe(false)

    expect(await claimFirstAdmin(t.db, { userId: teacher.id, schoolName: ' Pixel School ', name: 'Ada' })).toBe(
      'claimed',
    )
    expect(await hasAdmin(t.db)).toBe(true)
    expect(await getSchool(t.db)).toMatchObject({ name: 'Pixel School' })
    expect(await checkSetupCode(t.db, code)).toBe(false)

    expect(await claimFirstAdmin(t.db, { userId: stranger.id, schoolName: 'Mine now' })).toBe('taken')
    expect(await getSchool(t.db)).toMatchObject({ name: 'Pixel School' })
  })
})
