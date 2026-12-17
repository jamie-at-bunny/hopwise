import { eq } from 'drizzle-orm'
import type { DbOrTx } from '#/db'
import { secrets } from '#/db/schema'
import { env } from '#/lib/env'
import { isLocalhostHost } from '#/lib/hosts'
import { STRIPE_API_VERSION, type StripeClient } from './stripe'

/**
 * The webhook signing secret comes from STRIPE_WEBHOOK_SECRET when it is
 * set. Otherwise the server creates the endpoint on the Stripe account
 * itself (it has the secret key) and keeps the signing secret Stripe returns
 * in the `secrets` table.
 */

const SECRET_KEY = 'stripe_webhook_secret'
const ENDPOINT_KEY = 'stripe_webhook_endpoint_id'

/** Every event `handleStripeEvent` in ./webhooks acts on. */
export const STRIPE_WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.paid',
  'invoice.payment_failed',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
] as const

let cached: string | null = null

async function storedSecret(db: DbOrTx): Promise<string | null> {
  if (cached) return cached
  const [row] = await db.select().from(secrets).where(eq(secrets.key, SECRET_KEY)).limit(1)
  cached = row?.value ?? null

  return cached
}

export async function getStripeWebhookSecret(
  db: DbOrTx,
  envSecret = env.STRIPE_WEBHOOK_SECRET,
): Promise<string | null> {
  return envSecret ?? (await storedSecret(db))
}

export type EnsureWebhookResult = 'exists' | 'created' | 'localhost'

/**
 * Makes sure Stripe has a webhook endpoint for this site. Does nothing when a
 * secret is already known, or on localhost, which Stripe cannot reach (use
 * `stripe listen` there). Throws when Stripe refuses, for example a
 * restricted key without permission to manage webhook endpoints.
 */
export async function ensureStripeWebhook(
  db: DbOrTx,
  stripe: Pick<StripeClient, 'webhookEndpoints'>,
  opts: { url: string; envSecret?: string },
): Promise<EnsureWebhookResult> {
  if (await getStripeWebhookSecret(db, opts.envSecret)) return 'exists'
  if (isLocalhostHost(new URL(opts.url).host)) return 'localhost'

  const endpoint = await stripe.webhookEndpoints.create({
    url: opts.url,
    enabled_events: [...STRIPE_WEBHOOK_EVENTS],
    api_version: STRIPE_API_VERSION,
    description: 'Hopwise: course purchases and subscriptions',
  })
  if (!endpoint.secret) throw new Error('Stripe did not return a signing secret for the new webhook endpoint')

  // Another container may have got there first: keep its secret, drop ours.
  const stored = await db
    .insert(secrets)
    .values({ key: SECRET_KEY, value: endpoint.secret })
    .onConflictDoNothing()
    .returning({ key: secrets.key })
  if (stored.length === 0) {
    await stripe.webhookEndpoints.del(endpoint.id).catch(() => undefined)

    return 'exists'
  }
  await db.insert(secrets).values({ key: ENDPOINT_KEY, value: endpoint.id }).onConflictDoNothing()
  cached = endpoint.secret

  return 'created'
}

/** Tests only. */
export function resetStripeWebhookCache(): void {
  cached = null
}
