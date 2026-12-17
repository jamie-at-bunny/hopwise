import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { betterAuth } from 'better-auth'
import { magicLink } from 'better-auth/plugins/magic-link'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { db, type Db } from '#/db'
import * as schema from '#/db/schema'
import { authSecret } from '#/lib/env'
import { hasAdmin } from './admins'
import { fromWithName, rememberMagicLink, renderEmail, sendEmail } from './email'
import { MAGIC_LINK_LIMIT, consumeRateLimit, hashedKey } from './rate-limit'
import { getSchool, siteUrl } from './school'

/**
 * Admins and students sign in the same way; `user.role` tells them apart
 * (see ./admins).
 */

const MAGIC_LINK_TTL_SECONDS = 15 * 60

interface AuthDeps {
  db: Db
  baseURL: string
  secret: string
  /** Sends (or logs) the sign-in email. Not called when the address is over its limit. */
  sendMagicLink: (email: string, url: string) => Promise<void>
  /** Better Auth's own per-IP limits. Default: Better Auth's (on in production only). */
  rateLimitEnabled?: boolean
}

export function createAuth(deps: AuthDeps) {
  return betterAuth({
    appName: 'Hopwise',
    baseURL: deps.baseURL,
    secret: deps.secret,
    database: drizzleAdapter(deps.db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: false },
    user: {
      // On the session user. `input: false`: nobody can set it while signing in.
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'student', input: false },
      },
    },
    // Shared by every container through the database (the `rate_limit`
    // table). Keyed on the visitor IP Bunny's CDN puts in X-Real-IP.
    rateLimit: {
      storage: 'database',
      ...(deps.rateLimitEnabled === undefined ? {} : { enabled: deps.rateLimitEnabled }),
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ['x-real-ip'] },
      // Better Auth skips the origin and callback URL checks when NODE_ENV is
      // test; keep them on everywhere so tests run what production runs.
      disableOriginCheck: false,
    },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_TTL_SECONDS,
        storeToken: 'hashed',
        sendMagicLink: async ({ email, url }) => {
          // Per address, across every container. Over the limit the
          // response is the same (no enumeration); the email is just not sent.
          const limit = await consumeRateLimit(deps.db, hashedKey('magic-link', email), MAGIC_LINK_LIMIT)
          if (!limit.allowed) {
            console.warn(`[auth] sign-in link not sent: address over ${MAGIC_LINK_LIMIT.max} links an hour`)
            return
          }
          await deps.sendMagicLink(email, url)
        },
      }),
      // Must stay last: copies Set-Cookie onto TanStack Start's response.
      tanstackStartCookies(),
    ],
  })
}

export type Auth = ReturnType<typeof createAuth>
type AuthSession = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>
export type SessionUser = AuthSession['user']

async function sendMagicLinkEmail(email: string, url: string) {
  const school = await getSchool(db)
  // Before setup the school still has its placeholder name.
  const brandName = (await hasAdmin(db)) ? school.name : 'your course site'
  const { html, text } = renderEmail({
    brandName,
    brandColor: school.brandColor,
    heading: `Sign in to ${brandName}`,
    body: ['Click the button below to sign in and get back to your courses.'],
    cta: { label: 'Sign in', url },
    footnote: "The link works once and expires in 15 minutes. If you didn't ask for it, you can ignore this email.",
  })
  rememberMagicLink(email, url)
  await sendEmail({
    to: email,
    subject: `Your sign-in link for ${brandName}`,
    html,
    text,
    from: fromWithName(brandName),
    secrets: [url],
  })
}

const globalForAuth = globalThis as unknown as { __hopwiseAuth?: Auth }
globalForAuth.__hopwiseAuth ??= createAuth({
  db,
  baseURL: siteUrl('/').replace(/\/$/, ''),
  secret: authSecret,
  sendMagicLink: sendMagicLinkEmail,
})
export const auth: Auth = globalForAuth.__hopwiseAuth

export async function getSessionForRequest(request: Request): Promise<AuthSession | null> {
  return auth.api.getSession({ headers: request.headers })
}

export function handleAuthRequest(request: Request): Promise<Response> {
  return auth.handler(request)
}
