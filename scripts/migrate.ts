import { db } from '#/db'
import { findMigrationsFolder, runMigrations } from '#/db/migrate'
import { database, env } from '#/lib/env'

const folder = findMigrationsFolder(env.MIGRATIONS_DIR)
await runMigrations(db, folder)
console.log(`Migrations from ${folder} applied to ${database.url}`)
