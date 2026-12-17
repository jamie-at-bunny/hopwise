import { defineConfig } from 'vitest/config'

// Unit tests run in Node against throwaway libSQL files (tests/helpers/db.ts).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    env: { NODE_ENV: 'test', ROOT_DOMAIN: 'localhost:3000' },
  },
})
