import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  EMBED_HOST,
  TUS_ENDPOINT,
  signEmbedUrl,
  signThumbnailUrl,
  signTusUpload,
  verifyStreamWebhook,
} from '#/server/bunny/stream'

const config = {
  libraryId: '133',
  apiKey: 'library-api-key',
  readOnlyApiKey: 'read-only-key',
  embedTokenKey: 'embed-token-key',
  cdnHostname: 'vz-abc123.b-cdn.net',
}
const videoId = '657bb740-a71b-4529-a012-528021c31a92'

describe('signTusUpload', () => {
  it('signs sha256(library + key + expire + video)', () => {
    const p = signTusUpload(videoId, { config, ttlSeconds: 3600 })
    expect(p.endpoint).toBe(TUS_ENDPOINT)
    expect(p.libraryId).toBe('133')
    expect(p.expire - Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(3599)
    const expected = createHash('sha256').update(`133library-api-key${p.expire}${videoId}`).digest('hex')
    expect(p.signature).toBe(expected)
  })
})

describe('signEmbedUrl', () => {
  it('builds a token-signed player.mediadelivery.net URL', () => {
    const url = new URL(signEmbedUrl(videoId, { config, ttlSeconds: 600, startAt: 90.7 }))
    expect(url.origin).toBe(EMBED_HOST)
    expect(url.pathname).toBe(`/embed/133/${videoId}`)
    expect(url.searchParams.get('t')).toBe('90')
    const expires = url.searchParams.get('expires')!
    expect(url.searchParams.get('token')).toBe(
      createHash('sha256').update(`embed-token-key${videoId}${expires}`).digest('hex'),
    )
  })

  it('refuses to emit an unsigned URL without an embed token key', () => {
    expect(() => signEmbedUrl(videoId, { config: { libraryId: '133' } })).toThrow(/BUNNY_STREAM_EMBED_TOKEN_KEY/)
  })
})

describe('signThumbnailUrl', () => {
  it('token-signs the poster frame on the library pull zone', () => {
    const url = new URL(signThumbnailUrl(videoId, { config })!)
    expect(`${url.origin}${url.pathname}`).toBe(`https://vz-abc123.b-cdn.net/${videoId}/thumbnail.jpg`)
    expect(url.searchParams.get('token')).toMatch(/^HS256-/)
    expect(url.searchParams.get('expires')).toBeTruthy()
  })

  it('returns an unsigned URL without a token key, and null without a hostname', () => {
    expect(signThumbnailUrl(videoId, { config: { libraryId: '133', cdnHostname: 'vz-abc123.b-cdn.net' } })).toBe(
      `https://vz-abc123.b-cdn.net/${videoId}/thumbnail.jpg`,
    )
    expect(signThumbnailUrl(videoId, { config: { libraryId: '133' } })).toBeNull()
  })
})

describe('verifyStreamWebhook', () => {
  const body = JSON.stringify({ VideoLibraryId: 133, VideoGuid: videoId, Status: 3 })
  const sign = (b: string, key = 'read-only-key') => createHmac('sha256', key).update(b, 'utf8').digest('hex')
  const headers = (sig: string, overrides: Record<string, string> = {}) =>
    new Headers({
      'X-BunnyStream-Signature-Version': 'v1',
      'X-BunnyStream-Signature-Algorithm': 'hmac-sha256',
      'X-BunnyStream-Signature': sig,
      ...overrides,
    })

  it('rejects tampering, wrong keys and wrong versions', () => {
    expect(verifyStreamWebhook(`${body} `, headers(sign(body)), { config })).toBe(false)
    expect(verifyStreamWebhook(body, headers(sign(body, 'other')), { config })).toBe(false)
    expect(
      verifyStreamWebhook(body, headers(sign(body), { 'X-BunnyStream-Signature-Version': 'v2' }), { config }),
    ).toBe(false)
    expect(verifyStreamWebhook(body, headers('nothex'), { config })).toBe(false)
    expect(verifyStreamWebhook(body, headers(sign(body)), { config: null })).toBe(false)
  })
})
