import { notFound, redirect } from '@tanstack/react-router'
import { getRequest } from '@tanstack/react-start/server'
import { db } from '#/db'
import type { School, UserRole } from '#/db/schema'
import { safeRedirectPath } from '#/lib/hosts'
import { getSessionForRequest, type SessionUser } from './auth'
import { imageUrl } from './bunny/images'
import { hasAdmin, isAdminUser } from './admins'
import { getSchool, siteHost, siteUrl } from './school'

/**
 * Call these at the top of every server function: that is the security
 * boundary. Route `beforeLoad`s (through ./guards) are only the UX layer.
 */

export interface CurrentUser {
  id: string
  name: string
  email: string
  image: string | null
  role: UserRole
}

/** What any storefront visitor may see of the school (no Stripe ids etc.). */
export interface PublicSchool {
  name: string
  tagline: string | null
  description: string | null
  brandColor: string
  logoPath: string | null
  /** Signed (24h) CDN URL of the logo; null without a logo or without storage. */
  logoUrl: string | null
  currency: string
  host: string
  url: string
}

interface AdminContext {
  user: CurrentUser
  school: School
}

interface SiteContext {
  school: School
  user: CurrentUser | null
  isAdmin: boolean
}

function toCurrentUser(u: SessionUser): CurrentUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    image: u.image ?? null,
    role: u.role === 'admin' ? 'admin' : 'student',
  }
}

export function toPublicSchool(t: School): PublicSchool {
  return {
    name: t.name,
    tagline: t.tagline,
    description: t.description,
    brandColor: t.brandColor,
    logoPath: t.logoPath,
    logoUrl: imageUrl(t.logoPath),
    currency: t.currency,
    host: siteHost(),
    url: siteUrl('/'),
  }
}

/**
 * The path the visitor is on, for `?redirect=`. Inside a server function the
 * request is the RPC call, so the same-origin Referer is used.
 */
function currentPublicPath(): string {
  const request = getRequest()
  const url = new URL(request.url)
  if (!url.pathname.startsWith('/_serverFn')) return url.pathname + url.search
  const referer = request.headers.get('referer')
  if (referer) {
    try {
      const ref = new URL(referer)
      if (ref.origin === url.origin) return ref.pathname + ref.search
    } catch {
      // ignore malformed referer
    }
  }
  return '/'
}

export async function getSessionUser(): Promise<CurrentUser | null> {
  const session = await getSessionForRequest(getRequest())
  return session ? toCurrentUser(session.user) : null
}

async function requireUser(opts: { returnTo?: string } = {}): Promise<CurrentUser> {
  const user = await getSessionUser()
  if (user) return user
  const returnTo = safeRedirectPath(opts.returnTo ?? currentPublicPath())
  throw redirect({ href: `/sign-in?redirect=${encodeURIComponent(returnTo)}` })
}

/** Until the setup screen has been completed, every page leads to it. */
export async function getSiteContext(): Promise<SiteContext> {
  const school = await getSchool(db)
  if (!(await hasAdmin(db))) throw redirect({ href: '/setup' })
  const user = await getSessionUser()

  return { school, user, isAdmin: isAdminUser(user) }
}

export async function requireSiteUser(opts: { returnTo?: string } = {}): Promise<SiteContext & { user: CurrentUser }> {
  const site = await getSiteContext()
  if (site.user) return { ...site, user: site.user }
  const user = await requireUser(opts)
  return { ...site, user }
}

/**
 * Admin guard: `{ user, school }` for the educator. Signed out ->
 * /sign-in. Signed in as anyone but an admin -> 404.
 */
export async function requireAdmin(opts: { returnTo?: string } = {}): Promise<AdminContext> {
  const site = await requireSiteUser(opts)
  if (!site.isAdmin) throw notFound()
  return { user: site.user, school: site.school }
}
