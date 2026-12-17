import { Resend } from 'resend'
import { devMailboxEnabled, env } from '#/lib/env'

/**
 * With RESEND_API_KEY set, mail goes through Resend. Without it, the message
 * is printed to the server console with its `secrets` (sign-in links)
 * redacted. The dev mailbox (`ENABLE_DEV_MAILBOX=true`, only outside
 * production and without RESEND_API_KEY) shows them in the log, and keeps
 * the last magic link per address in memory for
 * `GET /api/dev/last-magic-link?email=`, so sign-in can be driven end to end.
 */

export interface EmailMessage {
  to: string
  subject: string
  html: string
  text: string
  /** Defaults to EMAIL_FROM. Use `fromWithName()` to brand. */
  from?: string
  /** Values (e.g. a sign-in URL) never printed by the console fallback unless the dev mailbox is on. */
  secrets?: string[]
}

export function consoleText(message: Pick<EmailMessage, 'text' | 'secrets'>, reveal: boolean): string {
  if (reveal) return message.text
  let text = message.text
  for (const secret of message.secrets ?? []) {
    if (secret) text = text.split(secret).join('[redacted: set ENABLE_DEV_MAILBOX=true in development to see it]')
  }
  return text
}

let resend: Resend | null = null
function client(): Resend | null {
  if (!env.RESEND_API_KEY) return null
  resend ??= new Resend(env.RESEND_API_KEY)
  return resend
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const r = client()
  if (!r) {
    console.log(
      [
        '',
        '---- Email (RESEND_API_KEY not set, logging instead) ----',
        `From:    ${message.from ?? env.EMAIL_FROM}`,
        `To:      ${message.to}`,
        `Subject: ${message.subject}`,
        '',
        consoleText(message, devMailboxEnabled),
        '---------------------------------------------------------',
        '',
      ].join('\n'),
    )
    return
  }
  const { error } = await r.emails.send({
    from: message.from ?? env.EMAIL_FROM,
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  })
  if (error) throw new Error(`Failed to send email: ${error.message}`)
}

/**
 * `"Name" <addr>` with the display name swapped, keeping EMAIL_FROM's
 * address. The name is always a quoted string (RFC 5322), so commas,
 * semicolons and `&` in a school name cannot split the header into several
 * addresses. Quotes, backslashes and control characters are dropped rather
 * than escaped; non-ASCII is kept (Resend encodes it).
 */
export function fromWithName(name: string, emailFrom: string = env.EMAIL_FROM): string {
  const match = emailFrom.match(/<([^>]+)>/)
  const address = (match ? match[1]! : emailFrom).trim()
  const safe =
    name
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point (no header injection)
      .replace(/["\\<>\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'Hopwise'
  return `"${safe}" <${address}>`
}

const globalForMail = globalThis as unknown as {
  __hopwiseMagicLinks?: Map<string, { url: string; at: number }>
}
globalForMail.__hopwiseMagicLinks ??= new Map()
const devMailbox = globalForMail.__hopwiseMagicLinks

export function rememberMagicLink(email: string, url: string): void {
  if (!devMailboxEnabled) return
  devMailbox.set(email.trim().toLowerCase(), { url, at: Date.now() })
}

export function lastMagicLink(email: string): { url: string; at: number } | null {
  if (!devMailboxEnabled) return null
  return devMailbox.get(email.trim().toLowerCase()) ?? null
}

interface EmailLayout {
  brandName: string
  brandColor: string
  heading: string
  /** Paragraphs of plain text (escaped for HTML). */
  body: string[]
  cta?: { label: string; url: string }
  footnote?: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeColor(value: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#3F37C9'
}

/** Table-based, inline-styled email that renders in every client. */
export function renderEmail(layout: EmailLayout): { html: string; text: string } {
  const color = safeColor(layout.brandColor)
  const name = escapeHtml(layout.brandName)
  const paragraphs = layout.body
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#4A4E55">${escapeHtml(p)}</p>`)
    .join('')
  const button = layout.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="border-radius:12px;background:${color}"><a href="${escapeHtml(layout.cta.url)}" style="display:inline-block;padding:14px 24px;font-family:Inter,Arial,sans-serif;font-size:16px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:12px">${escapeHtml(layout.cta.label)}</a></td></tr></table>`
    : ''
  const footnote = layout.footnote
    ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#5B5F66">${escapeHtml(layout.footnote)}</p>`
    : ''
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#F6F6F3;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#16181D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid #E4E4DF;border-radius:18px">
<tr><td style="padding:28px 32px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="width:28px;height:28px;border-radius:8px;background:${color}"></td><td style="padding-left:10px;font-size:18px;font-weight:700;color:#16181D">${name}</td></tr></table></td></tr>
<tr><td style="padding:24px 32px 28px"><h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;font-weight:700;color:#16181D">${escapeHtml(layout.heading)}</h1>${paragraphs}${button}${footnote}</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    layout.heading,
    '',
    ...layout.body.flatMap((p) => [p, '']),
    ...(layout.cta ? [`${layout.cta.label}: ${layout.cta.url}`, ''] : []),
    ...(layout.footnote ? [layout.footnote] : []),
    '',
    `-- ${layout.brandName}`,
  ].join('\n')

  return { html, text }
}
