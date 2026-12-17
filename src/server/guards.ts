import { createServerFn } from '@tanstack/react-start'
import type { School } from '#/db/schema'
import { getSiteContext, requireAdmin, toPublicSchool, type CurrentUser, type PublicSchool } from './session'
import { imageUrl } from './bunny/images'
import { siteHost, siteUrl } from './school'

/**
 * Route context is UX only. Every server function that reads or writes data
 * must call `requireAdmin()` / `getSiteContext()` / `requireSiteUser()` from
 * ./session itself.
 */

type AdminSchool = School & { host: string; url: string; logoUrl: string | null }

interface AdminContextData {
  user: CurrentUser
  school: AdminSchool
}

export interface SiteContextData {
  school: PublicSchool
  user: CurrentUser | null
  isAdmin: boolean
}

const guardInput = (input: { returnTo?: string } | undefined) => ({
  returnTo: typeof input?.returnTo === 'string' ? input.returnTo : undefined,
})

/**
 * In a beforeLoad, pass the target location so a signed-out visitor comes
 * back to it: `fetchAdminContext({ data: { returnTo: publicPathOf(location) } })`.
 */
export const fetchAdminContext = createServerFn({ method: 'GET' })
  .validator(guardInput)
  .handler(async ({ data }): Promise<AdminContextData> => {
    const { user, school } = await requireAdmin({ returnTo: data.returnTo })
    return { user, school: { ...school, host: siteHost(), url: siteUrl('/'), logoUrl: imageUrl(school.logoPath) } }
  })

export const fetchSiteContext = createServerFn({ method: 'GET' }).handler(async (): Promise<SiteContextData> => {
  const site = await getSiteContext()
  return { school: toPublicSchool(site.school), user: site.user, isAdmin: site.isAdmin }
})
