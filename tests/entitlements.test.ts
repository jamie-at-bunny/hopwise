import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { entitlements } from '#/db/schema'
import {
  canAccessCourse,
  canWatchLesson,
  grantEntitlement,
  hasAllAccess,
  listAccessibleCourseIds,
  revokeEntitlements,
  setSubscriptionEntitlement,
} from '#/server/entitlements'
import {
  createCourse,
  createLesson,
  createPlan,
  createSubscription,
  createSchool,
  createTestDb,
  createUser,
  type TestDb,
} from './helpers/db'

const DAY = 86_400_000

let t: TestDb
beforeEach(async () => {
  t = await createTestDb()
})
afterEach(() => t.cleanup())

async function setup() {
  const admin = await createUser(t.db, { name: 'Admin', role: 'admin' })
  const student = await createUser(t.db)
  const included = await createCourse(t.db, { includedInAllAccess: true })
  const excluded = await createCourse(t.db, { includedInAllAccess: false })
  return { admin, student, included, excluded }
}

describe('canAccessCourse', () => {
  it('grants a purchased course, and only that course', async () => {
    const { student, included, excluded } = await setup()
    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: excluded.id,
      source: 'purchase',
      sourceId: 'order_1',
    })
    const args = { userId: student.id }
    expect(await canAccessCourse(t.db, { ...args, course: excluded })).toBe(true)
    expect(await canAccessCourse(t.db, { ...args, course: included })).toBe(false)
  })

  it('all access covers included courses but not excluded ones', async () => {
    const { student, included, excluded } = await setup()
    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'all_access',
      source: 'subscription',
      sourceId: 'sub_1',
    })
    const args = { userId: student.id }
    expect(await canAccessCourse(t.db, { ...args, course: included })).toBe(true)
    expect(await canAccessCourse(t.db, { ...args, course: excluded })).toBe(false)
    expect(await hasAllAccess(t.db, student.id)).toBe(true)
  })

  it('ignores expired entitlements', async () => {
    const { student, included } = await setup()
    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: included.id,
      source: 'grant',
      expiresAt: new Date(Date.now() - 1000),
    })
    const args = { userId: student.id, course: included }
    expect(await canAccessCourse(t.db, args)).toBe(false)
    // ...but it was live before the expiry
    expect(await canAccessCourse(t.db, { ...args, now: new Date(Date.now() - 10 * DAY) })).toBe(true)
  })
})

describe('grantEntitlement', () => {
  it('is idempotent and re-activates a revoked row', async () => {
    const { student, included } = await setup()
    const input = {
      userId: student.id,
      scope: 'course' as const,
      courseId: included.id,
      source: 'purchase' as const,
      sourceId: 'order_2',
    }
    const first = await grantEntitlement(t.db, input)
    const second = await grantEntitlement(t.db, input)
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.id).toBe(first.id)

    await revokeEntitlements(t.db, {
      source: 'purchase',
      sourceId: 'order_2',
      reason: 'refunded',
    })
    const regranted = await grantEntitlement(t.db, input)
    expect(regranted.id).toBe(first.id)
    expect(regranted.status).toBe('active')
    expect(regranted.revokedReason).toBeNull()

    const rows = await t.db.select().from(entitlements).where(eq(entitlements.userId, student.id))
    expect(rows).toHaveLength(1)
  })
})

