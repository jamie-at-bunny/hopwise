import { useRouter } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { authClient } from './auth-client'

export function useSignOut() {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const signOut = useCallback(async () => {
    setPending(true)
    try {
      await authClient.signOut()
    } finally {
      await router.invalidate()
      await router.navigate({ href: '/' })
      setPending(false)
    }
  }, [router])
  return { signOut, pending }
}
