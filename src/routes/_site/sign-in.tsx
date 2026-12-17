import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { MagicLinkForm } from '#/components/auth/magic-link-form'
import { safeRedirectPath } from '#/lib/hosts'
import { siteOf } from '#/lib/route-guards'

/**
 * `?redirect=` is a path on this site; the magic link brings the visitor back
 * there. Without one the link comes back here, and a signed-in visitor is
 * sent on: an admin to the dashboard, a student to their library.
 */
export const Route = createFileRoute('/_site/sign-in')({
  validateSearch: z.object({
    redirect: z.string().optional(),
    error: z.string().optional(),
  }),
  beforeLoad: ({ context, search }) => {
    if (context.site.user) {
      const home = context.site.isAdmin ? '/admin' : '/library'
      const target = safeRedirectPath(search.redirect, home)
      throw redirect({ href: target === '/sign-in' ? home : target })
    }
  },
  head: ({ match }) => {
    const site = siteOf(match)

    return { meta: [{ title: site ? `Sign in · ${site.school.name}` : 'Sign in' }] }
  },
  staticData: { storefrontNav: 'minimal', storefrontSurface: 'grey' },
  component: SignInPage,
})

function SignInPage() {
  const { site } = Route.useRouteContext()
  const search = Route.useSearch()
  const callbackURL = safeRedirectPath(search.redirect, '/sign-in')

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16">
      <MagicLinkForm
        heading={`Sign in to ${site.school.name}`}
        intro="Enter your email and we'll send you a sign-in link, no password needed."
        callbackURL={callbackURL}
        errorCallbackURL={`/sign-in?error=link&redirect=${encodeURIComponent(callbackURL)}`}
        initialError={search.error ? 'That link has expired or was already used. Send a new one.' : undefined}
        footer={
          <>
            New here?{' '}
            <Link to="/" activeOptions={{ exact: true }}>
              Browse the courses
            </Link>
          </>
        }
      />
    </div>
  )
}