describe('revokeEntitlements', () => {
  it('revokes by source id only', async () => {
    const { student, included, excluded } = await setup()
    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: included.id,
      source: 'purchase',
      sourceId: 'order_a',
    })
    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: excluded.id,
      source: 'purchase',
      sourceId: 'order_b',
    })
    const n = await revokeEntitlements(t.db, {
      source: 'purchase',
      sourceId: 'order_a',
      reason: 'refunded',
    })
    expect(n).toBe(1)
    const args = { userId: student.id }
    expect(await canAccessCourse(t.db, { ...args, course: included })).toBe(false)
    expect(await canAccessCourse(t.db, { ...args, course: excluded })).toBe(true)

    const [row] = await t.db.select().from(entitlements).where(eq(entitlements.sourceId, 'order_a'))
    expect(row?.status).toBe('revoked')
    expect(row?.revokedReason).toBe('refunded')

    // revoking again changes nothing
    expect(
      await revokeEntitlements(t.db, {
        source: 'purchase',
        sourceId: 'order_a',
        reason: 'refunded',
      }),
    ).toBe(0)
  })

  it('needs a user for sourceless revokes, and scopes to that user', async () => {
    const { student, included } = await setup()
    const other = await createUser(t.db)
    for (const u of [student, other]) {
      await grantEntitlement(t.db, {
        userId: u.id,
        scope: 'course',
        courseId: included.id,
        source: 'grant',
      })
    }
    await expect(
      revokeEntitlements(t.db, {
        source: 'grant',
        sourceId: null,
        reason: 'x',
      }),
    ).rejects.toThrow(/needs a userId/)
    await revokeEntitlements(t.db, {
      source: 'grant',
      sourceId: null,
      userId: student.id,
      reason: 'revoked_by_owner',
    })
    expect(await canAccessCourse(t.db, { userId: student.id, course: included })).toBe(false)
    expect(await canAccessCourse(t.db, { userId: other.id, course: included })).toBe(true)
  })

  it('targets one row by entitlementId and still honours the other filters', async () => {
    const { student, included, excluded } = await setup()
    const courseGrant = await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: excluded.id,
      source: 'grant',
    })
    const allAccessGrant = await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'all_access',
      source: 'grant',
    })
    // Wrong source: the id alone is not enough.
    for (const wrong of [{ source: 'free' as const }]) {
      expect(
        await revokeEntitlements(t.db, {
          ...wrong,
          sourceId: null,
          userId: student.id,
          entitlementId: allAccessGrant.id,
          reason: 'revoked_by_owner',
        }),
      ).toBe(0)
    }

    expect(
      await revokeEntitlements(t.db, {
        source: 'grant',
        sourceId: null,
        userId: student.id,
        entitlementId: allAccessGrant.id,
        reason: 'revoked_by_owner',
      }),
    ).toBe(1)
    const rows = await t.db.select().from(entitlements).where(eq(entitlements.userId, student.id))
    expect(rows.find((r) => r.id === allAccessGrant.id)?.status).toBe('revoked')
    expect(rows.find((r) => r.id === courseGrant.id)?.status).toBe('active')
    const args = { userId: student.id }
    expect(await canAccessCourse(t.db, { ...args, course: included })).toBe(false)
    expect(await canAccessCourse(t.db, { ...args, course: excluded })).toBe(true)
  })
})

describe('setSubscriptionEntitlement', () => {
  it('uses the school grace period on top of the period end', async () => {
    const { student, included } = await setup()
    await createSchool(t.db, { gracePeriodDays: 7 })
    const plan = await createPlan(t.db)
    const periodEnd = new Date(Date.now() + 2 * DAY)
    const sub = await createSubscription(t.db, plan, student, {
      status: 'active',
      currentPeriodEnd: periodEnd,
    })
    const res = await setSubscriptionEntitlement(t.db, sub)
    expect(res.active).toBe(true)
    expect(res.entitlement?.expiresAt?.getTime()).toBe(periodEnd.getTime() + 7 * DAY)
    expect(res.entitlement?.scope).toBe('all_access')

    const args = { userId: student.id, course: included }
    // still on 5 days after the period end (inside the grace period)
    expect(await canAccessCourse(t.db, { ...args, now: new Date(periodEnd.getTime() + 5 * DAY) })).toBe(true)
    // off after it
    expect(await canAccessCourse(t.db, { ...args, now: new Date(periodEnd.getTime() + 8 * DAY) })).toBe(false)
  })

  it.each(['past_due', 'unpaid'])(
    '%s: access runs to the end of the last paid period + grace, never the unpaid period',
    async (status) => {
      const { student, included } = await setup()
      const plan = await createPlan(t.db)
      const paidEnd = new Date(Date.now() - DAY)
      const unpaidEnd = new Date(paidEnd.getTime() + 30 * DAY)
      const sub = await createSubscription(t.db, plan, student, {
        status,
        currentPeriodStart: paidEnd,
        currentPeriodEnd: unpaidEnd,
        paidThrough: paidEnd,
      })
      const res = await setSubscriptionEntitlement(t.db, sub, { gracePeriodDays: 3 })
      expect(res.active).toBe(true)
      expect(res.entitlement?.expiresAt?.getTime()).toBe(paidEnd.getTime() + 3 * DAY)
      const args = { userId: student.id, course: included }
      expect(await canAccessCourse(t.db, args)).toBe(true)
      expect(await canAccessCourse(t.db, { ...args, now: new Date(paidEnd.getTime() + 4 * DAY) })).toBe(false)
      // without paid_through (an older row) the unpaid period's start is used
      const res2 = await setSubscriptionEntitlement(t.db, { ...sub, paidThrough: null }, { gracePeriodDays: 3 })
      expect(res2.entitlement?.expiresAt?.getTime()).toBe(paidEnd.getTime() + 3 * DAY)
      // and with neither, access ends now
      const now = new Date()
      const res3 = await setSubscriptionEntitlement(
        t.db,
        { ...sub, paidThrough: null, currentPeriodStart: null },
        { gracePeriodDays: 3, now },
      )
      expect(res3.entitlement?.expiresAt?.getTime()).toBe(now.getTime())
    },
  )

  it.each(['canceled', 'incomplete', 'incomplete_expired'])('revokes on %s', async (status) => {
    const { student, included } = await setup()
    const plan = await createPlan(t.db)
    const sub = await createSubscription(t.db, plan, student, { status: 'active' })
    await setSubscriptionEntitlement(t.db, sub)
    const args = { userId: student.id, course: included }
    expect(await canAccessCourse(t.db, args)).toBe(true)

    const res = await setSubscriptionEntitlement(t.db, { ...sub, status })
    expect(res.active).toBe(false)
    expect(await canAccessCourse(t.db, args)).toBe(false)
    const [row] = await t.db.select().from(entitlements).where(eq(entitlements.sourceId, sub.id))
    expect(row?.revokedReason).toBe(`subscription_${status}`)

    // reactivated subscription turns access back on
    await setSubscriptionEntitlement(t.db, { ...sub, status: 'active' })
    expect(await canAccessCourse(t.db, args)).toBe(true)
  })
})

