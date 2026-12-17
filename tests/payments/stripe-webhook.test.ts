import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  STRIPE_WEBHOOK_EVENTS,
  ensureStripeWebhook,
  getStripeWebhookSecret,
  resetStripeWebhookCache,
} from '#/server/payments/stripe-webhook'
import { createTestDb, type TestDb } from '../helpers/db'

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(() => t.cleanup())
beforeEach(() => resetStripeWebhookCache())

function fakeStripe() {
  const create = vi.fn(async () => ({ id: 'we_123', secret: 'whsec_created' }))

  return { create, client: { webhookEndpoints: { create, del: vi.fn() } } as never }
}

describe('ensureStripeWebhook', () => {
  it('creates the endpoint once, keeps its signing secret, and leaves a configured secret alone', async () => {
    const url = 'https://learn.example.com/api/stripe/webhook'
    const stripe = fakeStripe()

    expect(await ensureStripeWebhook(t.db, stripe.client, { url, envSecret: 'whsec_env' })).toBe('exists')
    expect(
      await ensureStripeWebhook(t.db, stripe.client, { url: 'http://localhost:3000/hook', envSecret: undefined }),
    ).toBe('localhost')
    expect(stripe.create).not.toHaveBeenCalled()

    expect(await ensureStripeWebhook(t.db, stripe.client, { url, envSecret: undefined })).toBe('created')
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({ url, enabled_events: [...STRIPE_WEBHOOK_EVENTS] }),
    )

    resetStripeWebhookCache()
    expect(await getStripeWebhookSecret(t.db, undefined)).toBe('whsec_created')
    expect(await ensureStripeWebhook(t.db, stripe.client, { url, envSecret: undefined })).toBe('exists')
    expect(stripe.create).toHaveBeenCalledTimes(1)
    expect(await getStripeWebhookSecret(t.db, 'whsec_env')).toBe('whsec_env')
  })
})
