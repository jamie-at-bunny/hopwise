import Stripe from 'stripe'
import type { EmailMessage } from '#/server/email'
import type { PaymentDeps } from '#/server/payments/deps'
import type { Db } from '#/db'

/**
 * An in-memory stand-in for the parts of stripe-node the payments code uses.
 * Retrieving an unknown id fails like Stripe's "No such ..." error. Every
 * call is recorded in `calls` so tests can assert on params and options.
 */

type Opts = { idempotencyKey?: string } | undefined
// Test fixtures are loose partial Stripe objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>

interface Call {
  method: string
  params: unknown
  options: Opts
}

let idSeq = 0
const realStripe = new Stripe('sk_test_fake_for_webhook_signatures')

export class FakeStripe {
  calls: Call[] = []
  private stores = new Map<string, Map<string, { obj: Obj }>>()
  /** Make the next call to `method` fail once with this error. */
  failNext = new Map<string, Error>()

  private store(kind: string) {
    let s = this.stores.get(kind)
    if (!s) {
      s = new Map()
      this.stores.set(kind, s)
    }
    return s
  }

  /** Globally unique ids, like Stripe's (orders are unique on session id). */
  nextId(prefix: string): string {
    idSeq += 1
    return `${prefix}_fake${idSeq}`
  }

  /** Put (or replace) an object. */
  put(kind: string, obj: Obj): Obj {
    this.store(kind).set(obj.id, { obj })
    return obj
  }

  /** Merge fields into a stored object (e.g. a status change). */
  patch(kind: string, id: string, fields: Obj): Obj {
    const entry = this.store(kind).get(id)
    if (!entry) throw new Error(`fake: no ${kind} ${id}`)
    entry.obj = { ...entry.obj, ...fields }
    return entry.obj
  }

  get(kind: string, id: string): Obj | undefined {
    return this.store(kind).get(id)?.obj
  }

  list(kind: string): Obj[] {
    return [...this.store(kind).values()].map((e) => e.obj)
  }

  callsTo(method: string): Call[] {
    return this.calls.filter((c) => c.method === method)
  }

  private record(method: string, params: unknown, options: Opts) {
    this.calls.push({ method, params, options })
    const err = this.failNext.get(method)
    if (err) {
      this.failNext.delete(method)
      throw err
    }
  }

  private retrieve(kind: string, method: string, id: string, params: unknown, options: Opts): Obj {
    this.record(method, params, options)
    const entry = this.store(kind).get(id)
    if (!entry) {
      throw new Error(`No such ${kind}: '${id}'`)
    }
    return structuredClone(entry.obj)
  }

  private create(kind: string, prefix: string, method: string, params: Obj, options: Opts, extra: Obj = {}): Obj {
    this.record(method, params, options)
    const obj = { id: this.nextId(prefix), ...params, ...extra }
    this.put(kind, obj)
    return obj
  }

  customers = {
    create: async (params: Obj, options?: Opts) => this.create('customer', 'cus', 'customers.create', params, options),
  }

  products = {
    create: async (params: Obj, options?: Opts) => this.create('product', 'prod', 'products.create', params, options),
  }

  coupons = {
    create: async (params: Obj, options?: Opts) => this.create('coupon', 'coupon', 'coupons.create', params, options),
  }

  prices = {
    create: async (params: Obj, options?: Opts) => this.create('price', 'price', 'prices.create', params, options),
  }

  checkout = {
    sessions: {
      create: async (params: Obj, options?: Opts) =>
        this.create('session', 'cs', 'checkout.sessions.create', params, options, {
          url: 'https://checkout.stripe.test/pay',
          status: 'open',
        }),
      retrieve: async (id: string, params?: unknown, options?: Opts) =>
        this.retrieve('session', 'checkout.sessions.retrieve', id, params, options),
    },
  }

  billingPortal = {
    configurations: {
      create: async (params: Obj, options?: Opts) =>
        this.create('portal_configuration', 'bpc', 'billingPortal.configurations.create', params, options),
    },
    sessions: {
      create: async (params: Obj, options?: Opts) =>
        this.create('portal_session', 'bps', 'billingPortal.sessions.create', params, options, {
          url: 'https://billing.stripe.test/session',
        }),
    },
  }

