# Hopwise container image for bunny.net Magic Containers (linux/amd64 only).
#
#   docker build --platform linux/amd64 -t hopwise .
#   docker run --rm -p 3000:3000 --env-file .env hopwise
#
# The nitro build in .output/ is a self-contained Node server: node_modules
# are not needed at runtime, and the SQL migrations it applies on start are
# copied to .output/drizzle by the build (see vite.config.ts).

# ── Build ────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

# pnpm comes from corepack, at the exact version in package.json
# "packageManager". A current corepack is installed first because the one
# bundled with Node 22 may not know the signing keys of recent pnpm releases.
RUN npm install --global corepack@0.36.0 && corepack enable
ENV CI=true

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN corepack install && pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

COPY --from=build --chown=node:node /app/.output ./.output

# The official image ships an unprivileged `node` user.
USER node

EXPOSE 3000

# Magic Containers runs its own probes (set a readiness probe on
# /api/health, see bunny.jsonc and the README); this one helps `docker run`
# and other hosts. /api/health answers 200 once the database responds.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

CMD ["node", ".output/server/index.mjs"]
