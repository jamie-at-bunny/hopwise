import { useEffect } from 'react'
import { useSignOut } from '#/lib/use-sign-out'

export function SignOutPage() {
  const { signOut } = useSignOut()
  useEffect(() => {
    void signOut()
  }, [signOut])

  return (
    <div role="status" className="flex min-h-page items-center justify-center bg-surface text-muted-foreground">
      Signing you out…
    </div>
  )
}
