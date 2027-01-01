import { useEffect } from 'react'
import { prepareRealtimeAuth, supabase } from '@/lib/supabase'

const MAX_FIRST_JOINS = 6

/**
 * Calls `onNudge` when a trade or free agent claim changed the league: nudges from other browsers
 * (broadcastLeagueUpdate) and from the cron (league-upkeep.ts). Also after a rejoin, since nudges sent meanwhile
 * are lost. `onNudge` must be stable. Signed in only: the topic is private to the league's coaches and commissioner.
 */
export function useLeagueNudges(leagueId: string, userId: string | undefined, onNudge: () => void): void {
  useEffect(() => {
    const db = supabase
    if (!db || !leagueId || !userId) return
    let stopped = false
    let joined = false
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let channel: ReturnType<typeof db.channel> | null = null

    const drop = () => {
      const old = channel
      channel = null
      if (old) void db.removeChannel(old)
    }
    const retry = () => {
      // Never joined after several tries: this viewer is not in the league.
      if (stopped || (!joined && attempts >= MAX_FIRST_JOINS)) return
      clearTimeout(timer)
      timer = setTimeout(() => void join(), Math.min(1000 * 2 ** attempts++, 30_000))
    }
    const join = async () => {
      drop()
      try {
        const { token, signedIn } = await prepareRealtimeAuth()
        if (stopped) return
        if (signedIn && !token) return retry()
        const own = db.channel(`league-trades:${leagueId}`, { config: { private: true } })
        // broadcastLeagueUpdate still holds this topic: its channel would be handed to us, then removed.
        if (own.state !== 'closed') return retry()
        channel = own
        own.on('broadcast', { event: 'trade_update' }, onNudge).subscribe(status => {
          if (stopped || channel !== own) return
          if (status === 'SUBSCRIBED') {
            attempts = 0
            if (joined) onNudge()
            joined = true
          } else retry()
        })
      } catch { retry() }
    }
    void join()

    return () => {
      stopped = true
      clearTimeout(timer)
      drop()
    }
  }, [leagueId, userId, onNudge])
}
