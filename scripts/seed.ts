/**
 * Demo data matching the design screens. Idempotent: every seeded row has a
 * fixed id, and re-running replaces the demo school and everything in it,
 * and keeps the demo users. It also removes seeded users whose address has
 * changed. It refuses to run on a database that already has real courses.
 *
 *   pnpm db:seed
 *   pnpm db:seed --courses-only   (only the courses, as drafts; see seedCourses)
 *
 * Admin: jamie@example.com runs "Learn with Jamie".
 * Students: priya@example.com, tom.ellison@example.org, marta@example.net,
 * dev.patel@example.com, chloe.m@example.org, ben.okafor@example.net,
 * sam.reid@example.com, leo.grant@example.org. Sign in as any of them with
 * the dev magic link endpoint.
 *
 * Orders and subscriptions have fake Stripe ids, so refunds and
 * cancellations from the dashboard only work against real test-mode data.
 */
import { and, eq, inArray, like, ne, not, or } from 'drizzle-orm'
import { db } from '#/db'
import { runMigrations } from '#/db/migrate'
import * as t from '#/db/schema'
import { env } from '#/lib/env'
import { logActivity } from '#/server/activity'
import { SCHOOL_ID } from '#/server/school'
import { demoNotes } from './demo-notes'
import { grantEntitlement, revokeEntitlements, setSubscriptionEntitlement } from '#/server/entitlements'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const now = Date.now()
const ago = (ms: number) => new Date(now - ms)
const ahead = (ms: number) => new Date(now + ms)

/** Deterministic fake Bunny Stream guid. */
function videoGuid(n: number): string {
  const hex = n.toString(16).padStart(12, '0')
  return `5eed0000-0000-4000-8000-${hex}`
}

const PEOPLE = [
  { key: 'jamie', name: 'Jamie Barton', email: 'jamie@example.com' },
  { key: 'priya', name: 'Priya Nair', email: 'priya@example.com' },
  { key: 'tom', name: 'Tom Ellison', email: 'tom.ellison@example.org' },
  { key: 'marta', name: 'Marta Kowalska', email: 'marta@example.net' },
  { key: 'dev', name: 'Dev Patel', email: 'dev.patel@example.com' },
  { key: 'chloe', name: 'Chloe Martin', email: 'chloe.m@example.org' },
  { key: 'ben', name: 'Ben Okafor', email: 'ben.okafor@example.net' },
  { key: 'sam', name: 'Sam Reid', email: 'sam.reid@example.com' },
  { key: 'leo', name: 'Leo Grant', email: 'leo.grant@example.org' },
] as const
type PersonKey = (typeof PEOPLE)[number]['key']

type LessonSeed = {
  title: string
  seconds?: number
  status?: t.VideoStatus
  progress?: number
  filename?: string
  free?: boolean
  description?: string
}
type CourseSeed = {
  slug: string
  title: string
  summary: string
  description: string
  outcomesTitle: string
  outcomesBody: string
  price: number
  includedInAllAccess: boolean
  modules: Array<{ title: string; lessons: LessonSeed[] }>
}

