import { z } from 'zod'
import { isLocalhostHost, normalizeHost } from './hosts'

/**
 * Server-side environment, validated once at boot. Server-only: never import
 * this from a component or anything that ends up in the client bundle.
 *
 * Everything except BETTER_AUTH_SECRET (in production) is optional. Missing
 * integrations switch off a `features.*` flag so the UI can show a
 * "not configured" state instead of throwing.
 */

// Load .env ourselves (Node 22+) so server code sees it whichever dev server
// or script is in front. No-op when the file does not exist (production).
try {
  process.loadEnvFile()
} catch {
  // no .env file
}

/** Public dev fallback, only accepted while SITE_DOMAIN is a localhost host. */
const DEV_AUTH_SECRET = 'hopwise-dev-secret-change-me-32-chars!'

/** Secrets that have appeared in docs, examples or scripts: never accepted on a real domain. */
const KNOWN_DEV_SECRETS: ReadonlySet<string> = new Set([
  DEV_AUTH_SECRET,
  'dev-secret-dev-secret-dev-secret-123',
  'change-me',
  'changeme',
  'secret',
])

const MIN_SECRET_LENGTH = 32

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined))

const boolish = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true' || v === '1'))

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),

  // Database: Bunny Database injects BUNNY_DATABASE_*; DATABASE_URL is the
  // local/CI fallback.
  BUNNY_DATABASE_URL: optional,
  BUNNY_DATABASE_AUTH_TOKEN: optional,
  DATABASE_URL: optional,
  RUN_MIGRATIONS: boolish(true),
  MIGRATIONS_DIR: optional,

  BETTER_AUTH_SECRET: optional,
  /**
   * Local development only: keeps the latest magic link per address in
   * memory, serves it at /api/dev/last-magic-link and prints it in the
   * logged email. Ignored in production and whenever RESEND_API_KEY is set.
   */
  ENABLE_DEV_MAILBOX: boolish(false),
  /**
   * The host the site is served on (`learn.example.com`), no scheme. Required
   * in production, except on Magic Containers, where it defaults to the CDN
   * endpoint in BUNNYNET_MC_CDN_ENDPOINT.
   */
  SITE_DOMAIN: optional.transform((v) => (v ?? 'localhost:3000').toLowerCase()),

  // Stripe (the educator's own account)
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,

  BUNNY_STREAM_LIBRARY_ID: optional,
  BUNNY_STREAM_API_KEY: optional,
  BUNNY_STREAM_READ_ONLY_API_KEY: optional,
  BUNNY_STREAM_EMBED_TOKEN_KEY: optional,
  BUNNY_STREAM_CDN_HOSTNAME: optional,

  // Bunny Storage (S3-compatible API) + token-auth pull zone
  BUNNY_STORAGE_ZONE: optional,
  BUNNY_STORAGE_PASSWORD: optional,
  /** S3 region code; see storageRegion(). Empty means `de` (Frankfurt). */
  BUNNY_STORAGE_REGION: z
    .string()
    .optional()
    .transform((v, ctx) => {
      const region = storageRegion(v)
      if (region) return region
      ctx.addIssue({
        code: 'custom',
        message: `BUNNY_STORAGE_REGION must be one of ${STORAGE_S3_REGIONS.join(', ')} (the regions with S3 compatibility)`,
      })
      return z.NEVER
    }),
  /**
   * Testing and S3-compatible alternatives only: overrides the derived
   * `https://{region}-s3.storage.bunnycdn.com` endpoint. Must be https unless
   * SITE_DOMAIN is a localhost host (checked in parseEnv).
   */
  BUNNY_STORAGE_S3_ENDPOINT: optional,
  BUNNY_STORAGE_CDN_HOSTNAME: optional,
  BUNNY_CDN_TOKEN_KEY: optional,

  RESEND_API_KEY: optional,
  EMAIL_FROM: z.string().default('Courses <onboarding@resend.dev>'),
})

