import { createHash } from 'node:crypto'
import { lt, sql } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import { rateLimitCounters } from '#/db/schema'

/**
 * Fixed-window counters in the database, so every container shares them.
 * One atomic upsert per call: the window restarts when it has passed, and
 * otherwise the count goes up by one. Callers decide what to do when
 * `allowed` is false (usually: skip the send and answer as if it worked).
 */

export interface RateLimitRule {
  max: number
  windowMs: number
}

interface RateLimitResult {
  allowed: boolean
  count: number
  resetAt: Date
}

export const MAGIC_LINK_LIMIT: RateLimitRule = { max: 5, windowMs: 60 * 60_000 }
export const ACCESS_EMAIL_LIMIT: RateLimitRule = { max: 100, windowMs: 24 * 60 * 60_000 }

/** Keys never hold raw email addresses. */
export function hashedKey(prefix: string, value: string): string {
  const digest = createHash('sha256').update(value.trim().toLowerCase()).digest('base64url')
  return `${prefix}:${digest}`
}

export async function consumeRateLimit(
  db: DbOrTx,
  key: string,
  rule: RateLimitRule,
  now: Date = new Date(),
): Promise<RateLimitResult> {
  const windowOpenedBefore = now.getTime() - rule.windowMs
  const expired = sql`${rateLimitCounters.windowStart} <= ${windowOpenedBefore}`
  const [row] = await db
    .insert(rateLimitCounters)
    .values({ key, count: 1, windowStart: now })
    .onConflictDoUpdate({
      target: rateLimitCounters.key,
      set: {
        // Both expressions read the row as it was before this update.
        count: sql`case when ${expired} then 1 else ${rateLimitCounters.count} + 1 end`,
        windowStart: sql`case when ${expired} then ${now.getTime()} else ${rateLimitCounters.windowStart} end`,
      },
    })
    .returning({ count: rateLimitCounters.count, windowStart: rateLimitCounters.windowStart })
  const count = row?.count ?? 1
  const start = row?.windowStart ?? now
  // Tidy up now and then; stale rows are harmless, just untidy.
  if (Math.random() < 0.01) await pruneRateLimits(db, now)
  return { allowed: count <= rule.max, count, resetAt: new Date(start.getTime() + rule.windowMs) }
}

/** Removes counters whose window opened more than two of the longest windows ago. */
async function pruneRateLimits(db: DbOrTx, now: Date = new Date()): Promise<void> {
  await db
    .delete(rateLimitCounters)
    .where(lt(rateLimitCounters.windowStart, new Date(now.getTime() - 2 * ACCESS_EMAIL_LIMIT.windowMs)))
}
