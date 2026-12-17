import { desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { DbOrTx } from '#/db'
import {
  DISCOUNT_KINDS,
  courses,
  discountCodes,
  discountRedemptions,
  type CheckoutKind,
  type DiscountCode,
  type School,
} from '#/db/schema'
import { createId } from '#/lib/id'
import { formatMoney, minimumChargeAmount } from '#/lib/money'
import { PaymentError } from './deps'
import type { StripeClient } from './stripe'

/**
 * Codes go in before Stripe, not in Stripe's own promotion code box, so the
 * rules here (scope, limits, expiry, currency) are checked before anyone pays.
 * The webhook records each paid use (`recordRedemption`); that count is what
 * a redemption limit is checked against.
 */

const DISCOUNT_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/

/** "  spring20 " -> "SPRING20". */
function normalizeDiscountCode(input: string): string {
  return input.trim().toUpperCase()
}

/** "20% off", "£10 off". */
export function discountLabel(code: Pick<DiscountCode, 'kind' | 'percentOff' | 'amountOff' | 'currency'>): string {
  return code.kind === 'percent'
    ? `${code.percentOff ?? 0}% off`
    : `${formatMoney(code.amountOff ?? 0, code.currency)} off`
}

const discountFormSchema = z.object({
  code: z
    .string()
    .transform(normalizeDiscountCode)
    .refine((v) => DISCOUNT_CODE_PATTERN.test(v), 'Use 3 to 32 letters and numbers, with no spaces.'),
  kind: z.enum(DISCOUNT_KINDS),
  /** Whole percent for `percent`, minor units for `amount`. */
  value: z.number().int(),
  /** `all`, `all_access`, or a course id. */
  appliesTo: z.string().min(1).max(64),
  maxRedemptions: z.number().int().min(1, 'Use 1 or more.').max(1_000_000).nullable().optional(),
  /** Epoch ms. The code works up to this moment. */
  expiresAt: z.number().int().nullable().optional(),
})
export type DiscountFormErrors = Partial<
  Record<'code' | 'value' | 'appliesTo' | 'maxRedemptions' | 'expiresAt' | 'form', string>
>

type CreateDiscountResult = { ok: true; code: DiscountCode } | { ok: false; errors: DiscountFormErrors }

export async function createDiscountCode(
  db: DbOrTx,
  school: Pick<School, 'currency'>,
  input: unknown,
  now: Date = new Date(),
): Promise<CreateDiscountResult> {
  const parsed = discountFormSchema.safeParse(input)
  if (!parsed.success) {
    const errors: DiscountFormErrors = {}
    for (const issue of parsed.error.issues) {
      const field = issue.path[0]
      const key =
        field === 'code' ||
        field === 'value' ||
        field === 'appliesTo' ||
        field === 'maxRedemptions' ||
        field === 'expiresAt'
          ? field
          : 'form'
      errors[key] ??= key === 'form' || key === 'value' ? 'Check the form and try again.' : issue.message
    }
    return { ok: false, errors }
  }
  const data = parsed.data
  if (data.kind === 'percent' && (data.value < 1 || data.value > 99)) {
    return { ok: false, errors: { value: 'Use a whole number from 1 to 99.' } }
  }
  if (data.kind === 'amount' && (data.value < 1 || data.value > 100_000_000)) {
    return { ok: false, errors: { value: 'Enter an amount above zero.' } }
  }
  if (data.expiresAt != null && data.expiresAt <= now.getTime()) {
    return { ok: false, errors: { expiresAt: 'Pick a date in the future.' } }
  }

  let scope: DiscountCode['scope'] = 'all'
  let courseId: string | null = null
  if (data.appliesTo === 'all_access') {
    scope = 'all_access'
  } else if (data.appliesTo !== 'all') {
    const [course] = await db.select({ id: courses.id }).from(courses).where(eq(courses.id, data.appliesTo)).limit(1)
    if (!course) return { ok: false, errors: { appliesTo: 'Pick a course from the list.' } }
    scope = 'course'
    courseId = course.id
  }

  const [row] = await db
    .insert(discountCodes)
    .values({
      id: createId(),
      code: data.code,
      kind: data.kind,
      percentOff: data.kind === 'percent' ? data.value : null,
      amountOff: data.kind === 'amount' ? data.value : null,
      currency: school.currency,
      scope,
      courseId,
      maxRedemptions: data.maxRedemptions ?? null,
      expiresAt: data.expiresAt != null ? new Date(data.expiresAt) : null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning()
  if (!row) return { ok: false, errors: { code: 'You already have a code with this name.' } }
  return { ok: true, code: row }
}

export async function setDiscountCodeActive(db: DbOrTx, input: { id: string; active: boolean }): Promise<boolean> {
  const rows = await db
    .update(discountCodes)
    .set({ active: input.active })
    .where(eq(discountCodes.id, input.id))
    .returning({ id: discountCodes.id })
  return rows.length > 0
}

/**
 * Deletes a code. Past uses stay in `discount_redemptions` (with the code's
 * text), and sales already made with it are untouched.
 */
export async function deleteDiscountCode(db: DbOrTx, id: string): Promise<boolean> {
  const rows = await db.delete(discountCodes).where(eq(discountCodes.id, id)).returning({ id: discountCodes.id })
  return rows.length > 0
}

export type DiscountStatus = 'active' | 'off' | 'expired' | 'used_up'

export interface DiscountCodeRow {
  id: string
  code: string
  label: string
  scope: DiscountCode['scope']
  /** "Everything", "All access", or the course title. */
  appliesToLabel: string
  /**
   * Storefront path that opens with the code filled in, e.g.
   * `/courses/video-with-bunny-stream?code=SPRING20`. Null for a code that works on
   * everything: there is no single page to send people to.
   */
  sharePath: string | null
  redemptions: number
  maxRedemptions: number | null
  /** Total taken off across every use, in `currency`. */
  amountDiscounted: number
  currency: string
  expiresAt: Date | null
  active: boolean
  status: DiscountStatus
  createdAt: Date
}

function statusOf(
  code: Pick<DiscountCode, 'active' | 'expiresAt' | 'maxRedemptions'>,
  redemptions: number,
  now: Date,
): DiscountStatus {
  if (!code.active) return 'off'
  if (code.expiresAt && code.expiresAt.getTime() <= now.getTime()) return 'expired'
  if (code.maxRedemptions != null && redemptions >= code.maxRedemptions) return 'used_up'
  return 'active'
}

export async function listDiscountCodes(db: DbOrTx, now: Date = new Date()): Promise<DiscountCodeRow[]> {
  const uses = db
    .select({
      discountCodeId: discountRedemptions.discountCodeId,
      n: sql<number>`count(*)`.as('n'),
      total: sql<number>`coalesce(sum(${discountRedemptions.amountDiscounted}), 0)`.as('total'),
    })
    .from(discountRedemptions)
    .groupBy(discountRedemptions.discountCodeId)
    .as('uses')
  const rows = await db
    .select({ code: discountCodes, courseTitle: courses.title, courseSlug: courses.slug, n: uses.n, total: uses.total })
    .from(discountCodes)
    .leftJoin(courses, eq(courses.id, discountCodes.courseId))
    .leftJoin(uses, eq(uses.discountCodeId, discountCodes.id))
    .orderBy(desc(discountCodes.createdAt), desc(discountCodes.id))
  return rows.map(({ code, courseTitle, courseSlug, n, total }) => {
    const redemptions = Number(n ?? 0)
    return {
      id: code.id,
      code: code.code,
      label: discountLabel(code),
      scope: code.scope,
      appliesToLabel:
        code.scope === 'all' ? 'Everything' : code.scope === 'all_access' ? 'All access' : (courseTitle ?? 'A course'),
      sharePath:
        code.scope === 'course' && courseSlug
          ? `/courses/${courseSlug}?code=${encodeURIComponent(code.code)}`
          : code.scope === 'all_access'
            ? `/all-access?code=${encodeURIComponent(code.code)}`
            : null,
      redemptions,
      maxRedemptions: code.maxRedemptions,
      amountDiscounted: Number(total ?? 0),
      currency: code.currency,
      expiresAt: code.expiresAt,
      active: code.active,
      status: statusOf(code, redemptions, now),
      createdAt: code.createdAt,
    }
  })
}

export interface DiscountTarget {
  kind: CheckoutKind
  /** Course id or plan id. */
  id: string
  amount: number
  currency: string
}

interface AppliedDiscount {
  row: DiscountCode
  /** Taken off the price, in minor units. */
  discountAmount: number
  /** What the buyer pays (the first payment, for a plan). */
  finalAmount: number
}

const INVALID = 'That code is not valid here. Check it and try again.'

/**
 * Throws a PaymentError with a message for the buyer. A wrong code and a
 * code that is turned off read the same.
 */
export async function resolveDiscount(
  db: DbOrTx,
  args: { code: string; target: DiscountTarget; now?: Date },
): Promise<AppliedDiscount> {
  const now = args.now ?? new Date()
  const { target } = args
  const code = normalizeDiscountCode(args.code)
  if (!DISCOUNT_CODE_PATTERN.test(code)) throw new PaymentError(INVALID)
  const [row] = await db.select().from(discountCodes).where(eq(discountCodes.code, code)).limit(1)
  if (!row?.active) throw new PaymentError(INVALID)
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
    throw new PaymentError('That code has expired.')
  }
  const fits =
    row.scope === 'all' ||
    (row.scope === 'course' && target.kind === 'course' && row.courseId === target.id) ||
    (row.scope === 'all_access' && target.kind === 'plan')
  if (!fits) {
    throw new PaymentError(
      target.kind === 'plan' ? 'That code does not work for All access.' : 'That code does not work for this course.',
    )
  }
  if (row.maxRedemptions != null) {
    const [used] = await db
      .select({ n: sql<number>`count(*)` })
      .from(discountRedemptions)
      .where(eq(discountRedemptions.discountCodeId, row.id))
    if (Number(used?.n ?? 0) >= row.maxRedemptions) {
      throw new PaymentError('That code has been used up.')
    }
  }
  let discountAmount: number
  if (row.kind === 'percent') {
    discountAmount = Math.round((target.amount * (row.percentOff ?? 0)) / 100)
  } else {
    if (row.currency !== target.currency) throw new PaymentError(INVALID)
    discountAmount = row.amountOff ?? 0
  }
  const finalAmount = target.amount - discountAmount
  // Stripe refuses very small charges, and a free checkout grants nothing.
  if (discountAmount <= 0 || finalAmount < minimumChargeAmount(target.currency)) {
    throw new PaymentError('That code takes off more than this price allows, so it cannot be used here.')
  }
  return { row, discountAmount, finalAmount }
}

export async function ensureCoupon(
  deps: { db: DbOrTx; stripe: StripeClient },
  args: { row: DiscountCode },
): Promise<string> {
  const { row } = args
  if (row.stripeCouponId) return row.stripeCouponId
  const coupon = await deps.stripe.coupons.create(
    {
      name: row.code,
      // One payment: the whole of a course, the first invoice of a subscription.
      duration: 'once',
      ...(row.kind === 'percent'
        ? { percent_off: row.percentOff ?? 0 }
        : { amount_off: row.amountOff ?? 0, currency: row.currency }),
      metadata: { discountCodeId: row.id },
    },
    { idempotencyKey: `hopwise-coupon-${row.id}` },
  )
  await deps.db.update(discountCodes).set({ stripeCouponId: coupon.id }).where(eq(discountCodes.id, row.id))
  return coupon.id
}

/**
 * Safe to call again for the same session. Returns the code's text, or null
 * when the session carried no known code.
 */
export async function recordRedemption(
  db: DbOrTx,
  args: {
    discountCodeId: string | null | undefined
    userId: string
    kind: CheckoutKind
    targetId: string
    sessionId: string
    amountDiscounted: number
    currency: string
    now: Date
  },
): Promise<string | null> {
  if (!args.discountCodeId) return null
  const [row] = await db
    .select({ id: discountCodes.id, code: discountCodes.code })
    .from(discountCodes)
    .where(eq(discountCodes.id, args.discountCodeId))
    .limit(1)
  if (!row) return null
  await db
    .insert(discountRedemptions)
    .values({
      id: createId(),
      discountCodeId: row.id,
      code: row.code,
      userId: args.userId,
      kind: args.kind,
      targetId: args.targetId,
      stripeCheckoutSessionId: args.sessionId,
      amountDiscounted: Math.max(0, args.amountDiscounted),
      currency: args.currency,
      createdAt: args.now,
    })
    .onConflictDoNothing()
  return row.code
}
