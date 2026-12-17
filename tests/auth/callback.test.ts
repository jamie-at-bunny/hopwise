import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth, type Auth } from '#/server/auth'
import { createTestDb, createUser, type TestDb } from '../helpers/db'

/**
 * Magic-link callback URLs that would leave the host are refused when the
 * link is requested, and a link only ever redirects back to its own origin.
 */

const ROOT = 'http://localhost:3000'
let t: TestDb
let auth: Auth
const sent: string[] = []

beforeAll(async () => {
  t = await createTestDb()
  await createUser(t.db, { email: 'cb@example.com' })
  auth = createAuth({
    db: t.db,
    baseURL: ROOT,
    secret: 'test-secret-test-secret-test-secret-123',
    sendMagicLink: async (_email, url) => {
      sent.push(url)
    },
  })
})
afterAll(() => t.cleanup())

async function request(callbackURL: string) {
  return auth.handler(
    new Request(`${ROOT}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ROOT },
      body: JSON.stringify({ email: 'cb@example.com', callbackURL }),
    }),
  )
}

describe('magic-link callback URLs', () => {
  it.each(['//evil.com', 'https://evil.com', '/\\evil.com'])('refuses %j', async (callbackURL) => {
    const before = sent.length
    const res = await request(callbackURL)
    expect(res.status).toBe(403)
    expect(sent.length).toBe(before)
  })

  it.each(['/\t/evil.com', '/%09/evil.com'])('never redirects off the host for %j', async (callbackURL) => {
    const res = await request(callbackURL)
    if (res.status !== 200) {
      expect(res.status).toBe(403)
      return
    }
    const verify = await auth.handler(new Request(sent.at(-1)!))
    const location = verify.headers.get('location') ?? ''
    expect(new URL(location, ROOT).origin).toBe(ROOT)
  })

  it('a cross-origin sign-in request is refused', async () => {
    const res = await auth.handler(
      new Request(`${ROOT}/api/auth/sign-in/magic-link`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.com', cookie: 'a=b' },
        body: JSON.stringify({ email: 'cb@example.com', callbackURL: '/' }),
      }),
    )
    expect(res.status).toBe(403)
  })

  it('a same-host relative callback works', async () => {
    const res = await request('/admin')
    expect(res.status).toBe(200)
    const verify = await auth.handler(new Request(sent.at(-1)!))
    expect(verify.status).toBe(302)
    expect(verify.headers.get('location')).toBe(`${ROOT}/admin`)
  })
})
