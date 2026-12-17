import { redirect, type ParsedLocation } from '@tanstack/react-router'
import { publicPathOf } from './hosts'
import type { CurrentUser } from '#/server/session'
import type { SiteContextData } from '#/server/guards'

/**
 * The storefront guard's context as seen from a route's `head`. Undefined
 * when the guard threw (a 404), which `head` still runs for.
 */
export function siteOf(match: { context: unknown }): SiteContextData | undefined {
  return (match.context as { site?: SiteContextData }).site
}

/** For `beforeLoad`: reads only router context, so it costs no extra request. */
export function requireSignedIn(site: SiteContextData, location: ParsedLocation): { user: CurrentUser } {
  if (site.user) return { user: site.user }
  throw redirect({ to: '/sign-in', search: { redirect: publicPathOf(location) } })
}
