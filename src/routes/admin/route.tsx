import { Outlet, createFileRoute, useMatches } from '@tanstack/react-router'
import { AdminShell } from '#/components/shells/admin-shell'
import { publicPathOf } from '#/lib/hosts'
import { fetchAdminContext } from '#/server/guards'

/**
 * Puts `{ admin: { user, school } }` into router context for every admin
 * page. Signed out -> /sign-in?redirect=..., signed in as anyone but
 * an admin -> 404. This is UX only: server functions must call
 * requireAdmin().
 */
export const Route = createFileRoute('/admin')({
  beforeLoad: async ({ location }) => ({
    admin: await fetchAdminContext({ data: { returnTo: publicPathOf(location) } }),
  }),
  component: AdminLayout,
})

function AdminLayout() {
  const { admin } = Route.useRouteContext()
  const matches = useMatches()
  const withShell = matches.every((m) => m.staticData.adminShell !== false)

  return (
    <div className="app-theme">
      {withShell ? (
        <AdminShell school={admin.school} user={admin.user}>
          <Outlet />
        </AdminShell>
      ) : (
        <Outlet />
      )}
    </div>
  )
}
