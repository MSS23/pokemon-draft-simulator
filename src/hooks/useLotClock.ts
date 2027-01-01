import { useEffect, useState } from 'react'
import { calculateDeadlineTimeRemaining } from '@/lib/draft-timer'
import { getServerClockOffsetMs, syncServerClockOffset } from '@/lib/server-clock'
import type { AuctionState } from '@/hooks/useDraftAuction'

/**
 * Seconds left on the live auction lot, on server time; stands still while the lot is paused.
 * Renders every second: call it from RoomClock, never from the draft page itself.
 */
export function useLotClock(lot: Pick<AuctionState, 'auction_end' | 'status'> | null, pausedAt: string | null): number {
  const [timeRemaining, setTimeRemaining] = useState(0)
  const active = lot?.status === 'active'
  const deadline = lot?.auction_end

  useEffect(() => {
    if (!active || !deadline) {
      setTimeRemaining(0)
      return
    }
    if (pausedAt) {
      setTimeRemaining(calculateDeadlineTimeRemaining({ deadline, nowMs: Date.parse(pausedAt) }))
      return
    }

    let cancelled = false
    const update = () => setTimeRemaining(calculateDeadlineTimeRemaining({ deadline, serverClockOffsetMs: getServerClockOffsetMs() }))
    update()
    // Shared, cached clock sync (server-clock.ts): a bid that moves the deadline costs no /api/time call.
    void syncServerClockOffset().then(() => { if (!cancelled) update() })
    const interval = setInterval(update, 1000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [active, deadline, pausedAt])

  return timeRemaining
}
