import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { courses, school as schoolTable } from '#/db/schema'
import { changeCurrency, currencyLock } from '#/server/platform/currency'
import { isUsableForWhiteText, whiteContrast } from '#/components/platform/brand-contrast'
import { createCourse, createPlan, createSchool, createTestDb, type TestDb } from '../helpers/db'

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

async function row(id: string) {
  const [r] = await t.db.select().from(schoolTable).where(eq(schoolTable.id, id))
  return r
}

describe('currency', () => {
  it('can change while nothing has a price, and moves free courses with it', async () => {
    const school = await createSchool(t.db)
    const free = await createCourse(t.db, { priceAmount: 0 })
    expect(await currencyLock(t.db)).toEqual({ locked: false, paidCourses: 0, plans: 0 })
    expect(await changeCurrency(t.db, school, 'eur')).toEqual({ ok: true, changed: true })
    expect((await row(school.id))?.currency).toBe('eur')
    const [c] = await t.db.select().from(courses).where(eq(courses.id, free.id))
    expect(c?.currency).toBe('eur')
  })

  it('is blocked once a paid course exists', async () => {
    const school = await createSchool(t.db)
    await createCourse(t.db, { priceAmount: 4900, status: 'draft' })
    expect((await currencyLock(t.db)).locked).toBe(true)
    const r = await changeCurrency(t.db, school, 'usd')
    expect(r).toMatchObject({ ok: false })
    expect((await row(school.id))?.currency).toBe('gbp')
  })

  it('is blocked once a plan exists', async () => {
    const school = await createSchool(t.db)
    await createPlan(t.db)
    expect(await currencyLock(t.db)).toEqual({ locked: true, paidCourses: 0, plans: 1 })
    expect((await changeCurrency(t.db, school, 'usd')).ok).toBe(false)
  })
})

describe('brand colour contrast', () => {
  it('warns on pale colours', () => {
    expect(isUsableForWhiteText('#FFD60A')).toBe(false)
    expect(isUsableForWhiteText('#7FB3FF')).toBe(false)
    expect(whiteContrast('#000000')).toBeCloseTo(21, 0)
  })
})