const COURSES: CourseSeed[] = [
  {
    slug: 'video-with-bunny-stream',
    title: 'Video with Bunny Stream',
    summary: 'Add video to your app with Bunny Stream: uploads, encoding, signed playback and webhooks.',
    description:
      'A practical course on putting video in a real app. You create a library, upload from the browser, play videos back securely and keep your database in sync with webhooks. The first chapter is free.',
    outcomesTitle: "What you'll build",
    outcomesBody:
      'A course player like this one: uploads straight from the browser, token-signed embeds, thumbnails, and a webhook that marks each video ready.',
    price: 4900,
    includedInAllAccess: true,
    modules: [
      {
        title: 'Getting started',
        lessons: [
          {
            title: 'What Bunny Stream does',
            seconds: 582,
            free: true,
            description:
              'Libraries, encoding, the player and the CDN behind it, and where Stream fits next to the rest of your app.',
          },
          {
            title: 'Your first video library',
            seconds: 724,
            free: true,
            description:
              'Create a library, pick the resolutions you need, and find the keys your app will use to talk to it.',
          },
          { title: 'Uploading from the dashboard and the CLI', seconds: 555, free: true },
        ],
      },
      {
        title: 'Uploads in your app',
        lessons: [
          { title: 'Direct uploads with TUS', seconds: 870 },
          {
            title: 'Encoding and resolutions',
            status: 'processing',
            progress: 64,
            filename: 'encoding-and-resolutions.mp4',
          },
          {
            title: 'Thumbnails and previews',
            status: 'uploading',
            progress: 38,
            filename: 'thumbnails-and-previews.mp4',
          },
          { title: 'Handling failed uploads', status: 'none' },
        ],
      },
      {
        title: 'Playback and security',
        lessons: [
          { title: 'Embedding the player', seconds: 812 },
          { title: 'Signed embed URLs', seconds: 905 },
          { title: 'Token-protected thumbnails', seconds: 1010 },
          { title: 'Webhooks that keep you in sync', seconds: 742 },
          { title: 'Going live', status: 'failed' },
        ],
      },
    ],
  },
  {
    slug: 'typescript-for-javascript-developers',
    title: 'TypeScript for JavaScript developers',
    summary: 'Add TypeScript to the JavaScript you already write, one small step at a time.',
    description:
      'A free course for JavaScript developers who want types without the ceremony. Short lessons, real code.',
    outcomesTitle: "What you'll learn",
    outcomesBody:
      'How to type everyday code, model your data, and move an existing project to TypeScript without stopping work.',
    price: 0,
    includedInAllAccess: true,
    modules: [
      {
        title: 'The basics',
        lessons: [
          { title: 'Why TypeScript', seconds: 402, free: true },
          { title: 'Setting up a project', seconds: 488, free: true },
          { title: 'Types you already use', seconds: 515, free: true },
          { title: 'Functions and return types', seconds: 437, free: true },
          { title: 'Objects and interfaces', seconds: 390, free: true },
          { title: 'Reading compiler errors', seconds: 362, free: true },
        ],
      },
      {
        title: 'Modelling data',
        lessons: [
          { title: 'Union types', seconds: 541, free: true },
          { title: 'Narrowing', seconds: 466, free: true },
          { title: 'Literal types', seconds: 498, free: true },
          { title: 'Generics without fear', seconds: 512, free: true },
          { title: 'Utility types', seconds: 455, free: true },
          { title: 'Typing API responses', seconds: 603, free: true },
        ],
      },
      {
        title: 'Real projects',
        lessons: [
          { title: 'Strict mode', seconds: 580, free: true },
          { title: 'Typing React components', seconds: 622, free: true },
          { title: 'Environment variables', seconds: 571, free: true },
          { title: 'Validating input at runtime', seconds: 640, free: true },
          { title: 'Migrating a JavaScript project', seconds: 498, free: true },
          { title: 'Publishing a typed package', seconds: 530, free: true },
        ],
      },
    ],
  },
  {
    slug: 'full-stack-apps-on-magic-containers',
    title: 'Full-stack apps on Magic Containers',
    summary: 'Ship a full-stack app on bunny.net Magic Containers, with a database, secrets and deploys from GitHub.',
    description:
      'Take an app from your laptop to production on Magic Containers: a small Dockerfile, Bunny Database, environment variables, health checks and deploys on every push.',
    outcomesTitle: "What you'll build",
    outcomesBody:
      'A full-stack TypeScript app running on Magic Containers with Bunny Database, a custom domain and a deploy on every push to main.',
    price: 3900,
    includedInAllAccess: true,
    modules: [
      {
        title: 'Foundations',
        lessons: [
          { title: 'How Magic Containers work', seconds: 610, free: true },
          { title: 'A Dockerfile that stays small', seconds: 520 },
          { title: 'Your first deploy', seconds: 575 },
        ],
      },
      {
        title: 'Data and config',
        lessons: [
          { title: 'Connecting Bunny Database', seconds: 640 },
          { title: 'Secrets and environment variables', seconds: 596 },
          { title: 'Health checks', seconds: 690 },
        ],
      },
      {
        title: 'Production',
        lessons: [
          { title: 'Custom domains and the CDN', seconds: 505 },
          { title: 'Deploying from GitHub Actions', seconds: 560 },
          { title: 'Logs, scaling and rollbacks', seconds: 530 },
        ],
      },
    ],
  },
]

