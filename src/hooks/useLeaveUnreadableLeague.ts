import { useCallback, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { unreadableLeagueHref } from '@/lib/safe-redirect'

/**
 * For a league page whose league cannot be read, or (with `to`) whose match cannot. The league layout remounts its page when the viewer becomes
 * known, so an answer to the older, signed-out read never moves a member away.
 */
export function useLeaveUnreadableLeague(): (to?: string) => void {
  const router = useRouter()
  const signedIn = !!useAuth().user
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  return useCallback((to?: string) => {
    if (!mounted.current) return
    // Clerk just finished and this page is about to be remounted with the user.
    if (!signedIn && (window as unknown as { Clerk?: { session?: unknown } }).Clerk?.session) return
    router.replace(to ?? unreadableLeagueHref(signedIn))
  }, [router, signedIn])
}
