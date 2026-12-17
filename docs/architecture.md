# Architecture

One Node server serves the whole site. It runs as a container on bunny.net
Magic Containers behind a CDN endpoint (a pull zone), and keeps no local
state: data lives in Bunny Database, files in Bunny Storage, video in Bunny
Stream.

**Requests.** Every request is normalised once in `src/server.ts`: the
visitor host is `CDN-Host` (Bunny's CDN sends that, not `X-Forwarded-Host`),
then `X-Forwarded-Host`, then `Host`, and the protocol comes from
`X-Forwarded-Proto`. The request is rebuilt with that origin so Better Auth's
origin checks and `getRequest().url` see the real one.

**The school.** There is one school per deployment. Its name, branding,
currency and subscription settings are the single row of the `school` table,
created on first use and named by the setup screen (`getSchool()` in
`src/server/school.ts`, cached for 30 seconds and cleared when they change).
Nothing else in the schema is scoped by it.

**Admins and students.** Every user has a `role`, `admin` or `student`
(the default), on the `user` row (`src/server/admins.ts`). Until there is an
admin, every page redirects to `/setup`, which only opens with the one-time
setup code the server prints on start (kept in the `secrets` table and
deleted once used). The first verified email to finish setup becomes the
admin (`claimFirstAdmin`, a single conditional update, so two racing claims
cannot both win). There is no screen for adding more admins yet; to add one,
set `role = 'admin'` on their user row.

**Auth.** One Better Auth instance with magic links only (`src/server/auth.ts`),
cookies on `SITE_DOMAIN`. Better Auth's per-IP limits are kept in the
database (`rate_limit`) so every container shares them, keyed on
`X-Real-IP`, which Bunny's CDN sets; on top, each address gets at most 5
sign-in links an hour (`rate_limit_counters`). Guards in
`src/server/session.ts`: `getSessionUser`, `requireUser`, `getSiteContext`,
`requireSiteUser` and `requireAdmin` (dashboard: signed out goes to
`/sign-in`, anyone but an admin gets a 404). Call them in every server
function; route layouts expose them to pages through router context
(`src/server/guards.ts`).

**The one entitlement check.** Whether someone can watch a lesson is decided
only by `src/server/entitlements.ts` (`canAccessCourse`, `canWatchLesson`),
which reads only the `entitlements` table. Purchases, subscriptions, manual
grants and free enrolment all become rows there.

**Webhook-driven access.** Entitlements change only from Stripe webhooks,
manual grants by an admin, or free enrolment. A checkout success page never
grants access; it waits for the webhook. Payments are ordinary charges on
your own Stripe account.

## Project layout

```
src/
  server.ts              custom server entry: host normalisation, no-store, migrations
  router.tsx             router setup
  routes/
    _site/               storefront (pathless layout): /, /courses/$slug, /all-access,
                         /sign-in, /sign-out, /library, /learn/..., /checkout/success
    admin/               the admin dashboard
    api/                 auth, Stripe and Stream webhooks, attachments, health, dev mailbox
  components/ui/         shadcn/ui components (components.json), plus Field, Notice, PageHeader, Stat, ...
  components/shells/     DashboardShell, StorefrontShell + BrandScope
  db/                    schema.ts (data model), index.ts (client), migrate.ts
  lib/                   isomorphic helpers: env (server-only), id, money, format, hosts, cn, brand
  server/                server-only: auth, session guards, the school, entitlements, email,
                         activity, checkout, bunny/ (Stream, Storage over S3, CDN signing),
                         courses/, payments/, storefront/, platform/
  styles/app.css         Tailwind v4 theme tokens, under shadcn's names (primary, muted, accent, ...)
drizzle/                 generated SQL migrations (shipped with the server)
scripts/                 migrate.ts, seed.ts
tests/                   vitest; tests/helpers/db.ts has createTestDb() and factories
Dockerfile, bunny.jsonc  container image and Magic Containers config
.github/workflows/       ci.yml (typecheck, test, build), deploy.yml (GHCR, Magic Containers)
```

## Courses and video

Code: `src/server/courses/` (logic, server functions, uploads, video
lifecycle), `src/server/bunny/s3.ts` (SigV4 signing and the storage client),
`src/components/courses/` (the builder), `src/routes/admin/courses/` and
`src/routes/api/bunny/stream-webhook.ts`.

- **Builder** (`/admin/courses/$courseId`): modules and lessons with drag
  and drop, details, pricing and autosave. "Preview" opens the course on the
  storefront (an admin sees drafts there too).
- **Publishing** needs at least one lesson with a ready video, and a paid
  course also needs Stripe configured (`STRIPE_SECRET_KEY`). The builder shows which one is
  missing; the server enforces the same rule (`publishCourse`).
- **Video**: one Stream library holds every lesson video. The browser uploads straight to Stream with TUS
  using a signature the server issues after checking the lesson exists and
  the caller is an admin. The lesson moves `uploading` > `processing` > `ready`
  (or `failed`) through the Stream webhook, which verifies the signature with
  the library's read-only key and dedupes on `EventId`; the builder also polls
  Stream while a video is in flight. Players get embed URLs signed only after
  `canWatchLesson`.
- **Files**: thumbnails, logos (PNG, JPEG or WebP, 5 MB) and lesson
  attachments (50 MB) go from the browser straight to Bunny Storage over its
  S3-compatible API; no file bytes pass through the app.
  1. `createUploadFn` checks the caller is an admin, the lesson or course
     exists, and the declared size and type. The server picks the key (`lessons/`,
     `images/` or `uploads/`) and the exact `Content-Type`, records a pending row
     in `uploads` (rate limited to 300 an hour) and returns a 10
     minute presigned `PUT` for a staging key.
  2. The browser `PUT`s the file there with `XMLHttpRequest` (progress,
     Cancel).
  3. `confirmUploadFn` checks what arrived: the object must exist, be within
     the limit and match the declared size. It is copied inside the zone to
     its final key, which the browser never had a URL for, and checked again
     there; images must really be PNG, JPEG or WebP by their first bytes (SVG
     is refused). On any failure both copies are deleted and the upload is
     rejected with a message the builder shows. Otherwise the attachment,
     thumbnail or logo points at the final key and the file it replaces is
     deleted. Calling it twice is safe.

  Attachments of any other type are stored as `application/octet-stream`,
  and names ending in an active-content extension are stored as `.bin`.
  Uploads never confirmed (a closed tab, a cancel) are deleted, with their
  objects, the next time an upload starts a day or more later.
  Downloads do not use S3: files are served from the token-auth pull zone
  with signed URLs, as before (S3 object metadata is not used by pull zones).

Env: `BUNNY_STREAM_LIBRARY_ID`, `BUNNY_STREAM_API_KEY`,
`BUNNY_STREAM_READ_ONLY_API_KEY`, `BUNNY_STREAM_EMBED_TOKEN_KEY`,
`BUNNY_STREAM_CDN_HOSTNAME` for video; `BUNNY_STORAGE_ZONE`,
`BUNNY_STORAGE_PASSWORD`, `BUNNY_STORAGE_REGION`, `BUNNY_STORAGE_CDN_HOSTNAME`,
`BUNNY_CDN_TOKEN_KEY` for files. Without them the builder says uploads are not
configured and everything else works.

Uploads can be tried locally against any S3-compatible server that verifies
Signature Version 4 and answers CORS: set `BUNNY_STORAGE_S3_ENDPOINT` to its
origin (plain `http://127.0.0.1:...` is accepted while `SITE_DOMAIN` is a
localhost host), `BUNNY_STORAGE_ZONE` to the bucket, `BUNNY_STORAGE_PASSWORD`
to the secret and `BUNNY_STORAGE_REGION` to `de`. Uploaded images will not
display unless the CDN settings point at something that serves the bucket.

Testing locally: Stream cannot reach `localhost`, so either expose the server
(`cloudflared`, `ngrok`) and point the library webhook at it, or post a signed
webhook yourself. The signature is the hex HMAC-SHA256 of the raw body with
the read-only key:

```sh
BODY='{"VideoLibraryId":123,"VideoGuid":"<lessons.video_id>","Status":3}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$BUNNY_STREAM_READ_ONLY_API_KEY" -r | cut -d' ' -f1)
curl -X POST http://localhost:3000/api/bunny/stream-webhook \
  -H 'content-type: application/json' \
  -H 'x-bunnystream-signature-version: v1' \
  -H 'x-bunnystream-signature-algorithm: hmac-sha256' \
  -H "x-bunnystream-signature: $SIG" -d "$BODY"
```

`Status` 3 or 4 is ready, 5 or 8 failed, 1, 2, 6 and 7 processing.
`VideoLibraryId` must match `BUNNY_STREAM_LIBRARY_ID`.

## Payments

Code: `src/server/payments/` (checkout sessions, webhooks, admin actions,
discounts, dashboard data), `src/server/checkout.ts` (the storefront's buy,
subscribe, billing and free enrolment server functions), the Overview,
Students, Subscriptions and Discounts pages, and
`src/routes/api/stripe/webhook.ts`.

- **Selling**: charges on your Stripe account. A course is a Checkout Session
  with inline price data; All access is a subscription on a Product and Price
  created lazily on your account. Stripe's processing fees are the only fees.
- **Access** changes only in the webhook (see "Webhook-driven access" above):
  every event is stored in `webhook_events` first (duplicates answer 200
  straight away), then the handler re-reads the object from Stripe and
  upserts orders, subscriptions and entitlements. `/checkout/success` only
  polls until the webhook has landed.
- **Admin actions**: grant access by email, revoke a grant or free
  enrolment, refund an order, cancel a subscription, edit the All access plan
  and its grace period. Refunds remove access when `charge.refunded` arrives.
  Grant emails are limited to 100 a day (the grant itself always happens).
- **Discount codes**: percent or amount off, for one course, All access or
  everything, with optional expiry and redemption limits. A code becomes a
  Stripe coupon on first use; on a subscription it takes money off the first
  payment only.
- **Prices**: course and plan prices must be at least Stripe's minimum charge
  for the school's currency (`minimumChargeAmount` in `src/lib/money.ts`; All
  access also at least one whole unit), and zero-decimal currencies such as
  JPY take whole amounts only.
