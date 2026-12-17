import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/libsql/migrator'
import type { Db } from './index'

/**
 * Finds the `drizzle/` folder at runtime. Checked in order:
 *   1. MIGRATIONS_DIR (absolute, or relative to the working directory)
 *   2. ./drizzle in the working directory (dev server, scripts)
 *   3. a `drizzle/` folder in any parent of this module, which finds
 *      .output/drizzle (copied there by the build, see vite.config.ts) when
 *      running `node .output/server/index.mjs` from any directory
 */
export function findMigrationsFolder(explicit?: string): string {
  const candidates: string[] = []
  if (explicit) candidates.push(path.resolve(explicit))
  candidates.push(path.resolve(process.cwd(), 'drizzle'))
  try {
    let dir = path.dirname(fileURLToPath(import.meta.url))
    for (let i = 0; i < 4; i++) {
      candidates.push(path.join(dir, 'drizzle'))
      dir = path.dirname(dir)
    }
  } catch {
    // import.meta.url unavailable: rely on the cwd candidates
  }
  const found = candidates.find((dir) => existsSync(path.join(dir, 'meta', '_journal.json')))
  if (!found) {
    throw new Error(
      `Could not find the drizzle migrations folder. Looked in: ${candidates.join(', ')}. ` +
        'Set MIGRATIONS_DIR or copy drizzle/ next to the server.',
    )
  }
  return found
}

export async function runMigrations(db: Db, migrationsFolder?: string) {
  await migrate(db, { migrationsFolder: migrationsFolder ?? findMigrationsFolder() })
}
