import Stripe from 'stripe'
import { env, features } from '#/lib/env'

/** The API version stripe-node 23.2.0 is typed against. */
export const STRIPE_API_VERSION = '2026-11-18.endive' as const

export type StripeClient = Stripe
export type { Stripe }

let client: Stripe | null = null

export function getStripe(): Stripe | null {
  if (!features.stripe || !env.STRIPE_SECRET_KEY) return null
  client ??= new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    appInfo: { name: 'Hopwise' },
  })
  return client
}

class StripeNotConfiguredError extends Error {
  constructor() {
    super('Payments are not set up on this server yet (STRIPE_SECRET_KEY is missing).')
    this.name = 'StripeNotConfiguredError'
  }
}

export function requireStripe(): Stripe {
  const stripe = getStripe()
  if (!stripe) throw new StripeNotConfiguredError()
  return stripe
}

/**
 * Whether events should be live or test mode for the configured key, so a
 * test event that reaches a live endpoint is ignored.
 */
export function expectedLivemode(secretKey = env.STRIPE_SECRET_KEY): boolean | null {
  if (!secretKey) return null
  return /^(sk|rk)_live_/.test(secretKey)
}

/** The id of an expandable Stripe field (`'cus_123'` or `{ id: 'cus_123' }`). */
export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

export function stripeErrorMessage(error: unknown): string {
  // A bad or restricted key: the raw text can include part of the key, so
  // point at the setting instead. The server log has detail.
  if (
    error instanceof Stripe.errors.StripeAuthenticationError ||
    error instanceof Stripe.errors.StripePermissionError
  ) {
    return 'Stripe rejected the API key. Check STRIPE_SECRET_KEY on the server (a secret or restricted key with write access).'
  }
  if (error instanceof Stripe.errors.StripeConnectionError || error instanceof Stripe.errors.StripeAPIError) {
    return 'Stripe did not respond. Try again in a minute.'
  }
  if (error instanceof Stripe.errors.StripeError) return error.message
  if (error instanceof Error) return error.message
  return String(error)
}
