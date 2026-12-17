import { describe, expect, it } from 'vitest'
import {
  authSecretProblem,
  databaseProblem,
  devMailboxAllowed,
  parseEnv,
  hostFromCdnEndpoint,
  siteDomainProblem,
  startupWarnings,
  storageEndpointProblem,
  streamPlaybackAllowed,
} from '#/lib/env'

/**
 * The environment guards are pure functions over a parsed environment, so
 * every combination can be checked without starting a server.
 */

const REAL_SECRET = 'q8Zr3w6Jt0yHf2Lx9Vb5Nc1Mk7Pd4Sg='

describe('BETTER_AUTH_SECRET at boot', () => {
  it('is refused when missing, a published dev value or short, unless SITE_DOMAIN is localhost', () => {
    const root = 'hopwise.app'
    expect(authSecretProblem({ SITE_DOMAIN: root, BETTER_AUTH_SECRET: undefined })).toMatch(/not set/)
    expect(
      authSecretProblem({ SITE_DOMAIN: root, BETTER_AUTH_SECRET: 'hopwise-dev-secret-change-me-32-chars!' }),
    ).toMatch(/development value/)
    expect(
      authSecretProblem({ SITE_DOMAIN: root, BETTER_AUTH_SECRET: 'dev-secret-dev-secret-dev-secret-123' }),
    ).toMatch(/development value/)
    expect(authSecretProblem({ SITE_DOMAIN: root, BETTER_AUTH_SECRET: 'short' })).toMatch(/shorter than 32/)
    expect(authSecretProblem({ SITE_DOMAIN: root, BETTER_AUTH_SECRET: REAL_SECRET })).toBeNull()
    // staging hosts are real hosts too
    expect(authSecretProblem({ SITE_DOMAIN: 'staging.hopwise.app', BETTER_AUTH_SECRET: undefined })).not.toBeNull()
    for (const local of ['localhost:3000', 'localhost', 'hopwise.localhost:3300', '127.0.0.1:3000']) {
      expect(authSecretProblem({ SITE_DOMAIN: local, BETTER_AUTH_SECRET: undefined })).toBeNull()
    }
  })
})

describe('database at boot', () => {
  const base = { BUNNY_DATABASE_URL: undefined, BUNNY_DATABASE_AUTH_TOKEN: undefined, DATABASE_URL: undefined }

  it('allows the local SQLite file only on localhost', () => {
    expect(databaseProblem({ ...base, SITE_DOMAIN: 'localhost:3000' })).toBeNull()
    expect(databaseProblem({ ...base, SITE_DOMAIN: 'learn.example.com' })).toMatch(/No database/)
  })

  it('accepts Bunny Database with its token, or DATABASE_URL', () => {
    const site = { ...base, SITE_DOMAIN: 'learn.example.com' }
    expect(
      databaseProblem({ ...site, BUNNY_DATABASE_URL: 'libsql://x.lite.bunnydb.net', BUNNY_DATABASE_AUTH_TOKEN: 't' }),
    ).toBeNull()
    expect(databaseProblem({ ...site, BUNNY_DATABASE_URL: 'libsql://x.lite.bunnydb.net' })).toMatch(/AUTH_TOKEN/)
    expect(databaseProblem({ ...site, DATABASE_URL: 'file:/data/hopwise.db' })).toBeNull()
  })
})

describe('SITE_DOMAIN at boot', () => {
  it('must be set explicitly in production', () => {
    expect(siteDomainProblem({ NODE_ENV: 'production' })).toMatch(/SITE_DOMAIN is not set/)
    expect(siteDomainProblem({ NODE_ENV: 'production', SITE_DOMAIN: ' ' })).toMatch(/SITE_DOMAIN is not set/)
    expect(siteDomainProblem({ NODE_ENV: 'production', SITE_DOMAIN: 'learn.example.com' })).toBeNull()
    expect(siteDomainProblem({ NODE_ENV: 'production', SITE_DOMAIN: 'localhost:3000' })).toBeNull()
    expect(siteDomainProblem({})).toBeNull()
  })

  it('treats an empty value as unset', () => {
    expect(parseEnv({ SITE_DOMAIN: '' }).SITE_DOMAIN).toBe('localhost:3000')
  })

  it('falls back to the Magic Containers CDN endpoint', () => {
    expect(hostFromCdnEndpoint('mc-abc.b-cdn.net')).toBe('mc-abc.b-cdn.net')
    expect(hostFromCdnEndpoint('https://MC-abc.b-cdn.net/')).toBe('mc-abc.b-cdn.net')
    expect(hostFromCdnEndpoint('mc-abc.b-cdn.net:443')).toBe('mc-abc.b-cdn.net')
    expect(hostFromCdnEndpoint('79.127.216.68:30011')).toBeUndefined()
    expect(hostFromCdnEndpoint(' ')).toBeUndefined()

    const cdn = { BUNNYNET_MC_CDN_ENDPOINT: 'mc-abc.b-cdn.net', BETTER_AUTH_SECRET: REAL_SECRET }
    expect(parseEnv(cdn).SITE_DOMAIN).toBe('mc-abc.b-cdn.net')
    expect(parseEnv({ ...cdn, SITE_DOMAIN: 'learn.example.com' }).SITE_DOMAIN).toBe('learn.example.com')
    expect(siteDomainProblem({ NODE_ENV: 'production', BUNNYNET_MC_CDN_ENDPOINT: 'mc-abc.b-cdn.net' })).toBeNull()
    expect(
      siteDomainProblem({ NODE_ENV: 'production', BUNNYNET_MC_CDN_ENDPOINT: '79.127.216.68:30011' }),
    ).not.toBeNull()
  })
})