  subscriptions = {
    retrieve: async (id: string, params?: unknown, options?: Opts) =>
      this.retrieve('subscription', 'subscriptions.retrieve', id, params, options),
    update: async (id: string, params: Obj, options?: Opts) => {
      this.retrieve('subscription', 'subscriptions.update', id, params, options)
      return this.patch('subscription', id, params)
    },
    cancel: async (id: string, params?: Obj, options?: Opts) => {
      this.retrieve('subscription', 'subscriptions.cancel', id, params, options)
      return this.patch('subscription', id, { status: 'canceled' })
    },
  }

  invoices = {
    retrieve: async (id: string, params?: unknown, options?: Opts) =>
      this.retrieve('invoice', 'invoices.retrieve', id, params, options),
  }

  charges = {
    retrieve: async (id: string, params?: unknown, options?: Opts) =>
      this.retrieve('charge', 'charges.retrieve', id, params, options),
  }

  disputes = {
    retrieve: async (id: string, params?: unknown, options?: Opts) =>
      this.retrieve('dispute', 'disputes.retrieve', id, params, options),
  }

  refunds = {
    create: async (params: Obj, options?: Opts) =>
      this.create('refund', 're', 'refunds.create', params, options, { status: 'pending' }),
    list: async (params?: unknown, options?: Opts) => {
      this.record('refunds.list', params, options)
      return { data: this.listOn('refund'), has_more: false }
    },
  }

  private listOn(kind: string): Obj[] {
    return [...this.store(kind).values()].map((e) => e.obj)
  }

  /** Real signature verification, so webhook tests exercise the SDK. */
  webhooks = realStripe.webhooks

  asStripe(): Stripe {
    return this as unknown as Stripe
  }
}

export function emailOutbox() {
  const sent: EmailMessage[] = []
  return {
    sent,
    sendEmail: async (message: EmailMessage) => {
      sent.push(message)
    },
  }
}

export function makeDeps(db: Db, stripe: FakeStripe, start = new Date('2026-11-20T12:00:00Z')) {
  const outbox = emailOutbox()
  let now = start
  const deps: PaymentDeps = {
    db,
    stripe: stripe.asStripe(),
    sendEmail: outbox.sendEmail,
    now: () => now,
  }
  return {
    deps,
    outbox,
    setNow: (d: Date) => {
      now = d
    },
  }
}

let eventSeq = 0

export function makeEvent(type: string, object: Obj, extra: Obj = {}): Stripe.Event {
  eventSeq += 1
  return {
    id: `evt_test_${eventSeq}_${Math.random().toString(36).slice(2, 8)}`,
    object: 'event',
    api_version: '2026-11-18.endive',
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    data: { object },
    ...extra,
  } as unknown as Stripe.Event
}

export const unix = (d: Date) => Math.floor(d.getTime() / 1000)

/** A subscription object as `subscriptions.retrieve` returns it. */
export function subscriptionObject(args: {
  id: string
  customer: string
  status: string
  periodEnd: Date
  /** Defaults to one interval before periodEnd. */
  periodStart?: Date
  metadata?: Record<string, string>
  priceId?: string
  interval?: 'month' | 'year'
  cancelAtPeriodEnd?: boolean
}): Obj {
  return {
    id: args.id,
    object: 'subscription',
    customer: args.customer,
    status: args.status,
    metadata: args.metadata ?? {},
    cancel_at_period_end: args.cancelAtPeriodEnd ?? false,
    cancel_at: null,
    items: {
      data: [
        {
          id: `si_${args.id}`,
          current_period_start: unix(
            args.periodStart ?? new Date(args.periodEnd.getTime() - (args.interval === 'year' ? 365 : 30) * 86_400_000),
          ),
          current_period_end: unix(args.periodEnd),
          price: {
            id: args.priceId ?? 'price_unknown',
            recurring: { interval: args.interval ?? 'month' },
          },
        },
      ],
    },
  }
}
