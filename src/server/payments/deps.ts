import type { Db } from '#/db'
import type { EmailMessage } from '#/server/email'
import type { StripeClient } from './stripe'

/**
 * What the payments logic needs from the outside world. Server functions and
 * the webhook route pass the real ones; tests pass a throwaway database, a
 * fake Stripe object, a recording `sendEmail` and a fixed clock.
 */
export interface PaymentDeps {
  db: Db
  stripe: StripeClient
  sendEmail: (message: EmailMessage) => Promise<void>
  now: () => Date
}

/** A user-facing failure (shown as-is in the UI). */
export class PaymentError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'not_found'
      | 'not_for_sale'
      | 'already_owned'
      | 'stripe_not_ready'
      | 'already_subscribed'
      | 'no_billing'
      | 'invalid' = 'invalid',
  ) {
    super(message)
    this.name = 'PaymentError'
  }
}
