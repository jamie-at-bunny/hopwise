import { createFileRoute } from '@tanstack/react-router'
import { db } from '#/db'
import { sendEmail } from '#/server/email'
import { expectedLivemode, getStripe } from '#/server/payments/stripe'
import { getStripeWebhookSecret } from '#/server/payments/stripe-webhook'
import { handleStripeWebhookRequest } from '#/server/payments/webhooks'

/**
 * Raw body + `constructEventAsync` with the webhook signing secret, then deduped
 * and handled in src/server/payments/webhooks.ts.
 */
export const Route = createFileRoute('/api/stripe/webhook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const stripe = getStripe()
        const secret = await getStripeWebhookSecret(db)
        if (!stripe || !secret) {
          return Response.json({ error: 'Stripe webhooks are not configured' }, { status: 503 })
        }
        return handleStripeWebhookRequest({ db, stripe, sendEmail, now: () => new Date() }, request, {
          secret,
          livemode: expectedLivemode(),
        })
      },
    },
  },
})
