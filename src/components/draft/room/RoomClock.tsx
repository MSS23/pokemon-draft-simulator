'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useDraftTimers, type DraftTimersResult } from '@/hooks/useDraftTimers'
import { useLotClock } from '@/hooks/useLotClock'
import { useTurnNotifications } from '@/hooks/useTurnNotifications'
import type { AuctionState } from '@/hooks/useDraftAuction'

type Clock = Pick<DraftTimersResult, 'pickTimeRemaining' | 'isQuietPaused' | 'quietResumesAt' | 'isPenaltyTurn' | 'turnLimitSec'> & {
  /** Seconds left on the live auction lot. */
  lotTimeRemaining: number
}

const ClockContext = createContext<Clock | null>(null)

/**
 * Owns everything that changes each second: the pick timer (with its sounds and the tick at zero), the
 * lot countdown and the time warnings. The page passes the room as children, so a second renders only
 * the ClockValue parts, never the page or the pool.
 */
export function RoomClock({ timers, alerts, lot, lotPausedAt, children }: {
  timers: Parameters<typeof useDraftTimers>[0]
  alerts: Omit<Parameters<typeof useTurnNotifications>[0], 'pickTimeRemaining' | 'onAutoSkip' | 'timeLimit'>
  lot: AuctionState | null
  lotPausedAt: string | null
  children: ReactNode
}) {
  const { pickTimeRemaining, isQuietPaused, quietResumesAt, isPenaltyTurn, turnLimitSec, handleAutoSkip } = useDraftTimers(timers)
  const lotTimeRemaining = useLotClock(lot, lotPausedAt)
  useTurnNotifications({
    ...alerts,
    muted: alerts.muted || isQuietPaused,
    pickTimeRemaining,
    timeLimit: turnLimitSec,
    onAutoSkip: handleAutoSkip,
  })
  const clock = useMemo(
    () => ({ pickTimeRemaining, isQuietPaused, quietResumesAt, isPenaltyTurn, turnLimitSec, lotTimeRemaining }),
    [pickTimeRemaining, isQuietPaused, quietResumesAt, isPenaltyTurn, turnLimitSec, lotTimeRemaining],
  )
  return <ClockContext.Provider value={clock}>{children}</ClockContext.Provider>
}

/** The only place to read the clock: what it returns renders again every second, so keep it small. */
export function ClockValue({ children }: { children: (clock: Clock) => ReactNode }) {
  const clock = useContext(ClockContext)
  if (!clock) throw new Error('ClockValue must be inside RoomClock')
  return children(clock)
}
