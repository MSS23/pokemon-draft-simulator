'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { draftSounds } from '@/lib/draft-sounds'
import { useLatest } from '@/hooks/useLatest'

interface AuctionTimerProps {
  auctionEndTime: string | null
  /** Seconds left from RoomClock, the same number the room shows. */
  timeRemaining: number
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
  timeRemaining,
  isActive,
  pausedAt = null,
  onTimeExpired,
  onExtendTime,
  isHost = false,
  className,
}: AuctionTimerProps) {
  const expire = useLatest(onTimeExpired)
  const expiredFor = useRef<string | null>(null)

  useEffect(() => {
    // Time left again (the clock was corrected) or a pause: this end has not passed, so 0 counts again.
    if (!isActive || pausedAt || timeRemaining > 0) expiredFor.current = null
    if (!isActive || pausedAt) return
    if (timeRemaining > 5) return
    if (timeRemaining > 0) {
      draftSounds.play('rapid-tick')
      return
    }
    if (!auctionEndTime || expiredFor.current === auctionEndTime) return
    expiredFor.current = auctionEndTime
    draftSounds.play('auction-sold')
    expire.current()
  }, [timeRemaining, auctionEndTime, isActive, pausedAt, expire])

  if (!isActive || !isHost || !onExtendTime || (timeRemaining === 0 && !pausedAt)) return null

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
