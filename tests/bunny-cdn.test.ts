import { describe, expect, it } from 'vitest'
import { signBunnyUrl, signCdnUrl } from '#/server/bunny/cdn'
import vectors from './fixtures/bunny-token-vectors.json'

describe('signBunnyUrl (official BunnyCDN.TokenAuthentication vectors)', () => {
  it.each(vectors.cases)('$name', (c) => {
    const signed = signBunnyUrl(vectors.host + c.path, vectors.key, {
      expiresAt: vectors.expires,
      userIp: c.userIp || undefined,
      pathBased: c.isDirectory,
      tokenPath: c.pathAllowed || undefined,
      countriesAllowed: c.countriesAllowed || undefined,
      countriesBlocked: c.countriesBlocked || undefined,
      ignoreParams: c.ignoreParams,
      speedLimit: c.speedLimit,
    })
    expect(signed).toBe(c.signedUrl)
  })
})

describe('signCdnUrl', () => {
  const config = { hostname: 'token-tester.b-cdn.net', tokenKey: vectors.key }

  it('encodes path segments and defaults the expiry', () => {
    const url = new URL(signCdnUrl('/lessons/l1/my file.pdf', { config, expiresIn: 900 })!)
    expect(url.pathname).toBe('/lessons/l1/my%20file.pdf')
    const expires = Number(url.searchParams.get('expires'))
    expect(expires - Math.floor(Date.now() / 1000)).toBeGreaterThan(890)
    expect(url.searchParams.get('token')).toMatch(/^HS256-/)
  })
})
