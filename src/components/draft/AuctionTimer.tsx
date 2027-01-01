'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { draftSounds } from '@/lib/draft-sounds'
import { calculateDeadlineTimeRemaining } from '@/lib/draft-timer'
import { syncServerClockOffset } from '@/lib/server-clock'

interface AuctionTimerProps {
  auctionEndTime: string | null
  isActive: boolean
  /** When the clock stopped (server time): silent, and nothing expires. */
  pausedAt?: string | null
  onTimeExpired: () => void
  onExtendTime?: (seconds: number) => void
  isHost?: boolean
  className?: string
}

/**
 * The live lot's last-seconds sounds, its expiry callback and the host's "add time" buttons. It shows no
 * clock: the pinned bar and the bidding card have one.
 */
export default function AuctionTimer({
  auctionEndTime,
  isActive,
  pausedAt = null,
  onTimeExpired,
  onExtendTime,
  isHost = false,
  className,
}: AuctionTimerProps) {
  const [hasExpired, setHasExpired] = useState(false)
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0)
  const lastTickSound = useRef(0)

  // Calculate time remaining
  const updateTimeRemaining = useCallback(() => {
    if (!auctionEndTime || !isActive) return

    const remaining = calculateDeadlineTimeRemaining({
      deadline: auctionEndTime,
      ...(pausedAt ? { nowMs: Date.parse(pausedAt) } : { serverClockOffsetMs }),
    })

    if (pausedAt) {
      // A lot that ran out here before the pause arrived is not sold yet.
      setHasExpired(false)
      return
    }

    // Play rapid-tick in last 5 seconds
    if (remaining > 0 && remaining <= 5 && remaining !== lastTickSound.current) {
      draftSounds.play('rapid-tick')
      lastTickSound.current = remaining
    }

    // Play sold sound + fire callback on expiry
    if (remaining === 0 && !hasExpired) {
      setHasExpired(true)
      draftSounds.play('auction-sold')
      onTimeExpired()
    }
  }, [auctionEndTime, isActive, pausedAt, onTimeExpired, hasExpired, serverClockOffsetMs])

  useEffect(() => {
    if (!auctionEndTime || !isActive) return
    let cancelled = false

    // Shared, cached clock sync (server-clock.ts) — one /api/time call per
    // 5 minutes for the whole page, even though this re-runs per auction.
    // The database still enforces expiry; the offset only drives the display.
    const syncClock = async () => {
      const offset = await syncServerClockOffset()
      if (!cancelled) setServerClockOffsetMs(offset)
    }

    syncClock()
    return () => { cancelled = true }
  }, [auctionEndTime, isActive])

  // Update timer every second
  useEffect(() => {
    if (!isActive) return

    updateTimeRemaining()
    if (pausedAt) return
    const interval = setInterval(updateTimeRemaining, 1000)

    return () => clearInterval(interval)
  }, [isActive, pausedAt, updateTimeRemaining])

  // Reset when new auction starts
  useEffect(() => {
    if (auctionEndTime && isActive) {
      setHasExpired(false)
      lastTickSound.current = 0
    }
  }, [auctionEndTime, isActive])

  if (!isActive || !isHost || !onExtendTime || hasExpired) return null

  return (
    <div role="group" aria-label="Add time to this lot" className={cn('flex items-center justify-end gap-1.5', className)}>
      <span className="mr-1 text-xs text-muted-foreground">Host: add time</span>
      {[15, 30, 60].map((sec) => (
        <Button
          key={sec}
          variant="outline"
          size="sm"
          onClick={() => onExtendTime(sec)}
          className="h-11 border-border bg-muted text-xs text-muted-foreground hover:text-foreground md:h-8"
        >
          +{sec}s
        </Button>
      ))}
    </div>
  )
}
