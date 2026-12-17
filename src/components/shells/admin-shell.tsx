import { Link, type LinkProps } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from 'cn'
import { AccountMenu } from './account-menu'
import { MobileNav, MobileNavAccount, mobileNavLink } from './mobile-nav'

interface AdminShellProps {
  school: { name: string; url: string; logoUrl: string | null }
  user: { name: string; email: string }
  children: ReactNode
}

const NAV: Array<{ label: string; to: LinkProps['to']; exact?: boolean }> = [
  { label: 'Overview', to: '/admin', exact: true },
  { label: 'Courses', to: '/admin/courses' },
  { label: 'Students', to: '/admin/students' },
  { label: 'Subscriptions', to: '/admin/subscriptions' },
  { label: 'Discounts', to: '/admin/discounts' },
  { label: 'Site', to: '/admin/site' },
  { label: 'Settings', to: '/admin/settings' },
]

export function AdminShell({ school, user, children }: AdminShellProps) {
  return (
    <div className="flex min-h-page flex-col bg-surface text-ink">
      <header className="relative border-b border-line bg-white">
        <div className="mx-auto flex w-full max-w-shell items-center gap-2 px-4 py-2 sm:gap-3 sm:px-6 md:pt-3 md:pb-0">
          <Link
            to="/admin"
            activeOptions={{ exact: true }}
            className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-md px-2 text-[15px] font-medium text-ink no-underline hover:bg-surface hover:text-ink sm:px-2.5"
          >
            <SchoolChip name={school.name} logoUrl={school.logoUrl} />
            <span className="max-w-[40vw] truncate sm:max-w-[16rem]">{school.name}</span>
          </Link>
          <span className="min-w-0 flex-1" />
          <a
            href={school.url}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground no-underline hover:text-ink"
          >
            <span className="sr-only sm:not-sr-only">View site</span>
            <ExternalLink className="size-4 sm:size-3.5" aria-hidden="true" />
          </a>
          <AccountMenu user={user} className="hidden md:flex" />
          <MobileNav label="Main">
            {NAV.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                activeOptions={{ exact: item.exact ?? false }}
                className={mobileNavLink}
              >
                {item.label}
              </Link>
            ))}
            <MobileNavAccount user={user} />
          </MobileNav>
        </div>
        <nav aria-label="Main" className="mx-auto hidden w-full max-w-shell px-4 sm:px-6 md:block">
          <ul className="m-0 flex list-none flex-wrap gap-x-5 p-0 sm:gap-x-6">
            {NAV.map((item) => (
              <li key={item.label}>
                <Link
                  to={item.to}
                  activeOptions={{ exact: item.exact ?? false }}
                  className={cn(
                    'flex min-h-11 items-center border-b-2 border-transparent pt-1 text-[15px] text-muted-foreground no-underline',
                    'hover:text-ink',
                    'aria-[current=page]:border-[#ff7754] aria-[current=page]:font-medium aria-[current=page]:text-ink',
                  )}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main
        id="main"
        className="mx-auto flex w-full max-w-shell min-w-0 flex-1 flex-col gap-7 px-4 pt-8 pb-16 sm:px-6 sm:pt-10"
      >
        {children}
      </main>
    </div>
  )
}

function SchoolChip({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  if (logoUrl) {
    return (
      <img src={logoUrl} alt="" width={24} height={24} className="block size-6 shrink-0 rounded-[7px] object-contain" />
    )
  }

  const letters = name
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()

  return (
    <span
      aria-hidden="true"
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-line-soft text-[10px] font-semibold text-avatar"
    >
      {letters || name.slice(0, 2).toUpperCase()}
    </span>
  )
}