type Env = z.infer<typeof envSchema>

/** Bunny Storage regions that offer the S3-compatible API (docs: storage/s3). */
const STORAGE_S3_REGIONS = ['de', 'uk', 'ny', 'la', 'sg', 'se', 'jh', 'syd'] as const
type StorageS3Region = (typeof STORAGE_S3_REGIONS)[number]

/**
 * The S3 region for a BUNNY_STORAGE_REGION value, or null when it has no S3
 * endpoint. Empty and the old HTTP API spellings of Frankfurt (`falkenstein`)
 * mean `de`.
 */
function storageRegion(value: string | undefined): StorageS3Region | null {
  const code = (value ?? '').trim().toLowerCase()
  if (!code || code === 'falkenstein') return 'de'
  return (STORAGE_S3_REGIONS as readonly string[]).includes(code) ? (code as StorageS3Region) : null
}

/** Why BUNNY_STORAGE_S3_ENDPOINT cannot be used, or null when it can (or is unset). */
export function storageEndpointProblem(e: Pick<Env, 'BUNNY_STORAGE_S3_ENDPOINT' | 'SITE_DOMAIN'>): string | null {
  if (!e.BUNNY_STORAGE_S3_ENDPOINT) return null
  let url: URL
  try {
    url = new URL(e.BUNNY_STORAGE_S3_ENDPOINT)
  } catch {
    return 'BUNNY_STORAGE_S3_ENDPOINT is not a URL.'
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    return 'BUNNY_STORAGE_S3_ENDPOINT must be an origin only, such as https://de-s3.storage.bunnycdn.com'
  }
  if (url.protocol === 'https:') return null
  if (url.protocol === 'http:' && isLocalhostHost(e.SITE_DOMAIN)) return null
  return 'BUNNY_STORAGE_S3_ENDPOINT must use https (plain http is only accepted while SITE_DOMAIN is a localhost host).'
}

/** Parses an environment (empty values, e.g. from a copied .env.example, count as unset). */
/**
 * The host in Magic Containers' `BUNNYNET_MC_CDN_ENDPOINT` (the app's CDN
 * endpoint), with any scheme, path or default port dropped. Undefined when
 * it is missing or not a hostname.
 */