async function upsertUsers(): Promise<Record<PersonKey, string>> {
  await db
    .insert(t.user)
    .values(
      PEOPLE.map((p) => ({
        id: `seed_user_${p.key}`,
        name: p.name,
        email: p.email,
        emailVerified: true,
        role: p.key === 'jamie' ? ('admin' as const) : ('student' as const),
      })),
    )
    .onConflictDoNothing()
  await db.update(t.user).set({ role: 'admin' }).where(eq(t.user.email, 'jamie@example.com'))
  const rows = await db
    .select({ id: t.user.id, email: t.user.email })
    .from(t.user)
    .where(
      inArray(
        t.user.email,
        PEOPLE.map((p) => p.email),
      ),
    )
  const byEmail = new Map(rows.map((r) => [r.email, r.id]))
  return Object.fromEntries(PEOPLE.map((p) => [p.key, byEmail.get(p.email)!])) as Record<PersonKey, string>
}

/**
 * `--courses-only`: just the three demo courses with their modules and
 * lessons (with notes), as drafts with no videos. Nothing is deleted and nothing else is
 * touched (school, users, plans, orders), so it is safe on a live database.
 */
async function seedCourses() {
  const [existing] = await db.select({ id: t.courses.id }).from(t.courses).where(like(t.courses.id, 'seed_%')).limit(1)
  if (existing) throw new Error(`The demo courses are already in this database (${existing.id}).`)
  const school = (await db.select().from(t.school).where(eq(t.school.id, SCHOOL_ID)).limit(1))[0]
  const position = (await db.select({ id: t.courses.id }).from(t.courses)).length

  await db.transaction(async (tx) => {
    for (const [ci, c] of COURSES.entries()) {
      const courseId = `seed_course_${c.slug}`
      await tx.insert(t.courses).values({
        id: courseId,
        slug: c.slug,
        title: c.title,
        summary: c.summary,
        description: c.description,
        outcomesTitle: c.outcomesTitle,
        outcomesBody: c.outcomesBody,
        status: 'draft',
        priceAmount: c.price,
        currency: school?.currency ?? 'gbp',
        includedInAllAccess: c.includedInAllAccess,
        position: position + ci,
      })
      for (const [mi, m] of c.modules.entries()) {
        const moduleId = `${courseId}_m${mi + 1}`
        await tx.insert(t.modules).values({ id: moduleId, courseId, title: m.title, position: mi })
        await tx.insert(t.lessons).values(
          m.lessons.map((l, li) => ({
            id: `${moduleId}_l${li + 1}`,
            courseId,
            moduleId,
            title: l.title,
            description: l.description ?? null,
            content: demoNotes(c.slug, l.title),
            position: li,
            isFreePreview: l.free ?? false,
            videoStatus: 'none' as const,
          })),
        )
      }
    }
  })
  console.log(`Added ${COURSES.length} draft courses without videos: ${COURSES.map((c) => c.title).join(', ')}.`)
}

