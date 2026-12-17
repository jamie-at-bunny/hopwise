# Deploying on bunny.net

There are three ways in. Each ends the same way: open the one-time setup link
the app prints to its log (`[setup] ... /setup?code=...`) and you become the
site's admin.

## With the Deploy button

[**Deploy on bunny.net**](https://dash.bunny.net/deploy?name=Hopwise&description=Sell%20video%20courses%20from%20your%20own%20domain%3A%20Bunny%20Stream%2C%20Stripe%20and%20magic-link%20sign-in.&repo=https%3A%2F%2Fgithub.com%2Fjamie-at-bunny%2Fhopwise&c.0.name=app&c.0.image=ghcr.io%2Fjamie-at-bunny%2Fhopwise%3Alatest&c.0.cdn=3000&c.0.env.BETTER_AUTH_SECRET=%7B%7Bgenerate%3Aauthsecret%7D%7D&c.0.env.SITE_DOMAIN=&c.0.env.BUNNY_DATABASE_URL=&c.0.env.BUNNY_DATABASE_AUTH_TOKEN=&c.0.env.RESEND_API_KEY=&c.0.env.EMAIL_FROM=&c.0.env.STRIPE_SECRET_KEY=&c.0.env.BUNNY_STREAM_LIBRARY_ID=&c.0.env.BUNNY_STREAM_API_KEY=&c.0.env.BUNNY_STREAM_READ_ONLY_API_KEY=&c.0.env.BUNNY_STREAM_EMBED_TOKEN_KEY=&c.0.env.BUNNY_STREAM_CDN_HOSTNAME=&c.0.env.BUNNY_STORAGE_ZONE=&c.0.env.BUNNY_STORAGE_PASSWORD=&c.0.env.BUNNY_STORAGE_REGION=&c.0.env.BUNNY_STORAGE_CDN_HOSTNAME=&c.0.env.BUNNY_CDN_TOKEN_KEY=)

This creates a Magic Containers app from the published image
(`ghcr.io/jamie-at-bunny/hopwise:latest`) with a CDN endpoint and a generated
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

## With the bunny CLI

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
bunny apps deploy ghcr.io/jamie-at-bunny/hopwise:latest --name hopwise --region DE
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

## By hand in the dashboard

The order below works from an empty bunny.net account.

### 1. Bunny Database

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

### 2. Stream library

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

### 3. Storage zone and token-auth pull zone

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

### 4. Magic Containers app and CDN endpoint

1. Use the published image (`ghcr.io/jamie-at-bunny/hopwise:latest`), push your fork
   to GitHub and let `.github/workflows/deploy.yml` publish its own, or build
   and push the image yourself:
   `docker build --platform linux/amd64 -t ghcr.io/<you>/hopwise:first . && docker push ...`.
   Magic Containers only runs `linux/amd64` images. Make the GHCR package
   public, or add a GitHub registry credential (classic token with
   `read:packages`) under Magic Containers > Image Registries.
2. Magic Containers > Add app: choose the image, add a **CDN endpoint**
   mapping public 443 to container port 3000, pick a region, and set the
   environment variables (see [configuration.md](configuration.md)). Alternatively run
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

### 5. Your domain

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

### 6. Stripe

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

### 7. Resend

Verify a sending domain in Resend, create an API key for `RESEND_API_KEY`,
and set `EMAIL_FROM` to an address on that domain, e.g.
`Hello <hello@example.com>`. The display name is replaced with your school's
name.

## Checklist after the first deploy

- `https://SITE_DOMAIN/api/health` returns `{"ok":true}`.
- Open the setup link (`https://SITE_DOMAIN/setup?code=...`), printed in the
  app's log as `[setup]` (or read the code with `bunny db shell`). It asks for your
  school's name and your email. Follow the link you are sent and you land on
  the dashboard as the admin. Set your colour and logo on the Site page.
- In Stripe test mode, buy a course with `4242 4242 4242 4242`; the order
  appears once the webhook arrives.
- Upload a short video and watch it move to ready (Stream webhook).
