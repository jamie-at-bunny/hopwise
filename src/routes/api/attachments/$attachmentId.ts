import { createFileRoute } from '@tanstack/react-router'
import { db } from '#/db'
import { getSiteContext } from '#/server/session'
import { authoriseAttachment } from '#/server/storefront/lesson'
import { attachmentUrl } from '#/server/storefront/media'

const noStore = { 'Cache-Control': 'private, no-store' }

/**
 * Needs the course (or All access), even on a free preview, then redirects to a
 * 15-minute signed CDN URL. Unknown attachment or no access: 404.
 */
export const Route = createFileRoute('/api/attachments/$attachmentId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        let site: Awaited<ReturnType<typeof getSiteContext>>
        try {
          site = await getSiteContext()
        } catch {
          return new Response('Not found', { status: 404, headers: noStore })
        }
        const file = await authoriseAttachment(db, site, params.attachmentId)
        if (!file) return new Response('Not found', { status: 404, headers: noStore })
        const url = attachmentUrl(file.storagePath)
        if (!url) {
          return new Response('Downloads are not set up on this site yet.', {
            status: 503,
            headers: { ...noStore, 'Content-Type': 'text/plain; charset=utf-8' },
          })
        }
        return new Response(null, { status: 302, headers: { ...noStore, Location: url } })
      },
    },
  },
})
