import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import { env } from '#/lib/env'

/**
 * Bunny pull zone token authentication (advanced, HMAC-SHA256, `HS256-`
 * tokens). `signBunnyUrl` mirrors the reference implementation in
 * BunnyWay/BunnyCDN.TokenAuthentication and is tested against its official
 * vectors (tests/bunny-cdn.test.ts).
 *
 * token = "HS256-" + flags + base64url(HMAC-SHA256(key,
 *           signature_path + expires + ip_bytes + signing_data))
 */

interface SignOptions {
  /** Seconds from now. Default 3600. Ignored when `expiresAt` is set. */
  expiresIn?: number
  /** Absolute unix seconds. */
  expiresAt?: number
  /** Lock the token to an IP (needs "Token IP Validation" on the zone). */
  userIp?: string
  /** Sign a directory prefix instead of the exact path (e.g. `/dir/`). */
  tokenPath?: string
  /** Path-based token (`/bcdn_token=.../path`), required for HLS. */
  pathBased?: boolean
  countriesAllowed?: string
  countriesBlocked?: string
  /** Sign only `token_*` params, so other query params can vary. */
  ignoreParams?: boolean
  /** Download speed limit in kB/s. */
  speedLimit?: number
}

function ipBytes(ip: string): Buffer {
  const family = isIP(ip)
  if (family === 4) return Buffer.from(ip.split('.').map(Number))
  if (family === 6) {
    let s = ip
    let v4: number[] | null = null
    const lastColon = s.lastIndexOf(':')
    if (s.indexOf('.') > lastColon) {
      v4 = s
        .slice(lastColon + 1)
        .split('.')
        .map(Number)
      s = `${s.slice(0, lastColon)}:0:0`
    }
    const [l, r] = s.split('::')
    const left = l ? l.split(':') : []
    const right = r ? r.split(':') : []
    const groups = s.includes('::')
      ? [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
      : left
    const buf = Buffer.alloc(16)
    for (const [i, g] of groups.entries()) buf.writeUInt16BE(parseInt(g, 16), i * 2)
    for (const [i, n] of (v4 ?? []).entries()) buf[12 + i] = n
    buf.fill(0, 8) // /64 mask
    return buf
  }
  throw new Error(`Invalid IP address: ${ip}`)
}

export function signBunnyUrl(url: string, securityKey: string, o: SignOptions = {}): string {
  const u = new URL(url)
  const params: Record<string, string> = {}
  if (o.ignoreParams) {
    params.token_ignore_params = 'true'
  } else {
    for (const [k, v] of u.searchParams) params[k] = v
    if (o.countriesAllowed) params.token_countries = o.countriesAllowed
    if (o.countriesBlocked) params.token_countries_blocked = o.countriesBlocked
    if (o.speedLimit && o.speedLimit > 0) params.limit = String(o.speedLimit)
  }
  if (o.tokenPath) params.token_path = o.tokenPath
  const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
  const signingData = entries.map(([k, v]) => `${k}=${v}`).join('&')
  const urlData = entries.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
  const expires = String(o.expiresAt ?? Math.floor(Date.now() / 1000) + (o.expiresIn ?? 3600))

  const h = createHmac('sha256', securityKey)
  h.update(o.tokenPath || u.pathname)
  h.update(expires)
  if (o.userIp) h.update(ipBytes(o.userIp))
  h.update(signingData)
  const token = `HS256-${o.userIp ? '1-' : ''}${h.digest('base64url')}`

  const tail = urlData ? `&${urlData}` : ''
  return o.pathBased
    ? `${u.origin}/bcdn_token=${token}${tail}&expires=${expires}${u.pathname}`
    : `${u.origin}${u.pathname}?token=${token}${tail}&expires=${expires}`
}

export interface CdnConfig {
  hostname: string
  tokenKey: string
}

function cdnConfig(): CdnConfig | null {
  if (!env.BUNNY_STORAGE_CDN_HOSTNAME || !env.BUNNY_CDN_TOKEN_KEY) return null
  return { hostname: env.BUNNY_STORAGE_CDN_HOSTNAME, tokenKey: env.BUNNY_CDN_TOKEN_KEY }
}

export const CDN_TTL = {
  /** Images rendered on pages. */
  image: 24 * 60 * 60,
  /** Lesson attachments, signed after an entitlement check. */
  attachment: 15 * 60,
} as const

/**
 * Signed URL for a file on the storage pull zone (BUNNY_STORAGE_CDN_HOSTNAME). `path`
 * is the raw storage path (segments are URL-encoded here), e.g.
 * `signCdnUrl('images/logo/abc-logo.png', { expiresIn: CDN_TTL.image })`.
 * Returns null when the CDN is not configured. Pass `config` in tests.
 */
export function signCdnUrl(path: string, opts: SignOptions & { config?: CdnConfig } = {}): string | null {
  const { config = cdnConfig(), ...sign } = opts
  if (!config) return null
  const host = config.hostname.replace(/^https?:\/\//, '').replace(/\/+$/, '')
  const cleanPath = `/${path.replace(/^\/+/, '')}`
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return signBunnyUrl(`https://${host}${cleanPath}`, config.tokenKey, sign)
}
