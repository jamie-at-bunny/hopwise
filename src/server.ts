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

function withNoStore(response: Response, pathname: string): Response {
  if (response.headers.has('cache-control') || ASSET_PATH.test(pathname)) return response
  try {
    response.headers.set('cache-control', 'private, no-store')
    return response
  } catch {
    // Immutable headers (e.g. Response.redirect): copy into a new Response.
    const copy = new Response(response.body, response)
    copy.headers.set('cache-control', 'private, no-store')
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
    return withNoStore(response, new URL(normalized.url).pathname)
  },
})
