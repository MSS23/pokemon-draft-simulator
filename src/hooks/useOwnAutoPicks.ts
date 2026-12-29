import { useEffect, useRef, type MutableRefObject } from 'react'
import { announceAutoPick } from '@/lib/auto-pick-notice'

interface PickRow { id: string; team_id: string; pokemon_id: string; pokemon_name: string }

/**
 * Tells a player about picks the server made for their team when another client or the cron ticked:
 * new rows of their own team in the refreshed draft. Only the tick reply knows the source, so this
 * notice names none, and the pick id keeps the two from both showing.
 */
export function useOwnAutoPicks({ picks, teamId, timedOut, autoDraft, attemptedPickRef }: {
  /** The recorded rows, never optimistic ones; undefined = not loaded or nothing to watch. */
  picks: readonly PickRow[] | undefined
  teamId: string | null | undefined
  /** The clock had run out when the rows arrived. */
  timedOut: boolean
  autoDraft: boolean
  /** The Pokemon this tab last tried to draft itself. */
  attemptedPickRef: MutableRefObject<string | null>
}) {
  const known = useRef<{ teamId: string; ids: Set<string> } | null>(null)
  useEffect(() => {
    if (!picks || !teamId) return
    const before = known.current
    const own = picks.filter(p => p.team_id === teamId)
    known.current = { teamId, ids: new Set(own.map(p => p.id)) }
    if (before?.teamId !== teamId || (!timedOut && !autoDraft)) return
    for (const p of own) {
      if (before.ids.has(p.id) || p.pokemon_id === attemptedPickRef.current) continue
      announceAutoPick({ pickId: p.id, teamId: p.team_id, name: p.pokemon_name }, { viewerTeamId: teamId, reason: timedOut ? 'timeout' : 'auto_draft' })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the clock is read as it stood when the pick arrived
  }, [picks, teamId])
}
