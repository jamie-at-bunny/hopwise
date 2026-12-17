import { createFileRoute } from '@tanstack/react-router'
import { handleAuthRequest } from '#/server/auth'

async function handle({ request }: { request: Request }) {
  return handleAuthRequest(request)
}

export const Route = createFileRoute('/api/auth/$')({
  server: { handlers: { GET: handle, POST: handle } },
})
