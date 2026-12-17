import { defineConfig } from 'drizzle-kit'

/**
 * Versioned migrations: `pnpm db:generate` writes SQL into ./drizzle from
 * src/db/schema.ts. They are applied by the drizzle libSQL migrator on server
 * start and by `pnpm db:migrate` (see src/db/migrate.ts).
 */
export default defineConfig({
  dialect: 'turso',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.BUNNY_DATABASE_URL ?? process.env.DATABASE_URL ?? 'file:./local.db',
    authToken: process.env.BUNNY_DATABASE_AUTH_TOKEN,
  },
})
