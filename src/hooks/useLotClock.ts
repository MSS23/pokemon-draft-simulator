import { useEffect, useReducer } from 'react'
import { calculateDeadlineTimeRemaining } from '@/lib/draft-timer'
import { getServerClockOffsetMs, syncServerClockOffset } from '@/lib/server-clock'
import type { AuctionState } from '@/hooks/useDraftAuction'

/**
 * Seconds left on the live auction lot, on server time; stands still while the lot is paused.
 * The only countdown of a lot: display, sounds and expiry all follow it. Worked out on each render, so a
 * new lot never shows the last one's 0 and a corrected clock counts at once.
 * Renders every second: call it from RoomClock, never from the draft page itself.
 */
export function useLotClock(lot: Pick<AuctionState, 'auction_end' | 'status'> | null, pausedAt: string | null): number {
  const [, tick] = useReducer((n: number) => n + 1, 0)
  const deadline = lot?.status === 'active' ? lot.auction_end : null

  useEffect(() => {
    if (!deadline || pausedAt) return
    // Shared, cached clock sync (server-clock.ts): a bid that moves the deadline costs no /api/time call.
    void syncServerClockOffset().then(tick)
    const interval = setInterval(tick, 1000)
    return () => clearInterval(interval)
  }, [deadline, pausedAt])

  return calculateDeadlineTimeRemaining({
    deadline,
    ...(pausedAt ? { nowMs: Date.parse(pausedAt) } : { serverClockOffsetMs: getServerClockOffsetMs() }),
  })
}
