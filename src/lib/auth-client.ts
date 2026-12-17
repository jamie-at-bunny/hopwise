import { magicLinkClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

/**
 * No baseURL: it talks to /api/auth on whatever host the page is on. Only call
 * its methods from event handlers / effects, never during SSR. After signing
 * in or out, call `router.invalidate()` so guards re-run.
 */
export const authClient = createAuthClient({
  plugins: [magicLinkClient()],
})

export const { signIn, signOut } = authClient
