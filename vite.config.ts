import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { cpSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'

// Pick up PORT (and anything else) from .env when present.
try {
  process.loadEnvFile()
} catch {
  // no .env file
}

// nitro packages the production build as a standalone Node server at
// .output/server/index.mjs, which is what the Dockerfile runs (`pnpm start`).
// The SQL migrations are copied to .output/drizzle so the output folder is
// self-contained (src/db/migrate.ts finds them next to the server).
export default defineConfig({
  server: {
    port: Number(process.env.PORT || 3000),
    strictPort: true,
    // Answer for any host, so the dev server works behind a tunnel or a
    // local domain as well as on localhost.
    allowedHosts: true,
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    nitro({
      // Validates the environment at startup (src/lib/env.ts) and exits on a problem.
      plugins: ['./src/nitro/check-env.ts'],
      hooks: {
        compiled(n) {
          cpSync('drizzle', path.join(n.options.output.dir, 'drizzle'), { recursive: true })
        },
      },
    }),
    viteReact(),
  ],
})
