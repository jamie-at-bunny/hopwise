import { createFileRoute } from '@tanstack/react-router'
import { db } from '#/db'
import { features } from '#/lib/env'
import { streamConfig } from '#/server/bunny/stream'
import { getVideo } from '#/server/bunny/stream-api'
import { handleStreamWebhook } from '#/server/courses/video'

/**
 * Bunny Stream webhook: raw body -> verifyStreamWebhook -> EventId dedupe in
 * webhook_events -> lesson status/progress/duration. 401 on a bad signature.
 */
export const Route = createFileRoute('/api/bunny/stream-webhook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text()
        const result = await handleStreamWebhook(
          db,
          { rawBody, headers: request.headers },
          {
            config: streamConfig(),
            getVideo: (id) => (features.stream ? getVideo(id) : Promise.reject(new Error('Stream API key missing'))),
          },
        )
        return Response.json(result.body, { status: result.status })
      },
    },
  },
})
