import { eq } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import { school, type School } from '#/db/schema'
import { env } from '#/lib/env'
import { normalizeHost, protocolForHost } from '#/lib/hosts'

export const SCHOOL_ID = 'school'

/** The school's name until setup gives it a real one. */
export const PLACEHOLDER_SCHOOL_NAME = 'My school'

export function slugify(input: string, max = 40): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, max)
    .replace(/-+$/, '')
}

const CACHE_TTL_MS = 30_000
let cached: { value: School; expires: number } | null = null

/** Drop the cached school (call after changing its name, branding or settings). */
export function invalidateSchoolCache(): void {
  cached = null
}

/** Created the first time it is asked for. Safe under races. */
export async function getSchool(db: DbOrTx): Promise<School> {
  if (cached && cached.expires > Date.now()) return cached.value
  let [row] = await db.select().from(school).where(eq(school.id, SCHOOL_ID)).limit(1)
  if (!row) {
    await db.insert(school).values({ id: SCHOOL_ID, name: PLACEHOLDER_SCHOOL_NAME }).onConflictDoNothing()
    ;[row] = await db.select().from(school).where(eq(school.id, SCHOOL_ID)).limit(1)
  }
  if (!row) throw new Error('Could not create the school row')
  cached = { value: row, expires: Date.now() + CACHE_TTL_MS }
  return row
}

function joinPath(path: string): string {
  if (!path || path === '/') return '/'
  return path.startsWith('/') ? path : `/${path}`
}

export function siteHost(): string {
  return normalizeHost(env.SITE_DOMAIN)
}

export function siteUrl(path = '/'): string {
  return `${protocolForHost(env.SITE_DOMAIN)}://${siteHost()}${joinPath(path)}`
}
