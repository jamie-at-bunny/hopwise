import { describe, expect, it } from 'vitest'
import { consoleText, fromWithName } from '#/server/email'

/** Parses `"Display" <addr>` the way a strict RFC 5322 reader would (one mailbox, quoted name). */
function parseMailbox(header: string): { name: string; address: string } | null {
  const m = header.match(/^"((?:[^"\\\r\n])*)" <([^<>\s@]+@[^<>\s@]+)>$/)
  return m ? { name: m[1]!, address: m[2]! } : null
}

describe('fromWithName', () => {
  const FROM = 'Hopwise <hello@hopwise.app>'
  it.each([
    ['Bunny Bits', 'Bunny Bits'],
    ['Smith, Jones & Co', 'Smith, Jones & Co'],
    ['Learn; then "teach"', 'Learn; then teach'],
    ['Back\\slash <evil@x.com>', 'Backslash evil@x.com'],
    ['Crème brûlée Académie 日本', 'Crème brûlée Académie 日本'],
    ['Line\r\nBcc: victim@x.com', 'LineBcc: victim@x.com'],
    ['   ', 'Hopwise'],
  ])('%j becomes one valid mailbox', (name, expected) => {
    const parsed = parseMailbox(fromWithName(name, FROM))
    expect(parsed).toEqual({ name: expected, address: 'hello@hopwise.app' })
  })
})

describe('console fallback', () => {
  const url = 'https://learn.example.com/api/auth/magic-link/verify?token=abc123'
  it('never prints a sign-in link unless the dev mailbox is on', () => {
    const message = { text: `Sign in: ${url}\n\nThanks`, secrets: [url] }
    expect(consoleText(message, false)).not.toContain('abc123')
    expect(consoleText(message, false)).toContain('[redacted')
    expect(consoleText(message, true)).toContain(url)
  })
})
