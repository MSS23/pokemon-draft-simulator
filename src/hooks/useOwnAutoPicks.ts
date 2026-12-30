import { useEffect, useRef } from 'react'
import { announceAutoPick } from '@/lib/auto-pick-notice'
import type { OwnAutoPick } from '@/lib/auto-pick-reason'

interface PickRow { id: string; team_id: string; pokemon_id: string; pokemon_name: string }

/** When to ask about a new pick. The record is written just after the pick, so one early answer can miss it. */
export const AUTO_PICK_CHECKS_MS = [1_000, 5_000, 15_000] as const

/**
 * Tells a player about picks the server made for their team when another client or the cron ticked,
 * or while this one was offline. Only the server's private record decides (`/api/draft/[id]/auto-picks`),
 * never this client's clock. The notice itself shows once per pick id.
 */
export function useOwnAutoPicks({ picks, teamId, draftId, connected }: {
  /** The recorded rows, never optimistic ones; undefined = not loaded or nothing to watch. */
  picks: readonly PickRow[] | undefined
  teamId: string | null | undefined
  /** The draft uuid; undefined when the viewer is not signed in, because the record has no reader then. */
  draftId: string | undefined
  /** A change restarts the checks still owed: the reconnect can bring the same `picks` array back. */
  connected: boolean
}) {
  /** The team's picks when the room opened: history, not news. A later, emptier snapshot never changes it. */
  const opened = useRef<{ teamId: string; ids: Set<string> } | null>(null)
  /** Answered checks per pick made since. A pick the server has no record of was made by a person. */
  const checks = useRef(new Map<string, number>())
  useEffect(() => {
    if (!picks || !teamId) return
    const own = picks.filter(p => p.team_id === teamId)
    if (opened.current?.teamId !== teamId) {
      opened.current = { teamId, ids: new Set(own.map(p => p.id)) }
      return
    }
    const known = opened.current.ids
    const open = () => own.filter(p => !known.has(p.id) && (checks.current.get(p.id) ?? 0) < AUTO_PICK_CHECKS_MS.length)
    if (!draftId || !open().length) return
    let cancelled = false
    void (async () => {
      for (const wait of AUTO_PICK_CHECKS_MS) {
        await new Promise(resolve => setTimeout(resolve, wait))
        if (cancelled || !open().length) return
        try {
          const res = await fetch(`/api/draft/${draftId}/auto-picks`)
          if (!res.ok) continue // Not an answer: the next check or refresh asks again.
          const recorded = ((await res.json()) as { picks: OwnAutoPick[] }).picks
          if (cancelled) return
          for (const p of open()) {
            const record = recorded.find(r => r.pickId === p.id)
            checks.current.set(p.id, record ? AUTO_PICK_CHECKS_MS.length : (checks.current.get(p.id) ?? 0) + 1)
            if (record) announceAutoPick({ ...record, teamId, name: p.pokemon_name }, { viewerTeamId: teamId })
          }
        } catch { /* offline: the reconnect asks again */ }
      }
    })()
    return () => { cancelled = true }
  }, [picks, teamId, draftId, connected])
}
