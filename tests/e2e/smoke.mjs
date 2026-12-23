// Hopwise end-to-end smoke test (Playwright, not part of `pnpm test`).
//
// It drives a running server through the whole product on one site: the
// admin (ADMIN_EMAIL, default jamie@example.com) signs in, builds and publishes a free course, a
// student enrols, the educator grants and revokes access, the paid flow is
// taken up to the Stripe boundary, the Stripe and Stream webhook routes are
// exercised with signed requests, and the dashboard guard and cache headers
// are checked over HTTP.
//
// How to run (from the repo root, against a fresh, seeded database):
//
//   export PORT=3200 SITE_DOMAIN=localhost:3200 \
//     BUNNY_DATABASE_URL=file:./local-e2e.db \
//     BETTER_AUTH_SECRET=dev-secret-dev-secret-dev-secret-123 \
//     STRIPE_SECRET_KEY=sk_test_dummy STRIPE_WEBHOOK_SECRET=whsec_test \
//     BUNNY_STREAM_LIBRARY_ID=424242 BUNNY_STREAM_API_KEY=dummy \
//     BUNNY_STREAM_READ_ONLY_API_KEY=dummy-read-only BUNNY_STREAM_EMBED_TOKEN_KEY=dummy \
//     BUNNY_STREAM_CDN_HOSTNAME=vz-dummy.b-cdn.net \
//     BUNNY_STORAGE_ZONE=dummy BUNNY_STORAGE_PASSWORD=dummy \
//     BUNNY_STORAGE_CDN_HOSTNAME=cdn.hopwise.invalid BUNNY_CDN_TOKEN_KEY=dummy
//   pnpm db:migrate && pnpm db:seed
//   pnpm dev                                 # or the production build:
//                                            #   pnpm build && ENABLE_DEV_MAILBOX=true \
//                                            #     node .output/server/index.mjs
//   node tests/e2e/smoke.mjs                 # same environment as the server
//
// The dummy keys are never sent anywhere that matters: they make the Stripe,
// Stream and Storage features switch on, the test signs webhooks with the
// same secrets, and real API calls fail (which the test expects). Magic links
// are read from the dev mailbox (`/api/dev/last-magic-link`), which needs
// ENABLE_DEV_MAILBOX=true (`pnpm dev` sets it), no RESEND_API_KEY and a
// NODE_ENV other than production.
//
// Optional: SMOKE_SHOTS=<dir> saves full-page screenshots at 1440 and 390 px.
// Needs Playwright importable as `playwright` (it is not a dependency of
// this repo). Exits non-zero on the first failed check.

