import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import type { Db } from '#/db'
import * as schema from '#/db/schema'
import { createId } from '#/lib/id'

/**
 * A throwaway database built from the real migrations in ./drizzle.
 *
 *   const t = await createTestDb()
 *   afterAll(() => t.cleanup())
 *   const school = await createSchool(t.db)
 *
 * It is a temp file rather than `:memory:` because libSQL opens a new
 * connection after a transaction, which would lose an in-memory database.
 */
export interface TestDb {
  db: Db
  cleanup: () => void
}

const MIGRATIONS = path.resolve(import.meta.dirname, '../../drizzle')

export async function createTestDb(): Promise<TestDb> {
  const file = path.join(tmpdir(), `hopwise-test-${createId(12)}.db`)
  const url = `file:${file}`
  const client = createClient({ url })
  await client.execute('PRAGMA foreign_keys = ON')
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: MIGRATIONS })
  return {
    db,
    cleanup: () => {
      client.close()
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        rmSync(file + suffix, { force: true })
      }
    },
  }
}

export async function createUser(db: Db, overrides: Partial<schema.User> = {}): Promise<schema.User> {
  const id = overrides.id ?? createId()
  const [row] = await db
    .insert(schema.user)
    .values({
      id,
      name: 'Test Student',
      email: `${id.toLowerCase()}@example.com`,
      emailVerified: true,
      ...overrides,
    })
    .returning()
  return row!
}

/**
 * The school row (there is only one). Creates it, or updates it with
 * `overrides` when it exists, and returns it.
 */
export async function createSchool(db: Db, overrides: Partial<schema.NewSchool> = {}): Promise<schema.School> {
  const values = { name: 'Test School', ...overrides, id: 'school' }
  const [row] = await db
    .insert(schema.school)
    .values(values)
    .onConflictDoUpdate({ target: schema.school.id, set: { name: values.name, ...overrides } })
    .returning()
  return row!
}

export async function createCourse(db: Db, overrides: Partial<schema.NewCourse> = {}): Promise<schema.Course> {
  const id = overrides.id ?? createId()
  const [row] = await db
    .insert(schema.courses)
    .values({
      id,
      slug: `course-${id.toLowerCase()}`,
      title: 'Test course',
      status: 'published',
      priceAmount: 4900,
      includedInAllAccess: true,
      publishedAt: new Date(),
      ...overrides,
    })
    .returning()
  return row!
}

export async function createModule(
  db: Db,
  course: Pick<schema.Course, 'id'>,
  overrides: Partial<schema.NewModule> = {},
): Promise<schema.Module> {
  const [row] = await db
    .insert(schema.modules)
    .values({
      id: createId(),
      courseId: course.id,
      title: 'Module',
      position: 0,
      ...overrides,
    })
    .returning()
  return row!
}

/** Creates the lesson (and a module for it unless `moduleId` is given). */
export async function createLesson(
  db: Db,
  course: Pick<schema.Course, 'id'>,
  overrides: Partial<schema.NewLesson> = {},
): Promise<schema.Lesson> {
  const moduleId = overrides.moduleId ?? (await createModule(db, course)).id
  const [row] = await db
    .insert(schema.lessons)
    .values({
      id: createId(),
      courseId: course.id,
      title: 'Lesson',
      position: 0,
      ...overrides,
      moduleId,
    })
    .returning()
  return row!
}

export async function createPlan(db: Db, overrides: Partial<schema.NewPlan> = {}): Promise<schema.Plan> {
  const [row] = await db
    .insert(schema.plans)
    .values({
      id: createId(),
      name: 'All access',
      amount: 1200,
      currency: 'gbp',
      interval: 'month',
      ...overrides,
    })
    .returning()
  return row!
}

export async function createSubscription(
  db: Db,
  plan: Pick<schema.Plan, 'id'>,
  user: Pick<schema.User, 'id'>,
  overrides: Partial<schema.NewSubscription> = {},
): Promise<schema.Subscription> {
  const [row] = await db
    .insert(schema.subscriptions)
    .values({
      id: createId(),
      userId: user.id,
      planId: plan.id,
      stripeSubscriptionId: `sub_${createId(14)}`,
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      ...overrides,
    })
    .returning()
  return row!
}
