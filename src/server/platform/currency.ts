import { eq, gt, sql } from 'drizzle-orm'
import type { Db } from '#/db'
import { courses, plans, school as schoolTable, type School } from '#/db/schema'
import { SCHOOL_ID } from '#/server/school'

/**
 * Stripe presentment currencies offered for a school. A focused list of the
 * markets creators sell in; all are supported by Stripe Checkout.
 */
export const SCHOOL_CURRENCIES = [
  { code: 'gbp', label: 'British pound (GBP)' },
  { code: 'eur', label: 'Euro (EUR)' },
  { code: 'usd', label: 'US dollar (USD)' },
  { code: 'cad', label: 'Canadian dollar (CAD)' },
  { code: 'aud', label: 'Australian dollar (AUD)' },
  { code: 'nzd', label: 'New Zealand dollar (NZD)' },
  { code: 'chf', label: 'Swiss franc (CHF)' },
  { code: 'sek', label: 'Swedish krona (SEK)' },
  { code: 'nok', label: 'Norwegian krone (NOK)' },
  { code: 'dkk', label: 'Danish krone (DKK)' },
  { code: 'pln', label: 'Polish zloty (PLN)' },
  { code: 'czk', label: 'Czech koruna (CZK)' },
  { code: 'sgd', label: 'Singapore dollar (SGD)' },
  { code: 'hkd', label: 'Hong Kong dollar (HKD)' },
  { code: 'jpy', label: 'Japanese yen (JPY)' },
  { code: 'inr', label: 'Indian rupee (INR)' },
  { code: 'brl', label: 'Brazilian real (BRL)' },
  { code: 'mxn', label: 'Mexican peso (MXN)' },
  { code: 'zar', label: 'South African rand (ZAR)' },
] as const

type SchoolCurrency = (typeof SCHOOL_CURRENCIES)[number]['code']

export const CURRENCY_CODES = SCHOOL_CURRENCIES.map((c) => c.code) as [SchoolCurrency, ...SchoolCurrency[]]

export interface CurrencyLock {
  locked: boolean
  paidCourses: number
  plans: number
}

/**
 * Prices are stored in the school currency, so once anything has a price
 * (a paid course or a subscription plan) the currency is fixed.
 */
export async function currencyLock(db: Db): Promise<CurrencyLock> {
  const [paid] = await db.select({ n: sql<number>`count(*)` }).from(courses).where(gt(courses.priceAmount, 0))
  const [plan] = await db.select({ n: sql<number>`count(*)` }).from(plans)
  const paidCourses = Number(paid?.n ?? 0)
  const planCount = Number(plan?.n ?? 0)
  return { locked: paidCourses > 0 || planCount > 0, paidCourses, plans: planCount }
}

type CurrencyChange = { ok: true; changed: boolean } | { ok: false; error: string }

export async function changeCurrency(
  db: Db,
  school: Pick<School, 'currency'>,
  currency: SchoolCurrency,
): Promise<CurrencyChange> {
  if (currency === school.currency) return { ok: true, changed: false }
  const lock = await currencyLock(db)
  if (lock.locked) {
    return {
      ok: false,
      error:
        'The currency cannot change once a course has a price or a subscription plan exists, because those prices are in the current currency.',
    }
  }
  // Free courses carry a currency too; keep them in step.
  await db.batch([
    db.update(schoolTable).set({ currency }).where(eq(schoolTable.id, SCHOOL_ID)),
    db.update(courses).set({ currency }),
  ])
  return { ok: true, changed: true }
}
