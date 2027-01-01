import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { draftSounds } from '@/lib/draft-sounds'
import { notify } from '@/lib/notifications'
import { readPickAlerts, savePickAlerts, vibrate } from '@/lib/pick-alerts'
import { useLatest } from '@/hooks/useLatest'

/** The viewer's switch for every pick alert. */
export function usePickAlertSetting(userId: string): [on: boolean, set: (on: boolean) => void] {
  // Read while rendering: one render with the default could alert someone who said no.
  const saved = useMemo(() => readPickAlerts(userId), [userId])
  const [changed, setChanged] = useState<{ userId: string; on: boolean } | null>(null)
  // The same account in another tab.
  useEffect(() => {
    const sync = () => {
      const on = readPickAlerts(userId)
      setChanged((before) => before?.userId === userId && before.on === on ? before : { userId, on })
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [userId])
  const set = useCallback((next: boolean) => {
    savePickAlerts(userId, next)
    setChanged({ userId, on: next })
  }, [userId])
  return [changed?.userId === userId ? changed.on : saved, set]
}

/**
 * "You're on the clock" and "You're up next" while the room is open: message, sound (its own mute
 * button) and vibration, once per turn.
 */
export function usePickAlerts({ on, live, turn, picksUntilViewer, confirming = false }: {
  on: boolean
  /** The draft is running; undefined until the room has loaded, so opening a page alerts nobody. */
  live: boolean | undefined
  turn: number
  /** 0 = on the clock, 1 = next, null = no team or no pick left. */
  picksUntilViewer: number | null
  /** The confirm sheet is open: the "Your Turn!" toast would cover it. */
  confirming?: boolean
}): void {
  const seen = useRef<{ live: boolean; turn: number } | null>(null)
  const latest = useLatest(on)
  useEffect(() => {
    if (live === undefined) return
    const before = seen.current
    seen.current = { live, turn }
    if (!before || !live || (before.live && before.turn === turn) || !latest.current) return
    if (picksUntilViewer === 0) {
      draftSounds.play('your-turn')
      notify.yourTurn() // no time: the pinned clock has it, and a phone waking late has less than the full turn
      vibrate([200, 100, 200])
    } else if (picksUntilViewer === 1) {
      draftSounds.play('tick')
      notify.info("You're up next", 'One more pick, then it is your turn.')
      vibrate(100)
    }
  }, [live, turn, picksUntilViewer, latest])
  const over = confirming || !live || picksUntilViewer !== 0
  useEffect(() => { if (over) notify.yourTurnOver() }, [over])
}