describe('canWatchLesson', () => {
  it('covers admin, preview, signed out, entitled and not entitled', async () => {
    const { admin, student, included } = await setup()
    const preview = await createLesson(t.db, included, { isFreePreview: true })
    const paid = await createLesson(t.db, included, { isFreePreview: false })
    const base = { course: included }

    expect(await canWatchLesson(t.db, { ...base, lesson: paid, user: admin, isAdmin: true })).toEqual({
      allowed: true,
      reason: 'admin',
    })
    expect(await canWatchLesson(t.db, { ...base, lesson: preview, user: null, isAdmin: false })).toEqual({
      allowed: true,
      reason: 'preview',
    })
    expect(await canWatchLesson(t.db, { ...base, lesson: paid, user: null, isAdmin: false })).toEqual({
      allowed: false,
      reason: 'signed_out',
    })
    expect(await canWatchLesson(t.db, { ...base, lesson: paid, user: student, isAdmin: false })).toEqual({
      allowed: false,
      reason: 'not_entitled',
    })

    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: included.id,
      source: 'free',
    })
    expect(await canWatchLesson(t.db, { ...base, lesson: paid, user: student, isAdmin: false })).toEqual({
      allowed: true,
      reason: 'entitled',
    })
  })

  it('does not offer free previews on a draft course', async () => {
    await setup()
    const draft = await createCourse(t.db, { status: 'draft', publishedAt: null })
    const preview = await createLesson(t.db, draft, { isFreePreview: true })
    expect(
      await canWatchLesson(t.db, {
        course: draft,
        lesson: preview,
        user: null,
        isAdmin: false,
      }),
    ).toEqual({ allowed: false, reason: 'signed_out' })
  })

  it('refuses a lesson from another course', async () => {
    const { admin, included, excluded } = await setup()
    const other = await createLesson(t.db, excluded, { isFreePreview: true })
    const res = await canWatchLesson(t.db, {
      course: included,
      lesson: other,
      user: admin,
      isAdmin: true,
    })
    expect(res.allowed).toBe(false)
  })
})

describe('listAccessibleCourseIds', () => {
  it('combines direct and all access entitlements', async () => {
    const { student, included, excluded } = await setup()
    const extra = await createCourse(t.db, { includedInAllAccess: true })
    expect(await listAccessibleCourseIds(t.db, student.id)).toEqual([])

    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'course',
      courseId: excluded.id,
      source: 'purchase',
      sourceId: 'order_x',
    })
    expect(await listAccessibleCourseIds(t.db, student.id)).toEqual([excluded.id])

    await grantEntitlement(t.db, {
      userId: student.id,
      scope: 'all_access',
      source: 'subscription',
      sourceId: 'sub_x',
    })
    const ids = await listAccessibleCourseIds(t.db, student.id)
    expect(new Set(ids)).toEqual(new Set([excluded.id, included.id, extra.id]))
  })
})