describe('dev mailbox', () => {
  it('stays off in production and whenever Resend is configured, even with the flag', () => {
    expect(devMailboxAllowed(parseEnv({ ENABLE_DEV_MAILBOX: 'true', NODE_ENV: 'production' }))).toBe(false)
    expect(devMailboxAllowed(parseEnv({ ENABLE_DEV_MAILBOX: 'true', RESEND_API_KEY: 're_123' }))).toBe(false)
    expect(
      startupWarnings(
        parseEnv({ ENABLE_DEV_MAILBOX: 'true', NODE_ENV: 'production', BETTER_AUTH_SECRET: REAL_SECRET }),
      ),
    ).toContain('ENABLE_DEV_MAILBOX is ignored because NODE_ENV is production or RESEND_API_KEY is set.')
  })
})

describe('Stream playback', () => {
  const stream = { BUNNY_STREAM_LIBRARY_ID: '1', BUNNY_STREAM_API_KEY: 'k' }
  it('needs the embed token key outside local development', () => {
    expect(
      streamPlaybackAllowed(parseEnv({ ...stream, SITE_DOMAIN: 'hopwise.app', BETTER_AUTH_SECRET: REAL_SECRET })),
    ).toEqual({ allowed: false, signed: false })
    expect(streamPlaybackAllowed(parseEnv({ ...stream, NODE_ENV: 'production' }))).toEqual({
      allowed: false,
      signed: false,
    })
    expect(
      streamPlaybackAllowed(parseEnv({ ...stream, BUNNY_STREAM_EMBED_TOKEN_KEY: 'x', SITE_DOMAIN: 'hopwise.app' })),
    ).toEqual({ allowed: true, signed: true })
    expect(streamPlaybackAllowed(parseEnv({ ...stream }))).toEqual({ allowed: true, signed: false })
    expect(streamPlaybackAllowed(parseEnv({}))).toEqual({ allowed: false, signed: false })
  })
})

describe('storage CDN host', () => {
  it('warns when BUNNY_STORAGE_CDN_HOSTNAME is on SITE_DOMAIN', () => {
    const on = (cdn: string) =>
      startupWarnings(parseEnv({ SITE_DOMAIN: 'hopwise.app', BUNNY_STORAGE_CDN_HOSTNAME: cdn })).some((w) =>
        w.startsWith('BUNNY_STORAGE_CDN_HOSTNAME'),
      )
    expect(on('cdn.hopwise.app')).toBe(true)
    expect(on('HOPWISE.APP')).toBe(true)
    expect(on('hopwise-files.b-cdn.net')).toBe(false)
    expect(on('nothopwise.app')).toBe(false)
  })
})

describe('Bunny Storage S3 settings', () => {
  it('accepts an endpoint override only as an https origin, or http on localhost', () => {
    const real = { SITE_DOMAIN: 'hopwise.app' }
    expect(storageEndpointProblem({ ...real, BUNNY_STORAGE_S3_ENDPOINT: undefined })).toBeNull()
    expect(storageEndpointProblem({ ...real, BUNNY_STORAGE_S3_ENDPOINT: 'https://s3.example.com' })).toBeNull()
    expect(storageEndpointProblem({ ...real, BUNNY_STORAGE_S3_ENDPOINT: 'http://127.0.0.1:9000' })).toMatch(/https/)
    expect(storageEndpointProblem({ ...real, BUNNY_STORAGE_S3_ENDPOINT: 'https://s3.example.com/bucket' })).toMatch(
      /origin only/,
    )
    expect(storageEndpointProblem({ ...real, BUNNY_STORAGE_S3_ENDPOINT: 'nope' })).toMatch(/not a URL/)
    expect(
      storageEndpointProblem({ SITE_DOMAIN: 'localhost:3500', BUNNY_STORAGE_S3_ENDPOINT: 'http://127.0.0.1:9000' }),
    ).toBeNull()
    expect(() => parseEnv({ SITE_DOMAIN: 'hopwise.app', BUNNY_STORAGE_S3_ENDPOINT: 'http://evil.test' })).toThrow(
      /https/,
    )
    const e = parseEnv({ SITE_DOMAIN: 'localhost:3500', BUNNY_STORAGE_S3_ENDPOINT: 'http://127.0.0.1:9000' })
    expect(startupWarnings(e).some((w) => w.includes('BUNNY_STORAGE_S3_ENDPOINT'))).toBe(true)
  })
})