import { createHmac, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const { createClient } = require('@libsql/client')

const env = process.env
const SITE = env.SITE_DOMAIN ?? 'localhost:3000'
const HOSTNAME = SITE.split(':')[0]
const PORT = SITE.split(':')[1] ?? '80'
const BASE = `http://${SITE}`
const SERVER = `http://127.0.0.1:${PORT}` // Node's fetch: send the host as CDN-Host
const ADMIN = process.env.ADMIN_EMAIL || 'jamie@example.com'
const SHOTS = env.SMOKE_SHOTS ?? ''
const LIBRARY_ID = need('BUNNY_STREAM_LIBRARY_ID')
const STREAM_KEY = need('BUNNY_STREAM_READ_ONLY_API_KEY')
const STRIPE_WHSEC = need('STRIPE_WEBHOOK_SECRET')
need('STRIPE_SECRET_KEY')
need('BUNNY_STORAGE_ZONE')
const db = createClient({ url: need('BUNNY_DATABASE_URL') })
const run = Date.now().toString(36)

function need(name) {
  if (!env[name]) {
    console.error(`Set ${name} (see the header of tests/e2e/smoke.mjs).`)
    process.exit(2)
  }
  return env[name]
}

const results = []
let current = ''
function check(condition, message) {
  if (!condition) throw new Error(`${current}: ${message}`)
}
async function scenario(name, fn) {
  current = name
  const started = Date.now()
  try {
    await fn()
    results.push({ name, ok: true, ms: Date.now() - started })
    console.log(`PASS ${name} (${Date.now() - started} ms)`)
  } catch (error) {
    results.push({ name, ok: false })
    console.error(`FAIL ${name}\n  ${error instanceof Error ? error.stack : error}`)
    throw error
  }
}

async function sql(statement, args = []) {
  return (await db.execute({ sql: statement, args })).rows
}

/** fetch against the bare server with the site host in CDN-Host. */
function siteFetch(path, init = {}) {
  return fetch(SERVER + path, {
    redirect: 'manual',
    ...init,
    headers: { 'cdn-host': SITE, ...(init.headers ?? {}) },
  })
}

const browser = await chromium.launch()
const pageProblems = []

let visitors = 0
async function newContext() {
  // Each context is its own visitor. Bunny's CDN always sends the visitor IP
  // in X-Real-IP, which Better Auth's sign-in rate limit keys on; without it
  // a bare server has one shared bucket.
  visitors += 1
  const ip = `198.51.100.${visitors}`
  const context = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1440, height: 900 } })
  // Only on requests to this server (a custom header on cross-origin font
  // requests would fail their CORS preflight).
  const ours = (url) => url.port === PORT && url.hostname === HOSTNAME
  await context.route(ours, (route) => route.continue({ headers: { ...route.request().headers(), 'x-real-ip': ip } }))
  context.on('page', watch)
  return context
}

