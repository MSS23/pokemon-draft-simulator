import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { UserSessionService } from '@/lib/user-session'

/** The signed-in user's id, else this browser's guest id. Null while unknown. Display only: the server decides access. */
export function useViewerId(): string | null {
  const { user } = useAuth()
  const [guestId, setGuestId] = useState<string | null>(null)
  useEffect(() => {
    if (user?.id) return
    let cancelled = false
    UserSessionService.getOrCreateSession()
      // An account counts only while Clerk says so.
      .then(session => { if (!cancelled && !session.isAuthenticated) setGuestId(session.userId) })
      .catch(() => { /* no session: a visitor */ })
    return () => { cancelled = true }
  }, [user?.id])
  return user?.id ?? guestId
}
