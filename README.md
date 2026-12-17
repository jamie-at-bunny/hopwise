# Hopwise

![Hopwise](.github/cover.png)

A course site for one educator, which you deploy yourself on bunny.net. Upload
video to Bunny Stream, sell single courses or an All access subscription, and
get paid straight into your own Stripe account. Students sign in with a magic
link, watch, and pick up where they left off. No platform fee: the code, the
data and the Stripe account are all yours.

- **Storefront**: course pages with free previews, an All access plan,
  discount codes, a student library with progress, and a lesson player with
  notes and attachments.
- **Dashboard** at `/admin`: course builder with direct uploads, students,
  subscriptions, discount codes, activity feed, branding and settings.
- **Payments** through your own Stripe account: one-off purchases and monthly
  or yearly All access, with refunds, disputes and failed renewals handled
  from webhooks.

Built with TanStack Start, Tailwind CSS v4, shadcn/ui, drizzle-orm on libSQL
(Bunny Database), Better Auth, Stripe, Bunny Stream and Storage, and Resend.
Node 22 and pnpm.

## Quick start

```sh
pnpm i
cp .env.example .env          # every value has a working local default
pnpm db:migrate && pnpm db:seed
pnpm dev                      # http://localhost:3000
```

Open `http://localhost:3000/sign-in` and sign in as `jamie@example.com`, the
seeded admin. There are no passwords, and locally the sign-in link is printed
to the server console. See [docs/development.md](docs/development.md) for the
seeded students, scripts and starting from an empty database.

## Deploy

[**Deploy on bunny.net**](https://dash.bunny.net/deploy?name=Hopwise&description=Sell%20video%20courses%20from%20your%20own%20domain%3A%20Bunny%20Stream%2C%20Stripe%20and%20magic-link%20sign-in.&repo=https%3A%2F%2Fgithub.com%2Fjamie-at-bunny%2Fhopwise&c.0.name=app&c.0.image=ghcr.io%2Fjamie-at-bunny%2Fhopwise%3Alatest&c.0.cdn=3000&c.0.env.BETTER_AUTH_SECRET=%7B%7Bgenerate%3Aauthsecret%7D%7D&c.0.env.SITE_DOMAIN=&c.0.env.BUNNY_DATABASE_URL=&c.0.env.BUNNY_DATABASE_AUTH_TOKEN=&c.0.env.RESEND_API_KEY=&c.0.env.EMAIL_FROM=&c.0.env.STRIPE_SECRET_KEY=&c.0.env.BUNNY_STREAM_LIBRARY_ID=&c.0.env.BUNNY_STREAM_API_KEY=&c.0.env.BUNNY_STREAM_READ_ONLY_API_KEY=&c.0.env.BUNNY_STREAM_EMBED_TOKEN_KEY=&c.0.env.BUNNY_STREAM_CDN_HOSTNAME=&c.0.env.BUNNY_STORAGE_ZONE=&c.0.env.BUNNY_STORAGE_PASSWORD=&c.0.env.BUNNY_STORAGE_REGION=&c.0.env.BUNNY_STORAGE_CDN_HOSTNAME=&c.0.env.BUNNY_CDN_TOKEN_KEY=)

This creates a Magic Containers app from
`ghcr.io/jamie-at-bunny/hopwise:latest`. To start, you need a Bunny Database
(`BUNNY_DATABASE_URL`, `BUNNY_DATABASE_AUTH_TOKEN`), a Resend key
(`RESEND_API_KEY`, `EMAIL_FROM`) and optionally `SITE_DOMAIN`. Stripe, Stream and Storage switch on once their
keys are filled in. Then open the one-time setup link the app prints to its
log (`[setup] ... /setup?code=...`) to become the admin.

You can also deploy with the `bunny` CLI or by hand in the dashboard. See
[docs/deploying.md](docs/deploying.md).

## Docs

- [Local development](docs/development.md): signing in, seed data, scripts
- [Configuration](docs/configuration.md): every environment variable
- [Deploying](docs/deploying.md): Deploy button, CLI, dashboard, Stripe and Resend setup
- [Architecture](docs/architecture.md): how requests, auth, access, video, uploads and payments work
- [Operations](docs/operations.md): refunds, disputes, failed renewals, webhooks, rate limits

## License

[MIT](LICENSE) © Jamie Barton