function watch(page) {
  page.on('pageerror', (e) => pageProblems.push(`${page.url()} pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    const text = m.text()
    // Expected while the dummy keys are in use or a page deliberately 404s.
    if (/Failed to load resource|ERR_NAME_NOT_RESOLVED|cdn\.hopwise\.invalid|vz-dummy|mediadelivery/.test(text)) return
    pageProblems.push(`${page.url()} console.${m.type()}: ${text.slice(0, 300)}`)
  })
}

async function settle(page) {
  await page.waitForLoadState('networkidle')
}

async function shot(page, name) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  const size = page.viewportSize()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(150)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (overflow > 0) pageProblems.push(`${name}@${width}: ${overflow}px horizontal overflow`)
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true })
  }
  await page.setViewportSize(size)
}

/** The newest magic link for `email`: dev endpoint, else the server log. */
async function magicLink(email, after) {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${SERVER}/api/dev/last-magic-link?email=${encodeURIComponent(email)}`)
    if (res.ok) {
      const body = await res.json()
      if (!after || Date.parse(body.sentAt) >= after) return body.url
    } else if (res.status === 404 && !(await res.text()).startsWith('{')) {
      throw new Error('the dev mailbox is off: start the server with ENABLE_DEV_MAILBOX=true (see the header)')
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`no magic link for ${email}`)
}

/** Fills a MagicLinkForm on the current page and follows the emailed link. */
async function completeMagicLink(page, email, name) {
  await settle(page)
  if (name && (await page.getByLabel('Your name').count())) await page.getByLabel('Your name').fill(name)
  await page.getByLabel('Email').fill(email)
  const sent = Date.now() - 1000
  await page.locator('form button[type=submit]').click()
  await page.getByText('Check your inbox').waitFor()
  const url = await magicLink(email, sent)
  check(new URL(url).host === new URL(page.url()).host, `magic link host ${new URL(url).host} is not the page host`)
  await page.goto(url)
  await settle(page)
}

async function signIn(context, email, path = '/sign-in') {
  const page = await context.newPage()
  await page.goto(BASE + path)
  await completeMagicLink(page, email)
  await page.close()
}

/** The signed-in user in this browser context (null if none). */
async function session(context) {
  const page = await context.newPage()
  const res = await page.goto(`${BASE}/api/auth/get-session`)
  const body = res && res.status() === 200 ? await res.json().catch(() => null) : null
  await page.close()
  return body?.user ?? null
}

function streamWebhook(body, { key = STREAM_KEY } = {}) {
  const raw = JSON.stringify(body)
  return fetch(`${SERVER}/api/bunny/stream-webhook`, {
    method: 'POST',
    headers: {
      'cdn-host': SITE,
      'content-type': 'application/json',
      'x-bunnystream-signature-version': 'v1',
      'x-bunnystream-signature-algorithm': 'hmac-sha256',
      'x-bunnystream-signature': createHmac('sha256', key).update(raw).digest('hex'),
    },
    body: raw,
  })
}

function stripeWebhook(event, { secret = STRIPE_WHSEC } = {}) {
  const raw = JSON.stringify(event)
  const t = Math.floor(Date.now() / 1000)
  const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')
  return fetch(`${SERVER}/api/stripe/webhook`, {
    method: 'POST',
    headers: { 'cdn-host': SITE, 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
    body: raw,
  })
}

const student = { email: `student-${run}@example.com` }
const grantee = { email: `grantee-${run}@example.com` }
const courseTitle = `Owls after dark ${run}`
let courseId = ''
let courseSlug = ''
let lessonIds = []
let admin
let studentContext

await scenario('A. admin signs in, builds and publishes a free course', async () => {
  const [school] = await sql('select id from school limit 1')
  check(school, 'no school row (run pnpm db:seed or open the site once)')

  admin = await newContext()
  const page = await admin.newPage()
  await page.goto(`${BASE}/sign-in`)
  await shot(page, 'sign-in')
  await completeMagicLink(page, ADMIN)
  // Without ?redirect= the admin lands on the dashboard.
  await page.waitForURL(`${BASE}/admin`)
  await page.getByRole('heading', { name: 'Overview', level: 1 }).waitFor()
  await shot(page, 'overview')

  await page.getByRole('button', { name: 'New course' }).first().click()
  await page.getByRole('dialog').getByLabel('Title').fill(courseTitle)
  await page.getByRole('button', { name: 'Create course' }).click()
  await page.waitForURL(/\/admin\/courses\/[^/]+$/)
  courseId = page.url().split('/').pop()
  await settle(page)

  await page.getByRole('button', { name: 'Add module' }).first().click()
  await page.getByRole('button', { name: /^Add lesson/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add lesson' }).click()
  await page.getByText('New lesson').first().waitFor()
  await page.getByRole('button', { name: 'Add lesson' }).click()
  // biome-ignore lint/performance/useDomNodeTextContent: count only the visible lesson titles
  await page.waitForFunction(() => document.body.innerText.split('New lesson').length >= 3)
  const lessons = await sql('select id from lessons where course_id = ? order by position', [courseId])
  lessonIds = lessons.map((l) => l.id)
  check(lessonIds.length === 2, `expected 2 lessons, found ${lessonIds.length}`)

  // The publish gate: no ready video yet.
  await page.getByRole('button', { name: 'Publish course' }).click()
  await page.getByText('This course cannot be published yet').waitFor()
  check(
    (await sql('select status from courses where id = ?', [courseId]))[0].status === 'draft',
    'course published without a video',
  )

  // Simulate an encoded video through the real Stream webhook route.
  const videoId = randomUUID()
  await sql('update lessons set video_id = ?, video_status = ?, video_filename = ? where id = ?', [
    videoId,
    'processing',
    'owls.mp4',
    lessonIds[0],
  ])
  const payload = { VideoLibraryId: Number(LIBRARY_ID), VideoGuid: videoId, Status: 3, EventId: randomUUID() }
  let res = await streamWebhook(payload, { key: 'wrong-key' })
  check(res.status === 401, `bad Stream signature answered ${res.status}`)
  res = await streamWebhook(payload)
  check(res.status === 200, `Stream webhook answered ${res.status}`)
  res = await streamWebhook(payload)
  check(
    res.status === 200 && JSON.stringify(await res.json()).includes('duplicate'),
    'duplicate Stream event not deduped',
  )
  const [lesson] = await sql('select video_status from lessons where id = ?', [lessonIds[0]])
  check(lesson.video_status === 'ready', `lesson is ${lesson.video_status} after the webhook`)

  await page.reload()
  await settle(page)
  await page.getByRole('button', { name: 'Publish course' }).click()
  await page.getByRole('button', { name: 'Unpublish' }).waitFor()
  const [course] = await sql('select status, slug from courses where id = ?', [courseId])
  check(course.status === 'published', 'course did not publish')
  courseSlug = course.slug
  const preview = await page.getByRole('link', { name: /^Preview/ }).getAttribute('href')
  check(preview === `${BASE}/courses/${courseSlug}`, `Preview opens ${preview}`)
  await shot(page, 'builder')

  // The admin sees the new course on the storefront, with an Admin link.
  const store = await admin.newPage()
  await store.goto(`${BASE}/`)
  await settle(store)
  await store.getByText(courseTitle).waitFor()
  await store.getByRole('link', { name: 'Admin' }).waitFor()
  await shot(store, 'storefront')
  await store.close()
})

await scenario('B. student enrols for free, watches, completes, sees progress', async () => {
  studentContext = await newContext()
  const page = await studentContext.newPage()
  await page.goto(`${BASE}/courses/${courseSlug}`)
  await settle(page)
  await shot(page, 'course-free')
  await page.getByRole('button', { name: 'Enrol for free' }).first().click()
  await page.waitForURL(/\/sign-in\?/)
  await completeMagicLink(page, student.email)
  await page.waitForURL(new RegExp(`/learn/${courseSlug}/`), { timeout: 15000 })
  await settle(page)
  const [ent] = await sql(
    `select e.source, e.status from entitlements e join user u on u.id = e.user_id where u.email = ? and e.course_id = ?`,
    [student.email, courseId],
  )
  check(ent?.source === 'free' && ent.status === 'active', 'no free entitlement after enrolling')
  await page.getByRole('button', { name: 'Mark complete' }).click()
  await page.getByRole('button', { name: /Completed/ }).waitFor()
  await shot(page, 'lesson')
  await page.goto(`${BASE}/library`)
  await settle(page)
  await page.getByText(courseTitle).first().waitFor()
  await page.getByText('1 of 2 done').waitFor()
  await shot(page, 'library')
  check((await session(studentContext))?.email === student.email, 'no student session')

  // A student is not an admin: the dashboard is a 404 and there is no link to it.
  const res = await page.goto(`${BASE}/admin`)
  check(res.status() === 404, `/admin as a student answered ${res.status()}`)
  await page.goto(`${BASE}/`)
  await settle(page)
  check((await page.getByRole('link', { name: 'Admin' }).count()) === 0, 'student sees an Admin link')
})

const LOCKED_LESSON = `/learn/full-stack-apps-on-magic-containers/seed_course_full-stack-apps-on-magic-containers_m1_l2`

await scenario('C. dashboard pages, grant and revoke', async () => {
  const page = await admin.newPage()
  const pages = [
    ['', 'Overview'],
    ['/courses', 'Courses'],
    ['/students', 'Students'],
    ['/subscriptions', 'Subscriptions'],
    ['/discounts', 'Discounts'],
    ['/site', 'Site'],
    ['/settings', 'Settings'],
  ]
  for (const [path, tab] of pages) {
    const res = await page.goto(`${BASE}/admin${path}`)
    check(res.status() === 200, `/admin${path} answered ${res.status()}`)
    await settle(page)
    await page.getByRole('heading', { level: 1 }).first().waitFor()
    check(
      (await page.locator('nav[aria-label="Main"] [aria-current="page"]').innerText()).trim() === tab,
      `${tab} tab is not marked aria-current`,
    )
    await shot(page, `dash-${(path || '/overview').slice(1)}`)
  }
  for (const gone of ['/admin/payouts']) {
    const res = await page.goto(BASE + gone)
    check(res.status() === 404, `${gone} answered ${res.status()}, expected 404`)
  }

  await page.goto(`${BASE}/admin/students`)
  await settle(page)
  await page.getByRole('button', { name: 'Grant access' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email', { exact: true }).fill(grantee.email)
  await dialog.getByLabel('Access').selectOption({ label: 'Full-stack apps on Magic Containers' })
  await dialog.getByRole('button', { name: 'Grant access' }).click()
  await dialog.getByText('Access granted').waitFor()
  await dialog.getByRole('button', { name: 'Done' }).click()

  const learner = await newContext()
  await signIn(learner, grantee.email)
  const lessonPage = await learner.newPage()
  await lessonPage.goto(BASE + LOCKED_LESSON)
  await settle(lessonPage)
  await lessonPage.getByRole('button', { name: 'Mark complete' }).waitFor()
  check(!(await lessonPage.getByText('Unlock the rest of this course').count()), 'granted lesson is locked')

  await page.reload()
  await settle(page)
  await page.getByRole('button', { name: `Open ${grantee.email.split('@')[0]}` }).click()
  await page.getByRole('button', { name: 'Revoke access' }).click()
  await page.getByRole('button', { name: 'Remove access' }).click()
  await page
    .getByRole('dialog')
    .getByText(/Removed/)
    .waitFor()
  const [row] = await sql(
    `select e.status, e.revoked_reason from entitlements e join user u on u.id = e.user_id where u.email = ?`,
    [grantee.email],
  )
  check(row.status === 'revoked' && row.revoked_reason === 'revoked_by_owner', `entitlement is ${row.status}`)

  await lessonPage.reload()
  await settle(lessonPage)
  await lessonPage.getByText('Unlock the rest of this course').waitFor()
  await shot(lessonPage, 'lesson-locked')
  await learner.close()
  await page.close()
})

await scenario('D. Buy fails inline with a dummy key; Stripe webhook signatures', async () => {
  const event = {
    id: `evt_smoke_${run}`,
    object: 'event',
    api_version: '2026-11-18.endive',
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    type: 'customer.created',
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: { object: { id: `cus_smoke_${run}`, object: 'customer' } },
  }
  let res = await stripeWebhook(event, { secret: 'whsec_wrong' })
  check(res.status === 400, `bad Stripe signature answered ${res.status}`)
  res = await fetch(`${SERVER}/api/stripe/webhook`, { method: 'POST', headers: { 'cdn-host': SITE }, body: '{}' })
  check(res.status === 400, `unsigned Stripe webhook answered ${res.status}`)
  res = await stripeWebhook(event)
  check(res.status === 200, `signed Stripe webhook answered ${res.status}`)
  res = await stripeWebhook(event)
  const body = await res.json()
  check(res.status === 200 && body.status === 'duplicate', `duplicate delivery: ${JSON.stringify(body)}`)

  // A signed-in student clicks Buy: the dummy key makes Stripe refuse.
  const buyer = await newContext()
  await signIn(buyer, 'dev.patel@example.com')
  const page = await buyer.newPage()
  await page.goto(`${BASE}/courses/full-stack-apps-on-magic-containers`)
  await settle(page)
  const before = await sql(`select count(*) n from entitlements where status = 'active'`)
  await page
    .getByRole('button', { name: /^Buy for/ })
    .first()
    .click()
  await page
    .getByRole('alert')
    .filter({ hasText: /checkout|Checkout|Stripe|try again/i })
    .first()
    .waitFor({ timeout: 15000 })
  check(new URL(page.url()).host === SITE, 'left the site')
  await shot(page, 'buy-failed')
  const after = await sql(`select count(*) n from entitlements where status = 'active'`)
  check(before[0].n === after[0].n, 'a failed checkout changed entitlements')
  await buyer.close()
})

await scenario('E. dashboard and content guards', async () => {
  let res = await siteFetch('/admin')
  check(res.status === 307 || res.status === 302, `/admin signed out answered ${res.status}`)
  check(
    /\/sign-in\?redirect=/.test(res.headers.get('location') ?? ''),
    `/admin redirects to ${res.headers.get('location')}`,
  )
  // Attachment without access.
  const page = await studentContext.newPage()
  res = await page.goto(`${BASE}/api/attachments/seed_attachment_webhook_payload`)
  check(res.status() === 404, `attachment without access answered ${res.status()}`)
  await page.close()
})

await scenario('F. cache headers, CDN-Host and magic links', async () => {
  for (const path of ['/', '/sign-in', '/courses/video-with-bunny-stream']) {
    const res = await siteFetch(path)
    check(res.status === 200, `${path} answered ${res.status}`)
    check(
      res.headers.get('cache-control') === 'private, no-store',
      `${path} cache-control ${res.headers.get('cache-control')}`,
    )
    check(
      res.headers.get('x-frame-options') === 'DENY',
      `${path} x-frame-options ${res.headers.get('x-frame-options')}`,
    )
    check(
      res.headers.get('x-content-type-options') === 'nosniff',
      `${path} x-content-type-options ${res.headers.get('x-content-type-options')}`,
    )
    check(
      /frame-ancestors 'none'/.test(res.headers.get('content-security-policy') ?? ''),
      `${path} CSP ${res.headers.get('content-security-policy')}`,
    )
  }
  for (const path of ['/api/health', '/admin']) {
    const res = await siteFetch(path)
    check(/no-store/.test(res.headers.get('cache-control') ?? ''), `${path} is cacheable`)
  }

  // Hashed assets referenced by the page are cacheable (production build).
  const html = await (await siteFetch('/')).text()
  const asset = html.match(/\/assets\/[^"']+\.(?:js|css)/)?.[0]
  if (asset) {
    const res = await siteFetch(asset)
    check(res.status === 200, `${asset} answered ${res.status}`)
    const cc = res.headers.get('cache-control') ?? ''
    check(!/no-store|private/.test(cc), `${asset} cache-control "${cc}"`)
  } else {
    console.log('  no hashed /assets/ in the HTML (dev server): skipped the asset check')
  }
  check(html.includes('Video with Bunny Stream'), 'storefront did not render via CDN-Host')

  // Magic links point at SITE_DOMAIN and work once.
  const email = `cdnhost-${run}@example.com`
  const sent = Date.now() - 1000
  const res = await siteFetch('/api/auth/sign-in/magic-link', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, 'x-real-ip': '198.51.100.250' },
    body: JSON.stringify({ email, callbackURL: '/library' }),
  })
  check(res.status === 200, `magic link request answered ${res.status}`)
  const link = await magicLink(email, sent)
  check(new URL(link).host === SITE, `magic link uses ${new URL(link).host}`)
  const token = new URL(link).searchParams.get('token')
  const first = await siteFetch(`/api/auth/magic-link/verify?token=${token}&callbackURL=/library`)
  check(/session_token=/.test(first.headers.get('set-cookie') ?? ''), 'magic link did not sign in')
  const replay = await siteFetch(`/api/auth/magic-link/verify?token=${token}&callbackURL=/library`)
  check(!/session_token=/.test(replay.headers.get('set-cookie') ?? ''), 'magic link worked twice')
})

await browser.close()
if (pageProblems.length) {
  console.error(`Browser console problems:\n  ${[...new Set(pageProblems)].join('\n  ')}`)
  process.exitCode = 1
} else {
  console.log(`All ${results.length} scenarios passed with a clean browser console.`)
}
