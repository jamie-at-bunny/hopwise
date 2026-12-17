import { Link, useLocation } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { buttonVariants } from '#/components/ui/button'
import { BrandMark } from '#/components/ui/logo'
import { brandVars } from '#/lib/brand'
import { cn } from 'cn'
import { publicPathOf } from '#/lib/hosts'
import { AccountMenu } from './account-menu'
import { MobileNav, MobileNavAccount, mobileNavLink } from './mobile-nav'

interface StorefrontSchool {
  name: string
  brandColor: string
  logoUrl?: string | null
}

interface StorefrontShellProps {
  school: StorefrontSchool
  user: { name: string; email: string } | null
  isAdmin?: boolean
  nav?: 'full' | 'minimal'
  surface?: 'white' | 'grey'
  children: ReactNode
}

/** Sets `--brand` from the school's colour, so `bg-brand` and primary buttons inside are school branded. */
export function BrandScope({ color, className, children }: { color: string; className?: string; children: ReactNode }) {
  return (
    <div style={brandVars(color)} className={className}>
      {children}
    </div>
  )
}

const navLink =
  'inline-flex min-h-11 items-center px-2 font-medium sm:px-3 no-underline aria-[current=page]:underline aria-[current=page]:underline-offset-4'

const signInButton = cn(
  buttonVariants({ variant: 'secondary' }),
  'px-4 text-accent-strong hover:text-accent-foreground',
)

export function StorefrontShell({
  school,
  user,
  isAdmin = false,
  nav = 'full',
  surface = 'white',
  children,
}: StorefrontShellProps) {
  const location = useLocation()
  const redirect = publicPathOf(location)

  return (
    <BrandScope color={school.brandColor} className="flex min-h-page flex-col bg-white text-base text-ink">
      <header className="relative border-b border-header-line bg-white">
        <div className="mx-auto flex min-h-[72px] w-full max-w-site items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/" activeOptions={{ exact: true }} className="flex min-h-11 min-w-0 items-center no-underline">
            <BrandMark name={school.name} logoUrl={school.logoUrl} />
          </Link>
          <nav aria-label="Site" className={cn('items-center gap-2', nav === 'full' ? 'hidden md:flex' : 'flex')}>
            <Link to="/" activeOptions={{ exact: true }} className={navLink}>
              Courses
            </Link>
            {nav === 'full' ? (
              <>
                <Link to="/all-access" className={navLink}>
                  All access
                </Link>
                {user ? (
                  <>
                    <Link to="/library" className={navLink}>
                      My courses
                    </Link>
                    {isAdmin ? (
                      <Link to="/admin" className={navLink}>
                        Admin
                      </Link>
                    ) : null}
                    <AccountMenu user={user} avatarSize={36} />
                  </>
                ) : (
                  <Link to="/sign-in" search={{ redirect }} className={signInButton}>
                    Sign in
                  </Link>
                )}
              </>
            ) : null}
          </nav>
          {nav === 'full' ? (
            <div className="flex items-center gap-1 md:hidden">
              {user ? null : (
                <Link to="/sign-in" search={{ redirect }} className={signInButton}>
                  Sign in
                </Link>
              )}
              <MobileNav label="Site">
                <Link to="/" activeOptions={{ exact: true }} className={mobileNavLink}>
                  Courses
                </Link>
                <Link to="/all-access" className={mobileNavLink}>
                  All access
                </Link>
                {user ? (
                  <>
                    <Link to="/library" className={mobileNavLink}>
                      My courses
                    </Link>
                    {isAdmin ? (
                      <Link to="/admin" className={mobileNavLink}>
                        Admin
                      </Link>
                    ) : null}
                    <MobileNavAccount user={user} />
                  </>
                ) : null}
              </MobileNav>
            </div>
          ) : null}
        </div>
      </header>
      <main id="main" className={cn('flex flex-1 flex-col', surface === 'grey' && 'bg-surface')}>
        {children}
      </main>
      <footer className="border-t border-header-line">
        <div className="mx-auto flex w-full max-w-site flex-wrap justify-between gap-3 px-6 py-7 text-sm text-muted-foreground">
          <span>© {school.name}</span>
          <span>Secure checkout by Stripe · Hosted on bunny.net</span>
        </div>
      </footer>
    </BrandScope>
  )
}
