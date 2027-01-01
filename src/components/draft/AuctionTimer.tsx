'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { motion, AnimatePresence } from 'framer-motion'
import { Clock, Pause } from 'lucide-react'
import { cn } from '@/lib/utils'
import { draftSounds } from '@/lib/draft-sounds'
import { getAuctionTimerColor, useReducedMotion } from '@/lib/draft-animations'
import { calculateDeadlineTimeRemaining } from '@/lib/draft-timer'
import { syncServerClockOffset } from '@/lib/server-clock'

interface AuctionTimerProps {
  auctionEndTime: string | null
  isActive: boolean
  /** When the clock stopped (server time): shows the time left then, silently. */
  pausedAt?: string | null
  onTimeExpired: () => void
  onExtendTime?: (seconds: number) => void
  isHost?: boolean
  className?: string
}

export default function AuctionTimer({
  auctionEndTime,
  isActive,
  pausedAt = null,
  onTimeExpired,
  onExtendTime,
  isHost = false,
  className,
}: AuctionTimerProps) {
  const [timeRemaining, setTimeRemaining] = useState(0)
  const [totalDuration, setTotalDuration] = useState(0)
  const [hasExpired, setHasExpired] = useState(false)
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0)
  const lastTickSound = useRef(0)
  const reducedMotion = useReducedMotion()

  // Calculate time remaining
  const updateTimeRemaining = useCallback(() => {
    if (!auctionEndTime || !isActive) {
      setTimeRemaining(0)
      return
    }

    const remaining = calculateDeadlineTimeRemaining({
      deadline: auctionEndTime,
      ...(pausedAt ? { nowMs: Date.parse(pausedAt) } : { serverClockOffsetMs }),
    })

    setTimeRemaining(remaining)

    if (totalDuration === 0 && remaining > 0) {
      setTotalDuration(remaining)
    }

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
  }, [auctionEndTime, isActive, pausedAt, onTimeExpired, hasExpired, totalDuration, serverClockOffsetMs])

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
      setTotalDuration(0)
      lastTickSound.current = 0
    }
  }, [auctionEndTime, isActive])

  const timerColor = getAuctionTimerColor(timeRemaining, totalDuration || 60)
  const pct = totalDuration > 0 ? (timeRemaining / totalDuration) * 100 : 100
  const isCritical = !pausedAt && timeRemaining <= 10 && timeRemaining > 0
  const isFinal = !pausedAt && timeRemaining <= 5 && timeRemaining > 0

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  if (!isActive) {
    return (
      <div className={cn('flex items-center justify-center py-3 text-muted-foreground', className)}>
        <Clock className="h-4 w-4 mr-2" />
        <span className="text-sm">No active auction</span>
      </div>
    )
  }

  return (
    <div className={cn('relative', className)}>
      {/* Circular-style timer display */}
      <div className="flex flex-col items-center gap-3">
        {/* Timer circle */}
        <div className="relative w-32 h-32 md:w-40 md:h-40">
          {/* Background ring */}
          <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
            <circle
              cx="50"
              cy="50"
              r="44"
              fill="none"
              stroke="currentColor"
              strokeWidth="6"
              className="text-muted"
            />
            {/* Progress ring */}
            <motion.circle
              cx="50"
              cy="50"
              r="44"
              fill="none"
              stroke={timerColor}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${2 * Math.PI * 44}`}
              animate={{
                strokeDashoffset: `${2 * Math.PI * 44 * (1 - pct / 100)}`,
              }}
              transition={{ duration: 1, ease: 'linear' }}
            />
          </svg>

          {/* Center text */}
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <motion.span
              className="text-3xl md:text-4xl font-mono font-black"
              style={{ color: timerColor }}
              animate={
                isCritical && !reducedMotion
                  ? { scale: [1, 1.08, 1] }
                  : { scale: 1 }
              }
              transition={
                isCritical ? { duration: 0.5, repeat: Infinity } : {}
              }
            >
              {formatTime(timeRemaining)}
            </motion.span>
            {pausedAt ? (
              <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                <Pause className="h-3 w-3" aria-hidden="true" />Paused
              </span>
            ) : !hasExpired && (
              <span className="text-xs text-muted-foreground mt-0.5">remaining</span>
            )}
          </div>
        </div>

        {/* "Going once / Going twice" text */}
        <AnimatePresence mode="wait">
          {isFinal && (
            <motion.div
              key={timeRemaining <= 2 ? 'twice' : 'once'}
              className="text-center"
              initial={{ opacity: 0, y: 8, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.9 }}
              transition={{ duration: 0.2 }}
            >
              <span className="text-xl md:text-2xl font-black text-destructive">
                {timeRemaining <= 2 ? 'Going twice...' : 'Going once...'}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Expired state */}
        <AnimatePresence>
          {hasExpired && (
            <motion.div
              className="text-center"
              initial={{ opacity: 0, scale: 0.5 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: 'spring', stiffness: 200 }}
            >
              <span className="text-2xl md:text-3xl font-black text-amber-700 dark:text-amber-300">
                SOLD!
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Host controls */}
        {isHost && onExtendTime && !hasExpired && (
          <div className="flex gap-1.5 pt-2">
            <span className="text-xs text-muted-foreground self-center mr-1">Host:</span>
            {[15, 30, 60].map((sec) => (
              <Button
                key={sec}
                variant="outline"
                size="sm"
                onClick={() => onExtendTime(sec)}
                className="text-xs h-7 border-border bg-muted text-muted-foreground hover:text-foreground"
              >
                +{sec}s
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
