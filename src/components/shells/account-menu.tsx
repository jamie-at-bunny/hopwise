import { LogOut } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { Avatar } from '#/components/ui/logo'
import { cn } from 'cn'
import { useSignOut } from '#/lib/use-sign-out'

export function AccountMenu({
  user,
  avatarSize = 32,
  className,
}: {
  user: { name: string; email: string }
  avatarSize?: 32 | 36
  className?: string
}) {
  const { signOut, pending } = useSignOut()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account menu"
        className={cn(
          'flex size-11 shrink-0 items-center justify-center rounded-full border-0 bg-transparent hover:bg-surface',
          className,
        )}
      >
        <Avatar name={user.name || user.email} size={avatarSize} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="min-w-60">
        <DropdownMenuLabel>
          {user.name ? <span className="font-semibold">{user.name}</span> : null}
          <span className="text-[13px] text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={pending}
          onSelect={(event) => {
            event.preventDefault()
            void signOut()
          }}
        >
          <LogOut className="size-4 text-muted-foreground" aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
