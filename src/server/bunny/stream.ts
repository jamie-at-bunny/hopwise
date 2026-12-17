import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '#/lib/env'
import { signBunnyUrl } from './cdn'
import type { VideoStatus } from '#/db/schema'

/**
 * Check `features.stream` before offering uploads; signing throws
 * StreamNotConfiguredError when keys are missing.
 */

export const TUS_ENDPOINT = 'https://video.bunnycdn.com/tusupload'
export const EMBED_HOST = 'https://player.mediadelivery.net'

export interface StreamConfig {
  libraryId: string
  apiKey?: string
  readOnlyApiKey?: string
  embedTokenKey?: string
  cdnHostname?: string
}

export class StreamNotConfiguredError extends Error {
  constructor(missing: string) {
    super(`Bunny Stream is not configured (${missing} is missing)`)
    this.name = 'StreamNotConfiguredError'
  }
}

export function streamConfig(): StreamConfig | null {
  if (!env.BUNNY_STREAM_LIBRARY_ID) return null
  return {
    libraryId: env.BUNNY_STREAM_LIBRARY_ID,
    apiKey: env.BUNNY_STREAM_API_KEY,
    readOnlyApiKey: env.BUNNY_STREAM_READ_ONLY_API_KEY,
    embedTokenKey: env.BUNNY_STREAM_EMBED_TOKEN_KEY,
    cdnHostname: env.BUNNY_STREAM_CDN_HOSTNAME,
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

export interface TusUploadParams {
  endpoint: string
  libraryId: string
  videoId: string
  /** Unix seconds; send as the AuthorizationExpire header. */
  expire: number
  /** SHA256 hex; send as the AuthorizationSignature header. */
  signature: string
}

/**
 * Signs a browser TUS upload for an already-created video:
 * SHA256_hex(library_id + api_key + expiration_time + video_id).
 * Only call after checking the video belongs to a lesson the caller owns.
 */
export function signTusUpload(
  videoId: string,
  opts: { ttlSeconds?: number; config?: StreamConfig | null } = {},
): TusUploadParams {
  const config = opts.config === undefined ? streamConfig() : opts.config
  if (!config) throw new StreamNotConfiguredError('BUNNY_STREAM_LIBRARY_ID')
  if (!config.apiKey) throw new StreamNotConfiguredError('BUNNY_STREAM_API_KEY')
  const expire = nowSeconds() + (opts.ttlSeconds ?? 24 * 60 * 60)
  const signature = createHash('sha256').update(`${config.libraryId}${config.apiKey}${expire}${videoId}`).digest('hex')
  return { endpoint: TUS_ENDPOINT, libraryId: config.libraryId, videoId, expire, signature }
}

/**
 * Embed URL for the player iframe, token-signed
 * (SHA256_hex(token_key + video_id + expires)). Only call after
 * `canWatchLesson` allowed it. Without an embed token key it throws, unless
 * `allowUnsigned` is set, which only local development does (see
 * `streamPlaybackAllowed` in #/lib/env): an unsigned URL plays for anyone
 * who has the video id, for ever.
 */
export function signEmbedUrl(
  videoId: string,
  opts: {
    ttlSeconds?: number
    startAt?: number
    config?: StreamConfig | null
    allowUnsigned?: boolean
  } = {},
): string {
  const config = opts.config === undefined ? streamConfig() : opts.config
  if (!config) throw new StreamNotConfiguredError('BUNNY_STREAM_LIBRARY_ID')
  if (!config.embedTokenKey && !opts.allowUnsigned) {
    throw new StreamNotConfiguredError('BUNNY_STREAM_EMBED_TOKEN_KEY')
  }
  const url = new URL(`${EMBED_HOST}/embed/${config.libraryId}/${videoId}`)
  url.searchParams.set('autoplay', 'false')
  url.searchParams.set('preload', 'true')
  url.searchParams.set('responsive', 'true')
  if (opts.startAt && opts.startAt > 0) {
    url.searchParams.set('t', String(Math.floor(opts.startAt)))
  }
  if (config.embedTokenKey) {
    const expires = nowSeconds() + (opts.ttlSeconds ?? 60 * 60)
    const token = createHash('sha256').update(`${config.embedTokenKey}${videoId}${expires}`).digest('hex')
    url.searchParams.set('token', token)
    url.searchParams.set('expires', String(expires))
  }
  return url.toString()
}

/**
 * The poster frame Bunny Stream makes for every encoded video, on the
 * library's pull zone (BUNNY_STREAM_CDN_HOSTNAME). Signed with the library's
 * token authentication key when there is one, since CDN token authentication
 * covers thumbnails too. Null without a CDN hostname.
 */
export function signThumbnailUrl(
  videoId: string,
  opts: { ttlSeconds?: number; config?: StreamConfig | null } = {},
): string | null {
  const config = opts.config === undefined ? streamConfig() : opts.config
  if (!config?.cdnHostname) return null
  const host = config.cdnHostname.replace(/^https?:\/\//, '').replace(/\/+$/, '')
  const url = `https://${host}/${encodeURIComponent(videoId)}/thumbnail.jpg`
  if (!config.embedTokenKey) return url

  return signBunnyUrl(url, config.embedTokenKey, { expiresIn: opts.ttlSeconds ?? 24 * 60 * 60 })
}

/**
 * Verifies `X-BunnyStream-Signature` (v1, hmac-sha256 of the exact raw body,
 * keyed with the library's read-only API key). Read the body with
 * `await request.text()`, verify, then JSON.parse it.
 */
export function verifyStreamWebhook(
  rawBody: string,
  headers: Headers,
  opts: { config?: StreamConfig | null } = {},
): boolean {
  const config = opts.config === undefined ? streamConfig() : opts.config
  const key = config?.readOnlyApiKey
  if (!key) return false
  if (headers.get('x-bunnystream-signature-version') !== 'v1') return false
  if (headers.get('x-bunnystream-signature-algorithm') !== 'hmac-sha256') return false
  const signature = (headers.get('x-bunnystream-signature') ?? '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(signature)) return false
  const expected = createHmac('sha256', key).update(rawBody, 'utf8').digest('hex')
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
}

/** Webhook payload shape (PascalCase, as Bunny sends it). */
export interface StreamWebhookPayload {
  VideoLibraryId: number
  VideoGuid: string
  Status: number
  EventId?: string
  Timestamp?: string
  IsLiveStreamWebhook?: boolean
  Reason?: string
}

/**
 * Webhook `Status` -> lesson video status. 1/2/6/7 processing, 3/4 ready
 * (then fetch `length`), 5/8 failed, anything else ignored (null).
 * Note the webhook enum differs from VideoModel.status.
 */
export function videoStatusFromWebhook(status: number): VideoStatus | null {
  switch (status) {
    case 1:
    case 2:
    case 6:
    case 7:
      return 'processing'
    case 3:
    case 4:
      return 'ready'
    case 5:
    case 8:
      return 'failed'
    default:
      return null
  }
}
