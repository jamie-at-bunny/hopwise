import { useLocation } from '@tanstack/react-router'
import { LogOut, Menu, X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { Avatar } from '#/components/ui/logo'
import { cn } from 'cn'
import { useSignOut } from '#/lib/use-sign-out'

/**
 * The header's nav on small screens: a menu button that opens a panel under
 * the header (which must be `relative`). Closes on navigation and on Escape.
 * Hidden from `md` up, where the inline nav shows instead.
 */
export function MobileNav({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const pathname = useLocation({ select: (l) => l.pathname })
  // Remember which page the menu was opened on, so moving to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname
  const setOpen = (next: boolean) => setOpenOn(next ? pathname : null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenOn(null)
    }
    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className={cn('md:hidden', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="flex size-11 items-center justify-center rounded-md border-0 bg-transparent text-ink hover:bg-surface"
      >
        {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
        <span className="sr-only">{open ? 'Close menu' : 'Open menu'}</span>
      </button>
      <nav
        id={panelId}
        aria-label={label}
        hidden={!open}
        className="absolute inset-x-0 top-full z-40 border-b border-line bg-white shadow-lg"
      >
        <div className="mx-auto flex w-full flex-col px-4 py-2 sm:px-6">{children}</div>
      </nav>
    </div>
  )
}

/** A full-width row link for the mobile panel. */
export const mobileNavLink =
  'flex min-h-12 items-center rounded-md px-3 text-base font-medium text-ink no-underline hover:bg-surface hover:text-ink aria-[current=page]:bg-surface aria-[current=page]:font-semibold'

/** Who is signed in, and a sign out button, at the foot of the mobile panel. */
export function MobileNavAccount({ user }: { user: { name: string; email: string } }) {
  const { signOut, pending } = useSignOut()

  return (
    <div className="mt-2 flex flex-col gap-1 border-t border-line pt-3 pb-1">
      <div className="flex items-center gap-3 px-3 py-2">
        <Avatar name={user.name || user.email} size={32} />
        <div className="flex min-w-0 flex-col">
          {user.name ? <span className="truncate font-semibold">{user.name}</span> : null}
          <span className="truncate text-[13px] text-muted-foreground">{user.email}</span>
        </div>
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() => void signOut()}
        className={cn(mobileNavLink, 'gap-2 border-0 bg-transparent text-left disabled:opacity-60')}
      >
        <LogOut className="size-4 text-muted-foreground" aria-hidden="true" />
        Sign out
      </button>
    </div>
  )
}
