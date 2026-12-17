import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { db } from '#/db'
import { checkSetupCode, claimFirstAdmin, hasAdmin, isAdminUser, type ClaimResult } from '#/server/admins'
import { auth } from '#/server/auth'
import { getStripe } from '#/server/payments/stripe'
import { ensureStripeWebhook } from '#/server/payments/stripe-webhook'
import { getSessionUser } from '#/server/session'
import { PLACEHOLDER_SCHOOL_NAME, getSchool, invalidateSchoolCache, siteUrl } from '#/server/school'

/**
 * First-run setup. A fresh deployment has no admin: the setup screen opens
 * with the setup code from the server log, takes an email and a school name,
 * proves the email with a magic link, and the first verified claim becomes
 * the admin (see ../admins).
 */

const code = z.string().trim().max(100).optional()
const schoolName = z.string().trim().min(2, 'Use at least 2 characters.').max(80, 'Use 80 characters or fewer.')
const adminName = z.string().trim().max(200).optional()

export interface SetupState {
  done: boolean
  /** Only meaningful once `done`: where to send a visitor who opens /setup again. */
  isAdmin: boolean
  /** Whether the setup code in the URL is the right one. */
  codeOk: boolean
  /** Empty while the school still has the placeholder name. */
  schoolName: string
  /** Set when the visitor has already followed their link. */
  signedInAs: string | null
}

export const fetchSetupState = createServerFn({ method: 'GET' })
  .validator(z.object({ code }))
  .handler(async ({ data }): Promise<SetupState> => {
    // Another container may have renamed the school since this one cached it.
    invalidateSchoolCache()
    const [school, user, done] = await Promise.all([getSchool(db), getSessionUser(), hasAdmin(db)])

    return {
      done,
      isAdmin: isAdminUser(user),
      codeOk: !done && (await checkSetupCode(db, data.code)),
      schoolName: school.name === PLACEHOLDER_SCHOOL_NAME ? '' : school.name,
      signedInAs: user?.email ?? null,
    }
  })

export type StartSetupResult = { ok: true } | { ok: false; error: 'done' | 'code' | 'send' }

/** Emails the link that finishes setup. The code and the names ride along in the link. */
export const startSetup = createServerFn({ method: 'POST' })
  .validator(z.object({ code, email: z.string().trim().toLowerCase().email(), schoolName, name: adminName }))
  .handler(async ({ data }): Promise<StartSetupResult> => {
    if (await hasAdmin(db)) return { ok: false, error: 'done' }
    if (!(await checkSetupCode(db, data.code))) return { ok: false, error: 'code' }

    const back = new URLSearchParams({
      code: data.code ?? '',
      school: data.schoolName,
      ...(data.name ? { name: data.name } : {}),
    })
    try {
      await auth.api.signInMagicLink({
        body: {
          email: data.email,
          callbackURL: `/setup?${back}`,
          errorCallbackURL: `/setup?${new URLSearchParams({ code: data.code ?? '', error: 'link' })}`,
        },
        headers: getRequest().headers,
      })
    } catch (error) {
      console.error('[setup] could not send the setup link', error)

      return { ok: false, error: 'send' }
    }

    return { ok: true }
  })

/** Called once the visitor is back from their link, signed in. */
export const completeSetup = createServerFn({ method: 'POST' })
  .validator(z.object({ code, schoolName, name: adminName }))
  .handler(async ({ data }): Promise<{ result: ClaimResult | 'signed_out' | 'code' }> => {
    const user = await getSessionUser()
    if (!user) return { result: 'signed_out' }
    if (!(await checkSetupCode(db, data.code))) return { result: (await hasAdmin(db)) ? 'taken' : 'code' }

    const result = await claimFirstAdmin(db, { userId: user.id, schoolName: data.schoolName, name: data.name })
    if (result === 'claimed') await setUpWebhookQuietly()

    return { result }
  })

/**
 * With a Stripe key the server can create its own webhook endpoint, so the
 * admin has nothing to copy across. Setup still succeeds when Stripe refuses:
 * the dashboard then offers the same step as a button.
 */
async function setUpWebhookQuietly(): Promise<void> {
  const stripe = getStripe()
  if (!stripe) return
  try {
    await ensureStripeWebhook(db, stripe, { url: siteUrl('/api/stripe/webhook') })
  } catch (error) {
    console.error('[setup] could not create the Stripe webhook endpoint', error)
  }
}
