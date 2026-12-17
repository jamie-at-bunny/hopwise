import { createServerFn } from '@tanstack/react-start'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db'
import { user } from '#/db/schema'
import { requireAdmin, type CurrentUser } from '#/server/session'
import { invalidateSchoolCache } from '#/server/school'
import { CURRENCY_CODES, SCHOOL_CURRENCIES, changeCurrency, currencyLock, type CurrencyLock } from './currency'

/** Every handler starts with requireAdmin(). */

interface SettingsPageData {
  user: CurrentUser
  school: { name: string; currency: string }
  currencies: ReadonlyArray<{ code: string; label: string }>
  currencyLock: CurrencyLock
}

export const fetchSettingsPage = createServerFn({ method: 'GET' }).handler(async (): Promise<SettingsPageData> => {
  const { user: viewer, school } = await requireAdmin()
  const lock = await currencyLock(db)
  const known = SCHOOL_CURRENCIES.some((c) => c.code === school.currency)
  return {
    user: viewer,
    school: { name: school.name, currency: school.currency },
    currencies: known
      ? SCHOOL_CURRENCIES
      : [...SCHOOL_CURRENCIES, { code: school.currency, label: school.currency.toUpperCase() }],
    currencyLock: lock,
  }
})

export const updateAccountName = createServerFn({ method: 'POST' })
  .validator(z.object({ name: z.string().max(200) }))
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { user: viewer } = await requireAdmin()
    const name = data.name.trim()
    if (name.length < 1) return { ok: false, error: 'Enter your name.' }
    if (name.length > 80) return { ok: false, error: 'Use 80 characters or fewer.' }
    await db.update(user).set({ name }).where(eq(user.id, viewer.id))
    return { ok: true }
  })

export const updateSchoolCurrency = createServerFn({ method: 'POST' })
  .validator(z.object({ currency: z.string().max(10) }))
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { school } = await requireAdmin()
    const parsed = z.enum(CURRENCY_CODES).safeParse(data.currency)
    if (!parsed.success) return { ok: false, error: 'Choose a currency from the list.' }
    const result = await changeCurrency(db, school, parsed.data)
    if (!result.ok) return result
    if (result.changed) invalidateSchoolCache()
    return { ok: true }
  })
