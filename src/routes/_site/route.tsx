import { Outlet, createFileRoute, useMatches } from '@tanstack/react-router'
import { StorefrontShell } from '#/components/shells/storefront-shell'
import { siteOf } from '#/lib/route-guards'
import { fetchSiteContext } from '#/server/guards'

/**
 * Pathless storefront layout. Puts `{ site: { school, user, isAdmin } }` into
 * router context; pages that need a signed-in student add `requireSignedIn`.
 */
export const Route = createFileRoute('/_site')({
  beforeLoad: async () => ({ site: await fetchSiteContext() }),
  head: ({ match }) => ({
    meta: [{ title: siteOf(match)?.school.name ?? 'Courses' }],
  }),
  component: SiteLayout,
})

function SiteLayout() {
  const { site } = Route.useRouteContext()
  const matches = useMatches()
  const leaf = matches[matches.length - 1]?.staticData
  if (matches.some((m) => m.staticData.storefrontShell === false)) return <Outlet />

  return (
    <StorefrontShell
      school={site.school}
      user={site.user}
      isAdmin={site.isAdmin}
      nav={leaf?.storefrontNav ?? 'full'}
      surface={leaf?.storefrontSurface ?? 'white'}
    >
      <Outlet />
    </StorefrontShell>
  )
}
