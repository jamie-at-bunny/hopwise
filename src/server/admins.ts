import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import { school, secrets, user as users } from '#/db/schema'
import { SCHOOL_ID, getSchool, invalidateSchoolCache, siteUrl } from './school'

/**
 * Admins manage the site at /admin; everyone else who signs in is a student.
 * The role lives on the user row (`user.role`).
 *
 * A fresh deployment has no admin. The setup screen makes the first one, and
 * it only opens with the one-time setup code the server prints in its log
 * (also readable from the `secrets` table), so a stranger who finds a fresh
 * deployment first cannot claim it. The code is deleted once it is used.
 */

const SETUP_CODE_KEY = 'setup_code'

export function isAdminUser(user: { role?: string | null } | null): boolean {
  return user?.role === 'admin'
}

/** Databases known to have an admin. Admins are never removed, so a yes is kept. */
const withAdmin = new WeakSet<object>()

export async function hasAdmin(db: DbOrTx): Promise<boolean> {
  if (withAdmin.has(db)) return true
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.role, 'admin')).limit(1)
  if (row) withAdmin.add(db)

  return Boolean(row)
}

/** The setup code, created on first call. Every container reads the same one. */
export async function ensureSetupCode(db: DbOrTx): Promise<string> {
  await db
    .insert(secrets)
    .values({ key: SETUP_CODE_KEY, value: randomBytes(12).toString('base64url') })
    .onConflictDoNothing()
  const [row] = await db.select().from(secrets).where(eq(secrets.key, SETUP_CODE_KEY)).limit(1)
  if (!row) throw new Error('Could not create the setup code')

  return row.value
}

const digest = (value: string) => createHash('sha256').update(value).digest()

export async function checkSetupCode(db: DbOrTx, code: string | undefined): Promise<boolean> {
  if (!code) return false
  const [row] = await db.select().from(secrets).where(eq(secrets.key, SETUP_CODE_KEY)).limit(1)
  if (!row) return false

  return timingSafeEqual(digest(code), digest(row.value))
}

export type ClaimResult = 'claimed' | 'taken'

/**
 * Makes `userId` the first admin and names the school. A single statement
 * that only matches while no admin exists, so of two racing claims exactly
 * one wins. The caller checks the setup code first.
 */
export async function claimFirstAdmin(
  db: DbOrTx,
  args: { userId: string; schoolName: string; name?: string },
): Promise<ClaimResult> {
  const claimed = await db
    .update(users)
    .set({ role: 'admin', ...(args.name ? { name: args.name } : {}) })
    .where(
      and(
        eq(users.id, args.userId),
        sql`not exists (select 1 from ${users} as existing where existing.role = 'admin')`,
      ),
    )
    .returning({ id: users.id })
  if (claimed.length === 0) return 'taken'

  const current = await getSchool(db)
  const name = args.schoolName.trim().slice(0, 80) || current.name
  await db.update(school).set({ name }).where(eq(school.id, SCHOOL_ID))
  await db.delete(secrets).where(eq(secrets.key, SETUP_CODE_KEY))
  invalidateSchoolCache()
  withAdmin.add(db)

  return 'claimed'
}

/** At startup: prints the setup link while the site has no admin. */
export async function announceSetupLink(db: DbOrTx): Promise<void> {
  try {
    if (await hasAdmin(db)) return
    const code = await ensureSetupCode(db)
    console.log(`[setup] This site has no admin yet. Open ${siteUrl(`/setup?code=${code}`)} to set it up.`)
  } catch (error) {
    console.error('[setup] could not prepare the setup link', error)
  }
}
