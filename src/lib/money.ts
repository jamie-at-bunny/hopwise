/**
 * Money is always integer minor units (pence) plus a lowercase ISO currency.
 */

const formatters = new Map<string, Intl.NumberFormat>()

function formatterFor(currency: string, fractionDigits: number) {
  const key = `${currency}:${fractionDigits}`
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    })
    formatters.set(key, f)
  }
  return f
}

/** Currencies without minor units (amounts are already whole units). */
const ZERO_DECIMAL = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
])

export function minorUnitDigits(currency: string): number {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? 0 : 2
}

/**
 * `formatMoney(4900, 'gbp')` -> `£49`, `formatMoney(4655, 'gbp')` -> `£46.55`.
 * Whole amounts drop the decimals, as in the designs.
 */
export function formatMoney(amount: number, currency: string): string {
  const digits = minorUnitDigits(currency)
  const major = amount / 10 ** digits
  const whole = Number.isInteger(major)
  return formatterFor(currency, whole ? 0 : digits).format(major)
}

/** `gbp` -> `£`, falling back to the code (`CHF`) when there is no symbol. */
export function currencySymbol(currency: string): string {
  const code = currency.toUpperCase()
  const parts = new Intl.NumberFormat('en-GB', { style: 'currency', currency: code }).formatToParts(0)

  return parts.find((p) => p.type === 'currency')?.value ?? code
}

/** The text for a price field: `4900` -> `49`, `4655` -> `46.55`. */
export function moneyInputValue(amount: number, currency: string): string {
  const digits = minorUnitDigits(currency)
  const major = amount / 10 ** digits

  return Number.isInteger(major) ? String(major) : major.toFixed(digits)
}

/**
 * Parse a user-entered major amount ("49", "46.55", "£12") to minor units.
 * Zero-decimal currencies (JPY and friends) take whole amounts only: "1200"
 * is fine, "1200.5" is null rather than silently rounded.
 */
export function parseMoneyInput(input: string, currency: string): number | null {
  const cleaned = input.replace(/[^0-9.]/g, '')
  const digits = minorUnitDigits(currency)
  const pattern = digits === 0 ? /^\d+$/ : /^\d+(\.\d{0,2})?$/
  if (cleaned === '' || !pattern.test(cleaned)) return null
  return Math.round(Number(cleaned) * 10 ** digits)
}

/**
 * Smallest charge Stripe accepts per currency, in minor units, for the
 * currencies a school can pick (Settings), from Stripe's minimum charge
 * amounts table. ZAR is not in that table; R10 is about US$0.50. Stripe
 * also checks the amount after conversion to the creator's settlement
 * currency, so a price close to the minimum in a currency other than the
 * creator's own can still be refused at checkout.
 */
const MINIMUM_CHARGE: Readonly<Record<string, number>> = {
  gbp: 30,
  eur: 50,
  usd: 50,
  cad: 50,
  aud: 50,
  nzd: 50,
  chf: 50,
  sek: 300,
  nok: 300,
  dkk: 250,
  pln: 200,
  czk: 1500,
  sgd: 50,
  hkd: 400,
  jpy: 50,
  inr: 50,
  brl: 50,
  mxn: 1000,
  zar: 1000,
}

/** Stripe's minimum for a currency (50 minor units, or 50 whole units when zero-decimal, if unlisted). */
export function minimumChargeAmount(currency: string): number {
  return MINIMUM_CHARGE[currency.toLowerCase()] ?? 50
}

/** Smallest All access price: Stripe's minimum, and never under one whole unit (£1, ¥1). */
export function minimumPlanAmount(currency: string): number {
  return Math.max(minimumChargeAmount(currency), 10 ** minorUnitDigits(currency))
}