export function hostFromCdnEndpoint(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined
  const host = normalizeHost(
    value
      .trim()
      .replace(/^[a-z]+:\/\//i, '')
      .replace(/[/?#].*$/, ''),
    'https:',
  )

  return /^[a-z0-9.-]+(:\d{1,5})?$/.test(host) && /[a-z]/.test(host.replace(/:\d+$/, '')) ? host : undefined
}

/** SITE_DOMAIN, or on Magic Containers the app's CDN endpoint when it is not set. */
function siteDomainOf(source: Record<string, string | undefined>): string | undefined {
  return source.SITE_DOMAIN?.trim() || hostFromCdnEndpoint(source.BUNNYNET_MC_CDN_ENDPOINT)
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const given = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''))
  given.SITE_DOMAIN = siteDomainOf(given)
  const result = envSchema.safeParse(given)
  if (!result.success) {
    throw new Error(result.error.issues.map((i) => `${i.path.join('.') || 'environment'}: ${i.message}`).join('; '))
  }
  const endpointProblem = storageEndpointProblem(result.data)
  if (endpointProblem) throw new Error(endpointProblem)
  return result.data
}

/**
 * Why BETTER_AUTH_SECRET cannot be used, or null when it can. On a
 * localhost SITE_DOMAIN anything goes (the dev fallback fills a gap);
 * anywhere else the secret must be set, not a known development value, and
 * at least 32 characters.
 */
export function authSecretProblem(e: Pick<Env, 'BETTER_AUTH_SECRET' | 'SITE_DOMAIN'>): string | null {
  if (isLocalhostHost(e.SITE_DOMAIN)) return null
  const fix = 'Generate one with `openssl rand -base64 32` and set it in the environment before starting the server.'
  if (!e.BETTER_AUTH_SECRET) return `BETTER_AUTH_SECRET is not set. ${fix}`
  if (KNOWN_DEV_SECRETS.has(e.BETTER_AUTH_SECRET)) {
    return `BETTER_AUTH_SECRET is a published development value. ${fix}`
  }
  if (e.BETTER_AUTH_SECRET.length < MIN_SECRET_LENGTH) {
    return `BETTER_AUTH_SECRET is shorter than ${MIN_SECRET_LENGTH} characters. ${fix}`
  }
  return null
}

/**
 * In production the site's host must be known: SITE_DOMAIN, or on Magic
 * Containers the CDN endpoint it provides. The localhost default
 * relaxes the secret and database checks, which only makes sense on a
 * developer's machine.
 */
export function siteDomainProblem(source: Record<string, string | undefined>): string | null {
  if (source.NODE_ENV !== 'production' || siteDomainOf(source)) return null

  return "SITE_DOMAIN is not set. Set it to the host the site is served on: your own domain, or the app's b-cdn.net hostname from its CDN endpoint."
}

/**
 * Why the database settings cannot be used, or null when they can. On a real
 * domain the site needs a database that outlives the container: without one
 * it would fall back to a SQLite file inside the container and lose every
 * sign-up and sale on the next deploy.
 */
export function databaseProblem(
  e: Pick<Env, 'SITE_DOMAIN' | 'BUNNY_DATABASE_URL' | 'BUNNY_DATABASE_AUTH_TOKEN' | 'DATABASE_URL'>,
): string | null {
  if (e.BUNNY_DATABASE_URL && !e.BUNNY_DATABASE_AUTH_TOKEN) {
    return 'BUNNY_DATABASE_URL is set but BUNNY_DATABASE_AUTH_TOKEN is not. Generate a full access token for the database and set it.'
  }
  if (isLocalhostHost(e.SITE_DOMAIN) || e.BUNNY_DATABASE_URL || e.DATABASE_URL) return null

  return 'No database is configured. Set BUNNY_DATABASE_URL and BUNNY_DATABASE_AUTH_TOKEN (Bunny Database), or DATABASE_URL.'
}

/** The dev mailbox needs the explicit flag, a non-production NODE_ENV and no Resend key. */
export function devMailboxAllowed(e: Pick<Env, 'ENABLE_DEV_MAILBOX' | 'NODE_ENV' | 'RESEND_API_KEY'>): boolean {
  return e.ENABLE_DEV_MAILBOX && e.NODE_ENV !== 'production' && !e.RESEND_API_KEY
}

/**
 * Unsigned player embeds are only acceptable on a developer's own machine.
 * Everywhere else Stream playback needs BUNNY_STREAM_EMBED_TOKEN_KEY.
 */
export function streamPlaybackAllowed(
  e: Pick<
    Env,
    'NODE_ENV' | 'SITE_DOMAIN' | 'BUNNY_STREAM_LIBRARY_ID' | 'BUNNY_STREAM_API_KEY' | 'BUNNY_STREAM_EMBED_TOKEN_KEY'
  >,
): { allowed: boolean; signed: boolean } {
  if (!e.BUNNY_STREAM_LIBRARY_ID || !e.BUNNY_STREAM_API_KEY) return { allowed: false, signed: false }
  if (e.BUNNY_STREAM_EMBED_TOKEN_KEY) return { allowed: true, signed: true }
  const localDev = e.NODE_ENV !== 'production' && isLocalhostHost(e.SITE_DOMAIN)
  return { allowed: localDev, signed: false }
}

/** Configuration that boots but is probably wrong. Logged once at startup. */
export function startupWarnings(e: Env): string[] {
  const warnings: string[] = []
  if (e.NODE_ENV === 'production' && isLocalhostHost(e.SITE_DOMAIN)) {
    warnings.push(
      `SITE_DOMAIN is ${e.SITE_DOMAIN} in production: sign-in links and webhooks will point there. Set it to the host the site is served on.`,
    )
  }
  if (e.BUNNY_STREAM_LIBRARY_ID && e.BUNNY_STREAM_API_KEY && !e.BUNNY_STREAM_EMBED_TOKEN_KEY) {
    warnings.push(
      streamPlaybackAllowed(e).allowed
        ? 'BUNNY_STREAM_EMBED_TOKEN_KEY is not set: player embeds are unsigned. This is only allowed on localhost; set the key and turn on embed view token authentication before deploying.'
        : 'BUNNY_STREAM_EMBED_TOKEN_KEY is not set, so lesson video playback is switched off. Set it and turn on embed view token authentication and CDN token authentication on the Stream library.',
    )
  }
  if (e.BUNNY_STORAGE_CDN_HOSTNAME) {
    const cdn = normalizeHost(e.BUNNY_STORAGE_CDN_HOSTNAME).replace(/:\d+$/, '')
    const root = normalizeHost(e.SITE_DOMAIN).replace(/:\d+$/, '')
    if (cdn === root || cdn.endsWith(`.${root}`)) {
      warnings.push(
        `BUNNY_STORAGE_CDN_HOSTNAME (${cdn}) is on SITE_DOMAIN. Serve uploaded files from a host outside ${root} (for example the pull zone's b-cdn.net hostname), so uploaded files never share a site with the app.`,
      )
    }
  }
  if (e.BUNNY_STORAGE_S3_ENDPOINT) {
    warnings.push(
      `BUNNY_STORAGE_S3_ENDPOINT is set: uploads and storage requests go to ${e.BUNNY_STORAGE_S3_ENDPOINT} instead of Bunny Storage. This is meant for testing.`,
    )
  }
  if (e.ENABLE_DEV_MAILBOX && !devMailboxAllowed(e)) {
    warnings.push('ENABLE_DEV_MAILBOX is ignored because NODE_ENV is production or RESEND_API_KEY is set.')
  }
  return warnings
}

export const env: Env = parseEnv(process.env)

const bootProblem = siteDomainProblem(process.env) ?? authSecretProblem(env) ?? databaseProblem(env)
if (bootProblem) throw new Error(bootProblem)

/** The secret every auth instance derives its own from (see src/server/auth.ts). */
export const authSecret: string = env.BETTER_AUTH_SECRET ?? DEV_AUTH_SECRET

export const devMailboxEnabled = devMailboxAllowed(env)

/** libSQL connection settings, in the order Bunny, generic, local file. */
export const database = {
  url: env.BUNNY_DATABASE_URL ?? env.DATABASE_URL ?? 'file:./local.db',
  authToken: env.BUNNY_DATABASE_URL ? env.BUNNY_DATABASE_AUTH_TOKEN : undefined,
}

/**
 * Which integrations are configured. UIs read these (via a server function)
 * to show "not configured" states rather than failing.
 */
export const features = {
  stripe: Boolean(env.STRIPE_SECRET_KEY),
  stream: Boolean(env.BUNNY_STREAM_LIBRARY_ID && env.BUNNY_STREAM_API_KEY),
  /** Lessons can play: Stream plus signed embeds (unsigned only on localhost in development). */
  streamPlayback: streamPlaybackAllowed(env).allowed,
  streamWebhooks: Boolean(env.BUNNY_STREAM_LIBRARY_ID && env.BUNNY_STREAM_READ_ONLY_API_KEY),
  storage: Boolean(
    env.BUNNY_STORAGE_ZONE && env.BUNNY_STORAGE_PASSWORD && env.BUNNY_STORAGE_CDN_HOSTNAME && env.BUNNY_CDN_TOKEN_KEY,
  ),
  email: Boolean(env.RESEND_API_KEY),
} as const
