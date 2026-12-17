import { createFileRoute } from '@tanstack/react-router'
import { devMailboxEnabled } from '#/lib/env'
import { lastMagicLink } from '#/server/email'

/**
 * Local development only: `GET /api/dev/last-magic-link?email=jamie@example.com`
 * returns `{ url }` for the most recent magic link sent to that address, so
 * sign-in can be completed without an inbox. It needs ENABLE_DEV_MAILBOX=true
 * (the `pnpm dev` script sets it), a non-production NODE_ENV and no
 * RESEND_API_KEY; otherwise it is a 404.
 */
export const Route = createFileRoute('/api/dev/last-magic-link')({
  server: {
    handlers: {
      GET: ({ request }) => {
        if (!devMailboxEnabled) return new Response('Not found', { status: 404 })
        const email = new URL(request.url).searchParams.get('email')
        if (!email) return Response.json({ error: 'email is required' }, { status: 400 })
        const link = lastMagicLink(email)
        if (!link) return Response.json({ error: 'no link sent to that address' }, { status: 404 })
        return Response.json({ url: link.url, sentAt: new Date(link.at).toISOString() })
      },
    },
  },
})
