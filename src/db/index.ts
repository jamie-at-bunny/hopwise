import { createClient } from '@libsql/client'
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql'
import { database } from '#/lib/env'
import * as schema from './schema'

/**
 * Bunny Database speaks libSQL, so the standard client works as-is. Locally
 * (no BUNNY_DATABASE_URL / DATABASE_URL) this is a plain SQLite file.
 *
 * Server-only. Helpers that need the database take it as a parameter typed
 * `Db`, so tests can pass a throwaway database from tests/helpers/db.ts.
 */
export type Db = LibSQLDatabase<typeof schema>
/** A transaction handle from `db.transaction(async (tx) => ...)`. */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
/** Helpers that work inside or outside a transaction take this. */
export type DbOrTx = Db | Tx

function createDb(url: string, authToken?: string): Db {
  const client = createClient({ url, authToken })
  return drizzle(client, { schema })
}

const globalForDb = globalThis as unknown as { __hopwiseDb?: Db }

export const db: Db = globalForDb.__hopwiseDb ?? createDb(database.url, database.authToken)
globalForDb.__hopwiseDb = db

export { schema }
export * as tables from './schema'
