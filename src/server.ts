import handler, { createServerEntry } from '@tanstack/react-start/server-entry'
import { db } from '#/db'
import { runMigrations } from '#/db/migrate'
import { env } from '#/lib/env'
import { announceSetupLink } from '#/server/admins'

/**
 * Custom server entry. Every request passes through here exactly once.
 *
 * 1. Request host normalisation. Bunny's CDN sends the visitor hostname in
 *    `CDN-Host` (it does not send X-Forwarded-Host), and `Host` is the
 *    visitor host only while the pull zone's Forward Host Header is on.
 *    So:
 *      visitor host = CDN-Host ?? X-Forwarded-Host ?? Host
 *      protocol     = X-Forwarded-Proto ?? the URL's protocol
 *    and the Request is rebuilt with that URL and Host header, so everything
 *    downstream (CSRF checks, Better Auth, `getRequest().url`) sees the real
 *    origin.
 * 2. `Cache-Control: private, no-store` on every non-asset response without
 *    an explicit cache header: the Magic Containers CDN endpoint caches like
 *    any pull zone, and pages here are per-user.
 * 3. Migrations run once at startup (skip with RUN_MIGRATIONS=false); requests
 *    wait for them. Until the site has an admin, the setup link is then
 *    printed to the log.
 */

const globalForBoot = globalThis as unknown as { __hopwiseMigrations?: Promise<void> }

function migrateOnce(): Promise<void> {
  if (!env.RUN_MIGRATIONS) return Promise.resolve()
  globalForBoot.__hopwiseMigrations ??= runMigrations(db, env.MIGRATIONS_DIR).catch((error: unknown) => {
    console.error('Database migrations failed', error)
    globalForBoot.__hopwiseMigrations = undefined
    throw error
  })
  return globalForBoot.__hopwiseMigrations
}

// Start straight away rather than on the first request.
migrateOnce()
  .then(() => announceSetupLink(db))
  .catch(() => {})

const HOST_PATTERN = /^[a-z0-9.-]+(?::\d{1,5})?$/i

function firstValue(value: string | null): string | null {
  const first = value?.split(',')[0]?.trim()
  return first ? first : null
}

export function normalizeRequest(request: Request): Request {
  const url = new URL(request.url)
  const headers = request.headers
  const host =
    firstValue(headers.get('cdn-host')) ??
    firstValue(headers.get('x-forwarded-host')) ??
    firstValue(headers.get('host')) ??
    url.host
  const proto = firstValue(headers.get('x-forwarded-proto'))?.toLowerCase()
  const protocol = proto === 'https' || proto === 'http' ? `${proto}:` : url.protocol

  if (!HOST_PATTERN.test(host)) return request
  if (host.toLowerCase() === url.host && protocol === url.protocol) {
    if (headers.get('host')?.toLowerCase() === url.host) return request
  }

  const next = new URL(url.pathname + url.search, `${protocol}//${host}`)
  const nextHeaders = new Headers(headers)
  nextHeaders.set('host', next.host)
  nextHeaders.set('x-forwarded-host', next.host)
  nextHeaders.set('x-forwarded-proto', protocol.slice(0, -1))

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  return new Request(next, {
    method: request.method,
    headers: nextHeaders,
    body: hasBody ? request.body : undefined,
    signal: request.signal,
    redirect: request.redirect,
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit)
}

const ASSET_PATH =
  /^\/(?:assets|_build|@|node_modules|src)\/|\.(?:js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|txt|json)$/i

/**
 * Response headers set on every page, API and server-function response (not
 * static assets). The site runs its own bundled scripts and inline styles,
 * so `script-src`/`style-src` keep `'unsafe-inline'`; the value is in
 * `frame-ancestors 'none'` (the dashboard and storefront cannot be framed),
 * `object-src 'none'` and `base-uri 'self'`. Images come from Bunny pull
 * zones whose hostnames are configurable, so `img-src` allows any https
 * host; the only third-party frame is the Bunny Stream player.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' https: data:",
  "font-src 'self' https://fonts.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "script-src 'self' 'unsafe-inline'",
  'frame-src https://player.mediadelivery.net',
  "connect-src 'self'",
  "form-action 'self'",
].join('; ')

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['content-security-policy', CONTENT_SECURITY_POLICY],
  ['x-frame-options', 'DENY'],
  ['x-content-type-options', 'nosniff'],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
  ['strict-transport-security', 'max-age=63072000; includeSubDomains'],
]

function harden(response: Response, pathname: string): Response {
  if (ASSET_PATH.test(pathname)) return response
  const needsNoStore = !response.headers.has('cache-control')
  const apply = (headers: Headers) => {
    for (const [name, value] of SECURITY_HEADERS) if (!headers.has(name)) headers.set(name, value)
    if (needsNoStore) headers.set('cache-control', 'private, no-store')
  }
  try {
    apply(response.headers)
    return response
  } catch {
    // Immutable headers (e.g. Response.redirect): copy into a new Response.
    const copy = new Response(response.body, response)
    apply(copy.headers)
    return copy
  }
}

export default createServerEntry({
  async fetch(request, opts) {
    try {
      await migrateOnce()
    } catch {
      return new Response('Service unavailable: database migrations failed', {
        status: 503,
        headers: { 'cache-control': 'no-store' },
      })
    }
    const normalized = normalizeRequest(request)
    const response = await handler.fetch(normalized, opts)
    return harden(response, new URL(normalized.url).pathname)
  },
})
