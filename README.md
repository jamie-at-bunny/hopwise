# Hopwise

![Hopwise](.github/cover.png)

A course site for one educator, which you deploy yourself on bunny.net. You
upload video to Bunny Stream, sell single courses or an All access
subscription, and get paid straight into your own Stripe account. Students
sign in with a magic link, watch, and pick up where they left off. No
platform fee and no middleman: the code, the data and the Stripe account are
all yours.

What you get:

- **A storefront** at your domain: course pages with free previews, an All
  access plan page, discount codes at checkout, a student library with
  progress and billing, and a lesson player with notes and attachments.
- **A dashboard** at `/admin`: course builder (modules, lessons, drag and
  drop, autosave, direct uploads), students (grant, revoke, refund, CSV
  export), subscriptions, discount codes, an activity feed, branding and
  settings.
- **Payments** through your own Stripe account: one-off purchases and
  monthly or yearly All access, with refunds, disputes and failed renewals
  handled from webhooks.

Stack: TanStack Start (React 19, Vite, nitro Node server), Tailwind CSS v4,
shadcn/ui, drizzle-orm on libSQL (Bunny Database in production, a SQLite file locally),
Better Auth magic links, Stripe, Bunny Stream and Storage, Resend, vitest.
Node 22 and pnpm.

## Quick start

```sh
pnpm i
cp .env.example .env          # every value has a working local default
pnpm db:migrate && pnpm db:seed
pnpm dev                      # http://localhost:3000 (PORT=3100 pnpm dev for another port)
```

Then open `http://localhost:3000/sign-in`, enter `jamie@example.com` (the
seeded admin) and follow the link (see "Signing in locally" below). An admin
lands on the dashboard; anyone else who signs in is a student.

If you change the port, set `SITE_DOMAIN` to match (`SITE_DOMAIN=localhost:3100`).
With a localhost `SITE_DOMAIN` no `BETTER_AUTH_SECRET` is needed; on any other
`SITE_DOMAIN` the server refuses to start without a real one.

| URL | What |
| --- | --- |
| `http://localhost:3000` | Storefront |
| `http://localhost:3000/sign-in` | Sign in (admins and students) |
| `http://localhost:3000/admin` | Dashboard (admins only) |
| `http://localhost:3000/api/health` | Health check |

### Signing in locally

There are no passwords. Without `RESEND_API_KEY`, emails are printed to the
server console. `pnpm dev` also turns on the dev mailbox
(`ENABLE_DEV_MAILBOX=true`): sign-in links appear in the logged emails and the
latest one per address is served at `/api/dev/last-magic-link`:

```sh
# 1. request a link at /sign-in, then:
curl 'http://localhost:3000/api/dev/last-magic-link?email=jamie@example.com'
# -> { "url": "http://localhost:3000/api/auth/magic-link/verify?token=..." }
# 2. open that URL in the same browser
```

Without the flag, links are redacted from the log and the endpoint is a 404.
It is also off whenever `NODE_ENV=production` or `RESEND_API_KEY` is set, so
it cannot be switched on in a deployment. To try the production build
locally: `pnpm build && ENABLE_DEV_MAILBOX=true pnpm start`. Each address gets
at most 5 sign-in links an hour; more requests answer normally but send
nothing.

The seed creates the Learn with Jamie school. `jamie@example.com` is its admin. Students: `priya@example.com` (All access + a purchase),
`tom.ellison@example.org` (bought one course), `marta@example.net` (All
access, payment failing, in grace period), `dev.patel@example.com` (free
course), `chloe.m@example.org` (refunded), `ben.okafor@example.net` (granted
by the admin), `sam.reid@example.com` (yearly), `leo.grant@example.org`
(cancels at period end). Stripe is not configured in the seed.

To make the site yours, start from an empty database instead of the seed.
On start the server prints a one-time setup link to its log:

```
[setup] This site has no admin yet. Open http://localhost:3000/setup?code=... to set it up.
```

