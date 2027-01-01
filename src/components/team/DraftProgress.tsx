'use client'

import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Clock, RotateCcw, Timer } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getThemedTimerColor } from '@/lib/draft-animations'
import SoundToggle from '@/components/draft/SoundToggle'

interface DraftProgressProps {
  currentTurn: number
  totalTeams: number
  maxRounds: number
  timeRemaining?: number
  teams: Array<{
    id: string
    name: string
    draftOrder: number
    picks: string[]
  }>
}

/** Who is on the clock, and the pick order of a running snake draft (spectator page). */
export default function DraftProgress({
  currentTurn,
  totalTeams,
  maxRounds,
  timeRemaining = 0,
  teams,
}: DraftProgressProps) {
  // Real pick count: skipped turns are not picks.
  const picksMade = useMemo(() => teams.reduce((sum, t) => sum + t.picks.length, 0), [teams])

  const draftInfo = useMemo(() => {
    if (totalTeams === 0) {
      return {
        currentRound: 1,
        currentPick: 1,
        pickInRound: 1,
        isReverseRound: false,
        totalPicks: picksMade,
        maxPossiblePicks: maxRounds * totalTeams,
        roundProgress: 0,
        overallProgress: 0
      }
    }

    const currentRound = Math.floor((currentTurn - 1) / totalTeams) + 1
    const pickInRound = ((currentTurn - 1) % totalTeams) + 1
    const isReverseRound = currentRound % 2 === 0
    const totalPicks = picksMade
    const maxPossiblePicks = maxRounds * totalTeams
    const roundProgress = (pickInRound / totalTeams) * 100
    const overallProgress = Math.min((totalPicks / maxPossiblePicks) * 100, 100)

    return {
      currentRound,
      currentPick: Math.min(picksMade + 1, maxPossiblePicks),
      pickInRound,
      isReverseRound,
      totalPicks,
      maxPossiblePicks,
      roundProgress,
      overallProgress
    }
  }, [currentTurn, totalTeams, maxRounds, picksMade])

  const getPickOrderVisualization = () => {
    if (totalTeams === 0) return []

    const sortedTeams = [...teams].sort((a, b) => a.draftOrder - b.draftOrder)
    const currentTeamIndex = draftInfo.isReverseRound
      ? totalTeams - draftInfo.pickInRound
      : draftInfo.pickInRound - 1

    return sortedTeams.map((team, index) => {
      const isCurrentPick = index === currentTeamIndex
      const hasPickedThisRound = draftInfo.isReverseRound
        ? index >= totalTeams - draftInfo.pickInRound
        : index < draftInfo.pickInRound

      return {
        ...team,
        isCurrentPick,
        hasPickedThisRound,
        orderInRound: draftInfo.isReverseRound ? totalTeams - index : index + 1
      }
    })
  }

  const pickOrder = getPickOrderVisualization()
  const currentPickingTeam = pickOrder.find(t => t.isCurrentPick)

  // Format timer display
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    if (mins > 0) return `${mins}:${secs.toString().padStart(2, '0')}`
    return `${secs}s`
  }

  const timeLimit = draftInfo.maxPossiblePicks > 0 ? timeRemaining : 0
  const timerColor = getThemedTimerColor(timeRemaining, timeLimit > 0 ? timeLimit : 90)
  const isTimerCritical = timeRemaining > 0 && timeRemaining <= 10
  const isTimerWarning = timeRemaining > 0 && timeRemaining <= 30

  return (
    <div className="w-full space-y-3">
      {/* On the Clock Banner. Transform and opacity only: an endless box-shadow animation repaints the page on every frame. */}
      <div className="relative motion-safe:animate-[clockBreathe_1.8s_ease-in-out_infinite]">
        <div aria-hidden className="absolute inset-0 rounded-xl opacity-0 shadow-[0_0_20px_4px_rgba(59,130,246,0.4)] motion-safe:animate-[clockGlow_1.8s_ease-in-out_infinite]" />
        <div className="relative w-full overflow-hidden rounded-xl border-2 border-blue-400 bg-background bg-gradient-to-r from-blue-500/10 via-blue-400/5 to-blue-500/10 p-4 dark:border-blue-500 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            {/* Left: Team name + status */}
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="flex items-center justify-center rounded-lg bg-blue-600 p-2 text-white">
                <Timer className="h-5 w-5" />
              </div>
              <div key={currentPickingTeam?.name} className="min-w-0 motion-safe:animate-[clockTeamIn_200ms_ease-out]">
                <span className="text-lg sm:text-xl font-bold text-foreground truncate block">
                  {currentPickingTeam?.name ?? '...'}
                </span>
                <p className="text-xs text-muted-foreground font-medium">is on the clock</p>
              </div>
            </div>

            {/* Center: Timer */}
            {timeRemaining > 0 && (
              <div
                className={cn(
                  'flex items-center gap-2 px-4 py-2 rounded-xl font-mono text-lg sm:text-2xl font-bold transition-colors',
                  isTimerCritical
                    ? 'bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 motion-safe:animate-[clockCritical_0.5s_ease-in-out_infinite]'
                    : isTimerWarning
                    ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-400'
                    : 'bg-background/80 text-foreground'
                )}
                style={{ color: timerColor }}
              >
                <Clock className={cn('h-4 w-4 sm:h-5 sm:w-5', isTimerCritical && 'motion-safe:animate-bounce')} />
                {formatTime(timeRemaining)}
              </div>
            )}

            {/* Right: Sound toggle */}
            <SoundToggle className="flex-shrink-0" />
          </div>

          {/* Stats bar */}
          <div className="flex items-center gap-3 mt-3">
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-background/60 rounded-lg text-xs">
              <span className="text-muted-foreground">Round</span>
              <span className="font-bold">{draftInfo.currentRound}</span>
              {draftInfo.isReverseRound && (
                <RotateCcw className="h-3 w-3 text-muted-foreground" />
              )}
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-background/60 rounded-lg text-xs">
              <span className="text-muted-foreground">Pick</span>
              <span className="font-bold">{draftInfo.currentPick}</span>
              <span className="text-muted-foreground">/ {draftInfo.maxPossiblePicks}</span>
            </div>
            <div className="flex-1 min-w-[80px]">
              <Progress aria-label="Draft progress" value={draftInfo.overallProgress} className="h-2" />
            </div>
          </div>
        </div>
      </div>

      {/* Pick order visualization */}
      <div tabIndex={0} role="region" aria-label="Pick order" className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-thin">
        {pickOrder.map((team) => (
          <Badge
            key={team.id}
            variant={team.isCurrentPick ? 'default' : 'outline'}
            className={cn(
              'flex-shrink-0 text-xs px-3 py-1 transition-all',
              team.isCurrentPick
                ? 'bg-primary text-primary-foreground shadow-md scale-110 font-semibold'
              : team.hasPickedThisRound
                ? 'bg-muted text-muted-foreground line-through opacity-50'
                : 'text-foreground'
            )}
          >
            {team.name}
          </Badge>
        ))}
      </div>
    </div>
  )
}