- **Double purchases**: a second Buy or Subscribe press within 30 minutes
  reuses the still-open Checkout Session (`checkout_sessions`), and once one
  is paid a new one is refused until the webhook lands. An `incomplete`
  subscription counts as existing. If a student still ends up with two live
  All access subscriptions, the activity feed says so.

Without `STRIPE_SECRET_KEY` the storefront says "Not on sale yet" for paid
courses; free courses and manual grants work. Testing locally with a
test-mode key: run `stripe listen` ([deploying, step 6](deploying.md#6-stripe)), then buy with
`4242 4242 4242 4242`. The handlers are covered by unit tests with a fake
Stripe client (`tests/payments/`).

## Storefront

Code: `src/routes/_site/` (pages), `src/server/storefront/` (page data,
lesson access, media signing), `src/components/storefront/` and
`src/components/shells/storefront-shell.tsx`.

| Path | Page |
| --- | --- |
| `/` | Courses, the All access offer |
| `/courses/{slug}` | Course page: outline, free preview, buy, subscribe or enrol |
| `/all-access` | Plan page |
| `/sign-in` | Magic link sign in, for students and admins |
| `/library` | My courses with progress and billing |
| `/learn/{courseSlug}/{lessonId}` | Lesson player, or the locked state |
| `/checkout/success` | Waits for the webhook after Stripe Checkout |
| `/api/attachments/{id}` | Attachment download (needs the course, even on a free preview; then a 15 minute signed URL) |

Signed-out visitors who press Buy, Subscribe or Enrol go to `/sign-in` and
come back with the intent, which then runs. The header shows the school's logo
when one is uploaded (else a square in the brand colour), and every primary
button uses the brand colour. When an admin is signed in, the header also
links to the dashboard. The player saves progress every 10 seconds of
playback, on pause, at the end and when the page is left; "Mark complete"
works without video.

## End-to-end smoke test

`tests/e2e/smoke.mjs` drives a running server with Playwright: an admin
signs in, builds and publishes a course, a student enrols, the admin grants
and revokes access, the paid flow runs up to the Stripe boundary, both
webhook routes are called with signed requests, and the dashboard guard and
cache headers are checked. It needs Playwright installed (it is not a
dependency of this repo), a freshly seeded database, dummy integration keys,
the seeded admin (`jamie@example.com`, or set `ADMIN_EMAIL`) and the dev mailbox
(`ENABLE_DEV_MAILBOX=true`); the header of the file has the exact commands.

## Running several containers

State that must agree across instances lives in the database: sessions,
magic-link tokens, Better Auth's rate limits (`rate_limit`), the per-address
and daily email limits (`rate_limit_counters`), webhook claims
(`webhook_events`) and Checkout Session reuse. What stays per process: the
cached school row (30 seconds, so a name or branding change can take that
long to show on other instances) and the Stripe client.
