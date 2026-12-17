# Local development

## Signing in locally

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

## Scripts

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