Open it, enter your school's name and your email, follow the link you are
sent, and you are the admin. Without the code the setup screen stays closed,
so nobody who finds a fresh deployment before you can claim it. The code
stops working once it has been used.

### Scripts

| Script | Does |
| --- | --- |
| `pnpm dev` | Dev server on `PORT` (default 3000), with the dev mailbox on |
| `pnpm build` / `pnpm start` | Production build to `.output/`, then `node .output/server/index.mjs` |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` / `pnpm format` | Biome: check formatting and lint rules / fix what it can |
| `pnpm test` | vitest (unit tests against throwaway databases) |
| `pnpm db:generate` | Generate a SQL migration in `drizzle/` from `src/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations (the server also does this on start) |
| `pnpm db:seed` | Seed the demo school, Learn with Jamie, with `jamie@example.com` as its admin. Refuses when the database already has a school with courses |

Dependencies are pinned to exact versions (`.npmrc` has `save-exact=true`).

## Environment variables

Everything is read and validated once in `src/lib/env.ts`; `.env.example`
has the same list with comments. In production you need
`BETTER_AUTH_SECRET` and `SITE_DOMAIN`. A missing integration
switches off its feature and the UI shows a "not configured" state instead of
failing.

| Variable | Default | Purpose |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | dev value on localhost only | Signs sessions. `openssl rand -base64 32`. Refused at startup when missing, shorter than 32 characters or a published dev value, unless `SITE_DOMAIN` is a localhost host |
| `SITE_DOMAIN` | `localhost:3000` | The host the site is served on, `host[:port]`, no scheme. Required in production, except on Magic Containers once it provides `BUNNYNET_MC_CDN_ENDPOINT` (the app's CDN endpoint), which is used when this is empty |
| `PORT` | `3000` | Port the server listens on |
| `BUNNY_DATABASE_URL` | | `libsql://<id>.lite.bunnydb.net` |
| `BUNNY_DATABASE_AUTH_TOKEN` | | Full access token for that database |
| `DATABASE_URL` | `file:./local.db` | Fallback when `BUNNY_DATABASE_URL` is empty |
| `RUN_MIGRATIONS` | `true` | Apply `drizzle/` migrations on start |
| `MIGRATIONS_DIR` | | Where `drizzle/` is at runtime, if not next to the server |
| `STRIPE_SECRET_KEY` | | Your Stripe secret key (`sk_live_...` / `sk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | | Optional. Signing secret of a webhook endpoint you created yourself. Unset, the server creates the endpoint on your Stripe account and keeps its secret in the database |
| `BUNNY_STREAM_LIBRARY_ID` | | Your Stream library |
| `BUNNY_STREAM_API_KEY` | | That library's API key |
| `BUNNY_STREAM_READ_ONLY_API_KEY` | | Library read-only key; verifies Stream webhook signatures |
| `BUNNY_STREAM_EMBED_TOKEN_KEY` | | Signs player embed URLs. Without it lessons do not play (except on localhost in development) |
| `BUNNY_STREAM_CDN_HOSTNAME` | | The library's pull zone host (`vz-....b-cdn.net`). Courses without an uploaded image show their first ready video's thumbnail from it |
| `BUNNY_STORAGE_ZONE` | | Storage zone name (the S3 access key id). The zone must have S3 compatibility |
| `BUNNY_STORAGE_PASSWORD` | | Storage zone password, FTP and API access (the S3 secret) |
| `BUNNY_STORAGE_REGION` | `de` | The zone's primary region, one of `de`, `uk`, `ny`, `la`, `sg`, `se`, `jh`, `syd`. The server refuses to start with any other value |
| `BUNNY_STORAGE_S3_ENDPOINT` | | Testing and S3-compatible alternatives only: replaces `https://{region}-s3.storage.bunnycdn.com`. Must be https unless `SITE_DOMAIN` is a localhost host |
| `BUNNY_STORAGE_CDN_HOSTNAME` | | Token-auth pull zone in front of the storage zone. Must not be under `SITE_DOMAIN` (a startup warning says so) |
| `BUNNY_CDN_TOKEN_KEY` | | That pull zone's token authentication key |
| `RESEND_API_KEY` | | Without it, emails go to the server log (sign-in links redacted) |
| `EMAIL_FROM` | `Courses <onboarding@resend.dev>` | Sender for magic links and receipts. The display name is replaced by the school's name, quoted |
| `ENABLE_DEV_MAILBOX` | `false` | Local development only (`pnpm dev` sets it): shows sign-in links in the log and serves `/api/dev/last-magic-link`. Ignored with `NODE_ENV=production` or `RESEND_API_KEY` |

Feature switches (`features` in `src/lib/env.ts`): Stripe needs
`STRIPE_SECRET_KEY` (and the webhook secret for access to change), Stream
uploads need the library id and API key, Stream playback also needs
`BUNNY_STREAM_EMBED_TOKEN_KEY` (unsigned embeds are only ever produced on a
localhost `SITE_DOMAIN` outside production), Storage needs all four storage
and CDN variables.

The environment is checked when the server starts (`src/nitro/check-env.ts`):
a bad `BETTER_AUTH_SECRET`, `BUNNY_STORAGE_REGION` or
`BUNNY_STORAGE_S3_ENDPOINT` stops it with the reason, and settings that boot
but are probably wrong are logged as `[config]` warnings (Stream without the embed token key, `BUNNY_STORAGE_CDN_HOSTNAME` under `SITE_DOMAIN`,
a `BUNNY_STORAGE_S3_ENDPOINT` override, an ignored `ENABLE_DEV_MAILBOX`).

## Deploying on bunny.net

There are three ways in. Each ends the same way: open the one-time setup link
the app prints to its log (`[setup] ... /setup?code=...`) and you become the
site's admin.

### With the Deploy button

[**Deploy on bunny.net**](https://dash.bunny.net/deploy?name=Hopwise&description=Sell%20video%20courses%20from%20your%20own%20domain%3A%20Bunny%20Stream%2C%20Stripe%20and%20magic-link%20sign-in.&repo=https%3A%2F%2Fgithub.com%2Fnotrab%2Fhopwise&c.0.name=app&c.0.image=ghcr.io%2Fnotrab%2Fhopwise%3Alatest&c.0.cdn=3000&c.0.env.BETTER_AUTH_SECRET=%7B%7Bgenerate%3Aauthsecret%7D%7D&c.0.env.SITE_DOMAIN=&c.0.env.BUNNY_DATABASE_URL=&c.0.env.BUNNY_DATABASE_AUTH_TOKEN=&c.0.env.RESEND_API_KEY=&c.0.env.EMAIL_FROM=&c.0.env.STRIPE_SECRET_KEY=&c.0.env.BUNNY_STREAM_LIBRARY_ID=&c.0.env.BUNNY_STREAM_API_KEY=&c.0.env.BUNNY_STREAM_READ_ONLY_API_KEY=&c.0.env.BUNNY_STREAM_EMBED_TOKEN_KEY=&c.0.env.BUNNY_STREAM_CDN_HOSTNAME=&c.0.env.BUNNY_STORAGE_ZONE=&c.0.env.BUNNY_STORAGE_PASSWORD=&c.0.env.BUNNY_STORAGE_REGION=&c.0.env.BUNNY_STORAGE_CDN_HOSTNAME=&c.0.env.BUNNY_CDN_TOKEN_KEY=)

This creates a Magic Containers app from the published image
(`ghcr.io/notrab/hopwise:latest`) with a CDN endpoint and a generated
`BETTER_AUTH_SECRET`. Every other variable is on the deploy page, empty.
Three groups are needed before the site can start and finish setup:

| Variable | Value |
| --- | --- |
| `SITE_DOMAIN` | Your own domain (`learn.example.com`, attached in step 5), or leave it empty, deploy, and set it to the `b-cdn.net` hostname the app's CDN endpoint gets. Once Magic Containers provides `BUNNYNET_MC_CDN_ENDPOINT`, leaving it empty is enough: the site uses its CDN endpoint |
| `BUNNY_DATABASE_URL`, `BUNNY_DATABASE_AUTH_TOKEN` | Create a Bunny Database with a full access token (step 1). The server will not start on a real domain without a database |
| `RESEND_API_KEY`, `EMAIL_FROM` | From Resend (step 7). Without them nobody can be emailed a sign-in link, so setup cannot finish |

Leave the Stripe, Stream and Storage variables empty to start with; each
feature switches on once its keys are filled in (steps 2, 3 and 6). Then open
the setup link from the app's logs.

### With the bunny CLI

`bunny.jsonc` describes the app (container, CDN endpoint, readiness probe),
so `bunny apps deploy` creates it. The database, storage zone and Stream
library are separate resources the config file cannot declare, so they are
created first. Put each value into a `.env.production` file as you go (it is
gitignored), then push it to the app.

```sh
bunny login

# 1. Database: prints its URL and a full access token
bunny db create --name hopwise --primary DE --token --no-link --no-save-env --template none

# 2. Storage zone with S3 (it cannot be switched on later) and a pull zone,
#    then token authentication on that pull zone
bunny storage zones create hopwise-files --region DE --s3 --pull-zone --no-link --connection s3
bunny api POST /pullzone/<storage-pull-zone-id> --body '{"ZoneSecurityEnabled":true}'

# 3. Stream library with signed playback and the encoding webhook
bunny stream libraries create hopwise --player-version 2 --no-link --no-save-env --no-add-videos \
  --encoding-tier free --resolutions 240p,360p,480p,720p,1080p
bunny stream libraries security update <library-id> --embed-token --cdn-token
bunny api POST /videolibrary/<library-id> \
  --body '{"WebhookUrl":"https://learn.example.com/api/bunny/stream-webhook","KeepOriginalFiles":false}'
bunny api GET "/videolibrary/<library-id>?includeAccessKey=true"
bunny api GET /pullzone/<stream-pull-zone-id>

# 4. The app, from the published image (no Docker needed), and its variables
bunny apps deploy ghcr.io/notrab/hopwise:latest --name hopwise --region DE
bunny apps env push .env.production

# 5. Your domain on the app's CDN endpoint; certificate once the CNAME is in place
bunny apps endpoints list
bunny api POST /pullzone/<app-pull-zone-id>/addHostname --body '{"Hostname":"learn.example.com"}'
bunny api GET "/pullzone/loadFreeCertificate?hostname=learn.example.com"
bunny api POST /pullzone/<app-pull-zone-id>/setForceSSL --body '{"Hostname":"learn.example.com","ForceSSL":true}'

# 6. The setup link's code, if you would rather not dig through the logs
bunny db shell <database-id> "select value from secrets where key = 'setup_code'"
```

Where each value comes from:

| Variable | From |
| --- | --- |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32` |
| `SITE_DOMAIN` | Your domain, e.g. `learn.example.com` |
| `BUNNY_DATABASE_URL`, `BUNNY_DATABASE_AUTH_TOKEN` | `bunny db create` |
| `BUNNY_STORAGE_ZONE`, `BUNNY_STORAGE_PASSWORD`, `BUNNY_STORAGE_REGION` | `bunny storage zones create` (zone name, S3 secret key, region) |
| `BUNNY_STORAGE_CDN_HOSTNAME`, `BUNNY_CDN_TOKEN_KEY` | The storage pull zone: its `b-cdn.net` hostname and `ZoneSecurityKey` |
| `BUNNY_STREAM_LIBRARY_ID`, `BUNNY_STREAM_API_KEY`, `BUNNY_STREAM_READ_ONLY_API_KEY` | `GET /videolibrary/<id>?includeAccessKey=true` (`Id`, `ApiKey`, `ReadOnlyApiKey`) |
| `BUNNY_STREAM_EMBED_TOKEN_KEY`, `BUNNY_STREAM_CDN_HOSTNAME` | The library's pull zone (`PullZoneId`): `ZoneSecurityKey` and its `b-cdn.net` hostname |
| `RESEND_API_KEY`, `EMAIL_FROM` | Resend (step 7) |
| `STRIPE_SECRET_KEY` | Stripe (step 6), optional |

To deploy your own changes instead of the published image, run
`bunny apps deploy --dockerfile` (it builds `./Dockerfile` locally, so it
needs Docker), or let GitHub Actions publish your fork's image (step 4).

### By hand in the dashboard

The order below works from an empty bunny.net account.

#### 1. Bunny Database

1. Dashboard: Edge Platform > Database > Add database. Pick the region
   closest to where the app will run.
2. Access > Generate tokens: create a **Full access** token. It is shown
   once.
3. The app reads `BUNNY_DATABASE_URL` (`libsql://<id>.lite.bunnydb.net`) and
   `BUNNY_DATABASE_AUTH_TOKEN`. "Add secrets to Magic Container app" on the
   same page injects both into the app once it exists (step 4); or set them
   yourself.
4. Nothing else to do for the schema: the server applies the SQL migrations
   shipped in the image (`.output/drizzle`) on start. Set
   `RUN_MIGRATIONS=false` to apply them yourself with
   `bunny db migrations apply --url ... --token ... --force`.

Bunny Database enforces foreign keys and rejects double-quoted string
literals, which the generated migrations respect.

#### 2. Stream library

1. Stream > Add video library.
2. Library > API: copy the library id to `BUNNY_STREAM_LIBRARY_ID`, the API
   key to `BUNNY_STREAM_API_KEY` and the read-only API key to
   `BUNNY_STREAM_READ_ONLY_API_KEY` (it is the key Bunny signs webhooks with).
3. Library > Security: turn on **both** **Embed view token authentication**
   (the player refuses unsigned embed URLs) and **CDN token authentication**
   (the HLS and MP4 files behind the player refuse unsigned requests), and
   copy the token authentication key to `BUNNY_STREAM_EMBED_TOKEN_KEY`. Paid
   lessons are only playable through URLs the server signs after an access
   check; with either switch off, anyone who once saw a video id (before a
   refund, say) could keep playing it. Without the key the app does not play
   lessons at all and logs a warning at startup. Once both switches are on,
   check that a lesson plays.
4. Copy the library's CDN hostname (`vz-xxxx.b-cdn.net`) to
   `BUNNY_STREAM_CDN_HOSTNAME`.
5. Library > Webhooks: set the URL to
   `https://SITE_DOMAIN/api/bunny/stream-webhook`. Encoding progress and
   "ready" states arrive through it.
6. To keep the bill down: the **Volume** network tier, encoding up to 1080p,
   **Keep original files** and Premium Encoding off, and replication regions
   only when you need them.

#### 3. Storage zone and token-auth pull zone

1. Storage > Add storage zone, and switch on **S3 Compatibility** while
   creating it. It is in public preview and **cannot be switched on later**:
   a zone made without it has to be replaced. Pick a primary region that
   offers S3 (Frankfurt `de`, London `uk`, New York `ny`, Los Angeles `la`,
   Singapore `sg`, Stockholm `se`, Johannesburg `jh`, Sydney `syd`). Copy the
   zone name to `BUNNY_STORAGE_ZONE`, the password (Access tab, FTP and API
   access) to `BUNNY_STORAGE_PASSWORD` and the region code to
   `BUNNY_STORAGE_REGION`. Browsers upload to the zone's S3 endpoint directly
   with presigned URLs, so no file passes through the app, and the endpoint
   answers CORS for any origin. To check it works, upload a logo on the Site
   page: it should appear on the storefront.
2. Connect a pull zone to it. Under Security turn on **Token authentication**
   and copy the key to `BUNNY_CDN_TOKEN_KEY`; put the pull zone hostname in
   `BUNNY_STORAGE_CDN_HOSTNAME`. Logos and thumbnails are served with 24 hour signed
   URLs, lesson attachments with 15 minute URLs issued after an access check.
3. Keep that hostname **off** `SITE_DOMAIN` (use the `b-cdn.net` name, or a
   separate domain), so uploaded files never share a site with the app.
   Attachments are stored as `application/octet-stream` unless they are a
   PDF, ZIP, CSV, common image, audio or MP4 file, and names ending in an
   active-content extension (`.html`, `.svg`, `.js`, ...) are stored as
   `.bin`, so they download rather than render.

#### 4. Magic Containers app and CDN endpoint

1. Use the published image (`ghcr.io/notrab/hopwise:latest`), push your fork
   to GitHub and let `.github/workflows/deploy.yml` publish its own, or build
   and push the image yourself:
   `docker build --platform linux/amd64 -t ghcr.io/<you>/hopwise:first . && docker push ...`.
   Magic Containers only runs `linux/amd64` images. Make the GHCR package
   public, or add a GitHub registry credential (classic token with
   `read:packages`) under Magic Containers > Image Registries.
2. Magic Containers > Add app: choose the image, add a **CDN endpoint**
   mapping public 443 to container port 3000, pick a region, and set the
   environment variables from the table above. Alternatively run
   `bunny apps deploy` with `bunny.jsonc`, then `bunny apps env push`.
3. Container settings > Monitoring: add a **readiness** probe, HTTP GET
   `/api/health` on port 3000. It answers 200 once the database responds.
   `bunny.jsonc` declares the same probe.
4. Link the database (step 1.3) so its two variables are injected.
5. For later deploys, set the repository variables `BUNNY_APP_ID` and
   `BUNNY_CONTAINER_NAME` and the secret `BUNNYNET_API_KEY` (account API key;
   sub-user keys are not supported). Every push to `main` then builds an image
   tagged with the commit SHA and rolls the app over to it.

The CDN endpoint is an ordinary pull zone. The server marks every dynamic
response `Cache-Control: private, no-store`, so pages are not cached; only
hashed assets are.

#### 5. Your domain

1. On the app's pull zone (Magic Containers app > Endpoints, or CDN > the
   endpoint's pull zone > Hostnames) add your domain, say
   `learn.example.com`, and enable a free certificate and Force SSL.
2. At your DNS provider, add a CNAME from that name to the pull zone
   hostname. A bare apex domain needs CNAME flattening (Bunny DNS does it).
3. Set `SITE_DOMAIN` to that host (`learn.example.com`), no scheme. Sign-in
   links and webhook URLs use it, so if the site ran on the `b-cdn.net`
   hostname before, update the Stream library's webhook URL too (and the
   Stripe endpoint, if you created it yourself).

The server reads the visitor's host from `CDN-Host`, which Bunny's CDN
sends, so no pull zone setting is needed for it. Forward Host Header can stay
off.

#### 6. Stripe

1. Use your own Stripe account. Copy its secret key to `STRIPE_SECRET_KEY`.
2. The webhook sets itself up: with `STRIPE_SECRET_KEY` set and no
   `STRIPE_WEBHOOK_SECRET`, finishing the setup screen creates the endpoint
   on your Stripe account, and the dashboard shows a "Set up webhook" button
   if that did not happen (a restricted key needs write access to webhook
   endpoints). To create it yourself instead:
   Developers > Webhooks > Add endpoint (events from **your account**), URL
   `https://SITE_DOMAIN/api/stripe/webhook`, API version
   `2026-11-18.endive`, with these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`
   - `invoice.paid`, `invoice.payment_failed`
   - `charge.refunded`
   - `charge.dispute.created`, `charge.dispute.closed`

   Copy its signing secret to `STRIPE_WEBHOOK_SECRET`.
3. Payouts, balances, tax settings and the customer-facing statement
   descriptor are managed in the Stripe dashboard.
4. Locally: `stripe listen --forward-to localhost:3000/api/stripe/webhook`
   and put the `whsec_...` it prints in `STRIPE_WEBHOOK_SECRET`.

#### 7. Resend

Verify a sending domain in Resend, create an API key for `RESEND_API_KEY`,
and set `EMAIL_FROM` to an address on that domain, e.g.
`Hello <hello@example.com>`. The display name is replaced with your school's
name.

### Checklist after the first deploy

- `https://SITE_DOMAIN/api/health` returns `{"ok":true}`.
- Open the setup link (`https://SITE_DOMAIN/setup?code=...`), printed in the
  app's log as `[setup]` (or read the code with `bunny db shell`). It asks for your
  school's name and your email. Follow the link you are sent and you land on
  the dashboard as the admin. Set your colour and logo on the Site page.
- In Stripe test mode, buy a course with `4242 4242 4242 4242`; the order
  appears once the webhook arrives.
- Upload a short video and watch it move to ready (Stream webhook).

## Architecture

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

### Project layout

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
test-mode key: run `stripe listen` (step 6 above), then buy with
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

## Operations

How the app behaves around money and access once it is live, as
implemented. Code references are to `src/server/payments/` unless noted.

### Refunds

- Refund from the dashboard (Students > the order > Refund, `refundOrder`
  in `actions.ts`) or from the Stripe dashboard. The dashboard refunds the
  full amount, with an idempotency key per order.
- The refund call does not change access by itself. Access is removed when
  Stripe sends `charge.refunded`: a **full** refund marks the order
  `refunded` and revokes that order's entitlement; a **partial** refund keeps
  access and is noted in the activity feed.
- Subscription payments are not refunded from the dashboard. Cancelling a
  subscription (Subscriptions page) either ends it now or at period end, and
  access follows the subscription status from the webhook.

### Disputes

- `charge.dispute.created` / `.closed`: while a dispute is open
  (`needs_response`, `under_review`, appeals) or lost, the order is marked
  `disputed` and its access is revoked. If the dispute is won, or closes as a
  warning or is prevented, the order goes back to `paid` and access is
  granted again.
- The disputed amount and fee come out of your Stripe balance. Respond to
  the dispute in the Stripe dashboard.

### What revokes access

Only these change the `entitlements` table:

| Event | Effect |
| --- | --- |
| Full refund (`charge.refunded`) | Purchase access revoked |
| Dispute opened or lost | Purchase access revoked |
| Dispute won | Purchase access restored |
| Subscription `canceled`, `incomplete`, `incomplete_expired`, `paused` | All access revoked |
| Subscription `active`, `trialing` | All access kept, expiring at the current period end plus the grace period |
| Subscription `past_due`, `unpaid` | All access kept only until the end of the last paid period plus the grace period |
| An admin revokes a manual grant or free enrolment | That entitlement revoked |

Paid access cannot be revoked by hand: refund the order or cancel the
subscription instead, so Stripe and the app never disagree.

### Failed renewals

When a renewal payment fails, Stripe has already moved the subscription on
to the new period and marks it `past_due`. That new period is unpaid, so
the app never uses its end date. Each subscription row keeps `paid_through`,
the end of the last period known to be paid: it moves forward only while the
subscription is `active` or `trialing`, and stays put while it is `past_due`
or `unpaid`, however many times Stripe rolls the period forward during
dunning. `setSubscriptionEntitlement` (`src/server/entitlements.ts`) is the
one place that turns this into access:

- renewal fails: access ends at the old period end plus the school's grace
  days, and the "payment did not go through" email promises exactly that
  date (or says access is paused when it has already passed);
- further `past_due` events, retries and new periods do not move it;
- the payment goes through: the subscription is `active` again and access
  runs to the new period end plus grace;
- Stripe leaves it `past_due` or marks it `unpaid` for months: access stays
  ended; cancelling it revokes the entitlement.

A subscription first seen already `past_due` gets the start of its current
period as `paid_through`. Changing the grace period re-applies it to every
live and past-due subscriber.

### Duplicate payments

- A second Buy or Subscribe press (another tab, a double click) within 30
  minutes gets the same Stripe Checkout page if that session is still open
  and for the same price (`checkout_sessions`). Once it has been paid, a new
  checkout is refused with "your payment is being confirmed" until the
  webhook lands.
- A subscription in `incomplete` (first payment still being confirmed)
  blocks a new All access checkout, like a live one.
- If a student still ends up with two live All access subscriptions, the
  activity feed shows "Student is paying for All access twice" once. Cancel
  the newer one on the Subscriptions page; refunding its payment is done in
  Stripe.

### Granting access by hand

Students > Grant access: enter an email and choose a course or All access.
The student account is created if needed, made a member of the school, and
given a `grant` entitlement (repeating the grant is harmless). Optionally
they get an email with a link to their library: at most 100 of these emails
a day (counted in the database across containers). Past the limit the grant
still happens and you are told the email was not sent. Revoke from the same page.

### VAT and sales tax

You are the seller, so VAT and sales tax on your sales are yours to handle.
The app does not calculate or collect tax today. Stripe Tax could be added by
passing `automatic_tax` on Checkout; that is not built.

### Webhooks: idempotency and replay

- Stripe events arrive at `/api/stripe/webhook`. The signature is checked on
  the raw body, then the event is stored in `webhook_events` with id
  `stripe:{event.id}` and **claimed** (status `processing`) in one atomic
  statement before it is handled.
- A repeat of an event already `processed` or `ignored`, or one another
  delivery is processing right now, is acknowledged and skipped, so two
  simultaneous deliveries give one order, one entitlement and one receipt.
  An event that `failed` is retried when Stripe redelivers it; the route
  answers 500 on failure so Stripe keeps retrying (for up to three days in
  live mode). A `processing` claim older than 5 minutes (a crashed
  container) is taken over by the next delivery.
- Handlers treat each event as "something changed": they fetch the current
  session, subscription, charge or dispute from Stripe and upsert from it.
  Order of delivery does not matter.
- To replay: in the Stripe dashboard open the event and press Resend, or
  `stripe events resend evt_...`. Failed events and their errors are in
  `webhook_events` (`status = 'failed'`).
- Stream webhooks (`/api/bunny/stream-webhook`) are verified with the
  library's read-only key and deduplicated the same way (`bunny_stream:...`).

### File uploads

Attachments, thumbnails and logos go from the browser straight to Bunny
Storage over S3 with presigned URLs; the app only signs the upload and checks
the file afterwards ("Courses and video" above). Each upload is a row in
`uploads` (`pending`, `confirmed` or `rejected`, with the reason in `error`).

- **Every upload fails with "Storage refused the upload"**: the zone does not
  have S3 compatibility (it can only be chosen when the zone is created, so
  create a new zone and move the files), or `BUNNY_STORAGE_REGION` is not the
  zone's primary region, or the password is wrong. Bunny answers `403` with
  `SignatureDoesNotMatch`, `AccessDenied` or `ServiceUnavailable`; the
  browser console shows which.
- **A file was refused**: look up the row by file name; `error` holds the
  message shown (too large, not the declared size, not a real PNG, JPEG or
  WebP image). Rejected files are already deleted.
- **Leftovers**: uploads never confirmed (tab closed, cancelled) keep a
  `pending` row and possibly a file under `uploads/`. They
  are deleted the next time an upload starts a day or more later. Rows whose
  files could not be deleted are retried on the next sweep.

### Rate limits

All counters are in the database, so every container shares them.

| What | Limit | When exceeded |
| --- | --- | --- |
| Sign-in links per email address | 5 an hour | Same response, no email sent |
| Magic-link requests and verifications per IP and path (Better Auth) | 5 a minute | 429 "Too many links requested" |
| Other Better Auth sign-in endpoints per IP (Better Auth defaults) | 3 per 10 seconds | 429 |
| Access emails from Grant access | 100 a day | Access granted, email not sent, admin told |
| File uploads started | 300 an hour | Upload refused, admin told to try later |

Better Auth's limits run in production only (its own default) and key on
`X-Real-IP`, which Bunny's CDN sets to the visitor's address.

## License

[MIT](LICENSE) © Jamie Barton
