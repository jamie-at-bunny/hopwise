import { createFileRoute } from '@tanstack/react-router'
import { sql } from 'drizzle-orm'
import { db } from '#/db'

/** Readiness probe for Magic Containers: 200 once the database answers. */
export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async () => {
        try {
          await db.run(sql`select 1`)
          return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } })
        } catch {
          return Response.json({ ok: false }, { status: 503, headers: { 'cache-control': 'no-store' } })
        }
      },
    },
  },
})
