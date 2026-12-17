# Environment variables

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
