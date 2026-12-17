import { definePlugin } from 'nitro'

/**
 * Runs when the server starts, before it takes requests. The app bundle is
 * loaded lazily on the first request, so without this a bad environment (no
 * BETTER_AUTH_SECRET on a real domain, a published dev secret, a bad
 * storage region) would only show as a 500 on every request.
 * Here it stops the process with the reason instead, and logs settings that
 * boot but are probably wrong (see startupWarnings).
 */
export default definePlugin(async () => {
  let config: typeof import('../lib/env')
  try {
    config = await import('../lib/env')
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error(`[config] Refusing to start: ${reason}`)
    process.exit(1)
  }
  for (const warning of config.startupWarnings(config.env)) console.warn(`[config] ${warning}`)
})