async function main() {
  if (process.argv.includes('--courses-only')) return seedCourses()

  await runMigrations(db, env.MIGRATIONS_DIR)

  // One deployment serves one school, so the demo only goes into a database
  // that holds nothing but an earlier demo (or the empty school row the app
  // makes on first visit). Anything real stops the seed before it deletes.
  const realRows: Array<[string, { id: string } | undefined]> = [
    [
      'course',
      (
        await db
          .select({ id: t.courses.id })
          .from(t.courses)
          .where(not(like(t.courses.id, 'seed_%')))
          .limit(1)
      )[0],
    ],
    [
      'plan',
      (
        await db
          .select({ id: t.plans.id })
          .from(t.plans)
          .where(not(like(t.plans.id, 'seed_%')))
          .limit(1)
      )[0],
    ],
    [
      'order',
      (
        await db
          .select({ id: t.orders.id })
          .from(t.orders)
          .where(not(like(t.orders.id, 'seed_%')))
          .limit(1)
      )[0],
    ],
    [
      'subscription',
      (
        await db
          .select({ id: t.subscriptions.id })
          .from(t.subscriptions)
          .where(not(like(t.subscriptions.id, 'seed_%')))
          .limit(1)
      )[0],
    ],
    [
      'discount code',
      (
        await db
          .select({ id: t.discountCodes.id })
          .from(t.discountCodes)
          .where(not(like(t.discountCodes.id, 'seed_%')))
          .limit(1)
      )[0],
    ],
  ]
  const found = realRows.find(([, row]) => row)
  if (found) {
    throw new Error(
      `This database already has real data (a ${found[0]}, ${found[1]!.id}). Seed a fresh database instead.`,
    )
  }
  // Children first: orders and subscriptions don't cascade from courses and plans.
  for (const table of [
    t.discountRedemptions,
    t.discountCodes,
    t.checkoutSessions,
    t.progress,
    t.entitlements,
    t.orders,
    t.subscriptions,
    t.stripeCustomers,
    t.plans,
    t.uploads,
    t.courses,
    t.activity,
    t.school,
  ]) {
    await db.delete(table)
  }
  // Seeded users whose demo address has since changed (cascades to their
  // sessions).
  await db
    .delete(t.user)
    .where(or(...PEOPLE.map((p) => and(eq(t.user.id, `seed_user_${p.key}`), ne(t.user.email, p.email)))))

  const users = await upsertUsers()

  await db.insert(t.school).values({
    id: SCHOOL_ID,
    name: 'Learn with Jamie',
    tagline: 'Practical courses on TypeScript and building on bunny.net',
    description:
      'Short, practical courses by Jamie Barton on TypeScript, video and shipping full-stack apps on bunny.net. Start with the free TypeScript course.',
    brandColor: '#C2007F',
    currency: 'gbp',
    gracePeriodDays: 7,
    allAccessAutoInclude: true,
    createdAt: ago(120 * DAY),
  })

  const courseIds: Record<string, string> = {}
  const lessonIds: Record<string, string[]> = {}
  let video = 1
  for (const [ci, c] of COURSES.entries()) {
    const courseId = `seed_course_${c.slug}`
    courseIds[c.slug] = courseId
    lessonIds[c.slug] = []
    await db.insert(t.courses).values({
      id: courseId,
      slug: c.slug,
      title: c.title,
      summary: c.summary,
      description: c.description,
      outcomesTitle: c.outcomesTitle,
      outcomesBody: c.outcomesBody,
      status: 'published',
      priceAmount: c.price,
      currency: 'gbp',
      includedInAllAccess: c.includedInAllAccess,
      position: ci,
      publishedAt: ago((90 - ci * 20) * DAY),
      createdAt: ago((100 - ci * 20) * DAY),
    })
    for (const [mi, m] of c.modules.entries()) {
      const moduleId = `${courseId}_m${mi + 1}`
      await db.insert(t.modules).values({ id: moduleId, courseId, title: m.title, position: mi })
      await db.insert(t.lessons).values(
        m.lessons.map((l, li) => {
          const status = l.status ?? 'ready'
          const id = `${moduleId}_l${li + 1}`
          lessonIds[c.slug]!.push(id)
          const hasVideo = status !== 'none'
          return {
            id,
            courseId,
            moduleId,
            title: l.title,
            description: l.description ?? null,
            content: demoNotes(c.slug, l.title),
            position: li,
            isFreePreview: l.free ?? false,
            videoId: hasVideo ? videoGuid(video++) : null,
            videoFilename: hasVideo
              ? (l.filename ??
                `${l.title
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/-$/, '')}.mp4`)
              : null,
            videoStatus: status,
            encodeProgress: status === 'ready' ? 100 : (l.progress ?? 0),
            durationSeconds: status === 'ready' ? (l.seconds ?? null) : null,
          }
        }),
      )
    }
  }

  const stream = lessonIds['video-with-bunny-stream']!
  await db.insert(t.attachments).values({
    id: 'seed_attachment_webhook_payload',
    lessonId: stream[4]!,
    name: 'webhook-payload.json',
    storagePath: 'attachments/webhook-payload.json',
    sizeBytes: 4096,
    contentType: 'application/json',
  })

  const monthly = 'seed_plan_all_access_month'
  const yearly = 'seed_plan_all_access_year'
  await db.insert(t.plans).values([
    {
      id: monthly,
      name: 'All access',
      description: 'Every course, including new ones. Cancel any time.',
      amount: 1200,
      currency: 'gbp',
      interval: 'month',
    },
    {
      id: yearly,
      name: 'All access',
      description: 'Every course, including new ones. Two months free.',
      amount: 12000,
      currency: 'gbp',
      interval: 'year',
    },
  ])

  // periodStart/periodEnd are the current period as Stripe reports it;
  // paidThrough is the end of the last paid period. Marta's renewal failed
  // three days ago, so Stripe has moved her period on but she has paid
  // only up to its start: access runs to then plus the grace period.
  const subs: Array<{
    who: PersonKey
    plan: string
    status: string
    periodStart: Date
    periodEnd: Date
    paidThrough: Date
    cancelAtPeriodEnd?: boolean
    created: Date
  }> = [
    {
      who: 'priya',
      plan: monthly,
      status: 'active',
      periodStart: ago(9 * MIN),
      periodEnd: ahead(30 * DAY),
      paidThrough: ahead(30 * DAY),
      created: ago(9 * MIN),
    },
    {
      who: 'sam',
      plan: yearly,
      status: 'active',
      periodStart: ago(110 * DAY),
      periodEnd: ahead(255 * DAY),
      paidThrough: ahead(255 * DAY),
      created: ago(110 * DAY),
    },
    {
      who: 'marta',
      plan: monthly,
      status: 'past_due',
      periodStart: ago(3 * DAY),
      periodEnd: ahead(27 * DAY),
      paidThrough: ago(3 * DAY),
      created: ago(63 * DAY),
    },
    {
      who: 'leo',
      plan: monthly,
      status: 'active',
      periodStart: ago(22 * DAY),
      periodEnd: ahead(8 * DAY),
      paidThrough: ahead(8 * DAY),
      cancelAtPeriodEnd: true,
      created: ago(52 * DAY),
    },
  ]
  for (const s of subs) {
    const [row] = await db
      .insert(t.subscriptions)
      .values({
        id: `seed_sub_${s.who}`,
        userId: users[s.who],
        planId: s.plan,
        stripeSubscriptionId: `sub_seed_${s.who}`,
        stripeCustomerId: `cus_seed_${s.who}`,
        status: s.status,
        currentPeriodStart: s.periodStart,
        currentPeriodEnd: s.periodEnd,
        paidThrough: s.paidThrough,
        cancelAtPeriodEnd: s.cancelAtPeriodEnd ?? false,
        createdAt: s.created,
      })
      .returning()
    await db.insert(t.stripeCustomers).values({
      userId: users[s.who],
      stripeCustomerId: `cus_seed_${s.who}`,
    })
    await setSubscriptionEntitlement(db, row!)
  }

  const orders: Array<{
    who: PersonKey
    course: string
    status: t.OrderStatus
    created: Date
  }> = [
    { who: 'tom', course: 'full-stack-apps-on-magic-containers', status: 'paid', created: ago(1 * HOUR) },
    { who: 'chloe', course: 'full-stack-apps-on-magic-containers', status: 'refunded', created: ago(8 * DAY) },
    { who: 'priya', course: 'video-with-bunny-stream', status: 'paid', created: ago(40 * DAY) },
  ]
  for (const o of orders) {
    const course = COURSES.find((c) => c.slug === o.course)!
    const orderId = `seed_order_${o.who}_${o.course}`
    await db.insert(t.orders).values({
      id: orderId,
      userId: users[o.who],
      courseId: courseIds[o.course]!,
      stripeCheckoutSessionId: `cs_seed_${o.who}_${o.course}`,
      stripePaymentIntentId: `pi_seed_${o.who}_${o.course}`,
      amount: course.price,
      currency: 'gbp',
      status: o.status,
      createdAt: o.created,
      updatedAt: o.status === 'refunded' ? ago(1 * DAY) : o.created,
    })
    await grantEntitlement(db, {
      userId: users[o.who],
      scope: 'course',
      courseId: courseIds[o.course]!,
      source: 'purchase',
      sourceId: orderId,
    })
    if (o.status === 'refunded') {
      await revokeEntitlements(db, {
        source: 'purchase',
        sourceId: orderId,
        reason: 'refunded',
      })
    }
  }

  await grantEntitlement(db, {
    userId: users.ben,
    scope: 'course',
    courseId: courseIds['video-with-bunny-stream']!,
    source: 'grant',
  })
  await grantEntitlement(db, {
    userId: users.dev,
    scope: 'course',
    courseId: courseIds['typescript-for-javascript-developers']!,
    source: 'free',
  })

  // Progress: watch the first N ready lessons of a course
  const lessonRows = await db
    .select({
      id: t.lessons.id,
      courseId: t.lessons.courseId,
      duration: t.lessons.durationSeconds,
    })
    .from(t.lessons)
  const lessonsByCourse = (slug: string) => lessonIds[slug]!.map((id) => lessonRows.find((l) => l.id === id)!)
  async function watch(who: PersonKey, slug: string, completed: number, lastActive: Date, partial = true) {
    const list = lessonsByCourse(slug).filter((l) => l.duration)
    const values = list.slice(0, completed + (partial ? 1 : 0)).map((l, i) => {
      const done = i < completed
      const duration = l.duration ?? 600
      return {
        userId: users[who],
        courseId: l.courseId,
        lessonId: l.id,
        positionSeconds: done ? duration : Math.floor(duration * 0.4),
        durationSeconds: duration,
        completedAt: done ? new Date(lastActive.getTime() - (completed - i) * HOUR) : null,
        updatedAt: new Date(lastActive.getTime() - (completed - i) * 10 * MIN),
      }
    })
    if (values.length) await db.insert(t.progress).values(values)
  }
  await watch('priya', 'full-stack-apps-on-magic-containers', 5, ago(2 * HOUR))
  await watch('priya', 'video-with-bunny-stream', 6, ago(3 * DAY), false)
  await watch('priya', 'typescript-for-javascript-developers', 18, ago(20 * DAY), false)
  await watch('tom', 'full-stack-apps-on-magic-containers', 9, ago(1 * DAY), false)
  await watch('marta', 'typescript-for-javascript-developers', 7, ago(3 * DAY))
  await watch('dev', 'typescript-for-javascript-developers', 3, ago(5 * DAY))
  await watch('ben', 'video-with-bunny-stream', 2, ago(14 * DAY))
  await watch('sam', 'video-with-bunny-stream', 8, ago(6 * HOUR))

  // Recent activity (newest last so ids sort sensibly)
  const feed: Array<{ type: string; title: string; detail: string; at: Date }> = [
    { type: 'school.created', title: 'School created', detail: env.SITE_DOMAIN, at: ago(120 * DAY) },
    {
      type: 'access.granted',
      title: 'Access granted to Ben Okafor',
      detail: 'Video with Bunny Stream',
      at: ago(16 * DAY),
    },
    { type: 'order.refunded', title: 'Refund issued', detail: '£39 · access removed', at: ago(1 * DAY) },
    {
      type: 'video.ready',
      title: '"Direct uploads with TUS" finished encoding',
      detail: 'Bunny Stream',
      at: ago(3 * HOUR),
    },
    { type: 'order.paid', title: 'Full-stack apps on Magic Containers bought', detail: '£39', at: ago(1 * HOUR) },
    { type: 'subscription.created', title: 'New All access subscriber', detail: '£12 a month', at: ago(9 * MIN) },
  ]
  for (const item of feed) {
    await logActivity(db, {
      type: item.type,
      title: item.title,
      detail: item.detail,
      createdAt: item.at,
    })
  }

  console.log(
    [
      'Seeded Learn with Jamie.',
      `  Storefront: http://${env.SITE_DOMAIN}`,
      `  Admin:      http://${env.SITE_DOMAIN}/admin (sign in as jamie@example.com)`,
    ].join('\n'),
  )
}

await main()
