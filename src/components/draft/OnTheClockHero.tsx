'use client'

/**
 * OnTheClockHero — broadcast-style "ON THE CLOCK" panel.
 *
 * Visual hierarchy:
 *  - Eyebrow: ROUND N · PICK M / TOTAL
 *  - Marquee: team-color-flooded panel with team name + "ON THE CLOCK"
 *  - Big numeric clock (m:ss, h:mm:ss for long timers), color-shifted by urgency
 *    (last 10 minutes of a long timer, last 30 s of a short one)
 *  - State badges: paused by host, night pause, penalty timer, make-up round
 *  - "Next up: A, then B" + on-deck strip (make-up queue aware)
 *  - `compact`: the bar pinned under the header. Your own turn turns it green and says so in words;
 *    the last 10 seconds turn the whole bar amber, the last 5 red.
 *
 * Pure presentational; receives all timing from props (server-derived).
 */

import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { getTeamColor } from '@/lib/team-colors'
import { upcomingSnakeTurns } from '@/utils/draft'
import { formatClock } from '@/lib/draft-clock'
import { clockUrgency, formatLimit, formatQuietResume, turnSlotLabel } from '@/components/draft/room/room-logic'
import { Clock, ChevronRight, Pause, Moon, AlertTriangle, RotateCcw } from 'lucide-react'

interface TeamShape {
  id: string
  name: string
  userName?: string
  draftOrder: number
  picks: string[]
}

interface OnTheClockHeroProps {
  teams: TeamShape[]
  currentTeamId: string
  userTeamId?: string | null
  currentTurn: number
  maxRounds: number
  timeRemaining: number
  timeLimit: number
  draftStatus: 'waiting' | 'drafting' | 'completed' | 'paused'
  /** wishlist_then_skip drafts: owed-pick queue (fetchMakeupQueue). */
  makeupQueue?: string[] | null
  /** Night pause holds the clock (useDraftTimers). */
  isQuietPaused?: boolean
  quietResumesAt?: string | null
  /** settings.quietHours.timeZone, for "resumes 08:00 London". */
  quietTimeZone?: string | null
  /** Team on the clock is on the shorter skip-penalty limit. */
  isPenaltyTurn?: boolean
  /** Limit for this turn (penalty or normal); defaults to timeLimit. */
  turnLimitSec?: number
  /** One-row sticky bar (phones). */
  auctionRoom?: boolean
  compact?: boolean
  /** Phones, compact bar: "Your turn in 3 picks". */
  viewerTurn?: string | null
  className?: string
}

const TONE: Record<ReturnType<typeof clockUrgency>, string> = {
  calm: 'text-white',
  warn: 'text-amber-300',
  urgent: 'text-orange-300',
  critical: 'text-red-400',
}

/** Compact bar colours: text on each is at least 4.5:1, at the 80% opacity of the small lines too. */
const BAR = {
  calm: 'bg-[#102239] text-white',
  yours: 'bg-emerald-800 text-white',
  amber: 'bg-amber-400 text-slate-950',
  red: 'bg-red-800 text-white',
}

export function OnTheClockHero({
  teams,
  currentTeamId,
  userTeamId,
  currentTurn,
  maxRounds,
  timeRemaining,
  timeLimit,
  draftStatus,
  makeupQueue,
  isQuietPaused = false,
  quietResumesAt,
  quietTimeZone,
  isPenaltyTurn = false,
  turnLimitSec,
  auctionRoom = false,
  compact = false,
  viewerTurn,
  className,
}: OnTheClockHeroProps) {
  const totalTeams = teams.length
  const sortedTeams = useMemo(
    () => [...teams].sort((a, b) => a.draftOrder - b.draftOrder),
    [teams]
  )


  const currentTeam = useMemo(
    () => teams.find(t => t.id === currentTeamId) ?? null,
    [teams, currentTeamId]
  )

  // Skips teams whose rosters are full and stops once no picks remain.
  const onDeck = useMemo(
    () => auctionRoom || draftStatus === 'completed'
      ? []
      : upcomingSnakeTurns(sortedTeams, currentTurn, currentTeamId, Math.max(maxRounds, 1), 3, makeupQueue),
    [currentTurn, currentTeamId, sortedTeams, maxRounds, draftStatus, makeupQueue, auctionRoom]
  )

  // Real pick counts: skipped turns are not picks, and turns can pass teams x rounds.
  const totalPicks = totalTeams * Math.max(maxRounds, 1)
  const picksMade = teams.reduce((sum, t) => sum + t.picks.length, 0)
  const round = totalTeams > 0 ? Math.floor((currentTurn - 1) / totalTeams) + 1 : 1
  const pickInRound = totalTeams > 0 ? ((currentTurn - 1) % totalTeams) + 1 : 1
  const isMakeup = !!makeupQueue && totalTeams > 0 && currentTurn > totalPicks
  const makeupLabel = isMakeup ? turnSlotLabel(currentTurn, totalTeams, Math.max(maxRounds, 1)) : null

  const teamColor = currentTeam ? getTeamColor(currentTeam) : getTeamColor({ draftOrder: 1 })
  const isUserTurn = !!userTeamId && currentTeamId === userTeamId
  const isPaused = draftStatus === 'paused'
  const isUntimed = timeLimit <= 0
  const limit = turnLimitSec ?? timeLimit
  const frozen = isPaused || isQuietPaused
  const urgency = isUntimed || frozen ? 'calm' : clockUrgency(timeRemaining, limit)
  const clockTone = TONE[urgency]
  const clockText = isUntimed ? 'NO LIMIT' : formatClock(timeRemaining)
  const resumeText = isQuietPaused && quietResumesAt ? formatQuietResume(quietResumesAt, quietTimeZone) : ''
  const nextUpText = onDeck.length > 0
    ? `Next up: ${onDeck[0].team.name}${onDeck[1] ? `, then ${onDeck[1].team.name}` : ''}`
    : ''

  if (draftStatus !== 'drafting' && draftStatus !== 'paused') return null

  const badges = (
    <>
      {isPaused && (
        <span className="inline-flex items-center gap-1 rounded-full bg-black/60 border border-white/20 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
          <Pause className="h-3 w-3" aria-hidden="true" /> Paused by host
        </span>
      )}
      {!isPaused && isQuietPaused && (
        <span data-testid="quiet-badge" className="inline-flex items-center gap-1 rounded-full bg-indigo-950/80 border border-indigo-300/40 px-2 py-0.5 text-[11px] font-semibold text-indigo-100">
          <Moon className="h-3 w-3" aria-hidden="true" /> Paused overnight{resumeText ? `, resumes ${resumeText}` : ''}
        </span>
      )}
      {isPenaltyTurn && limit > 0 && (
        <span data-testid="penalty-badge" className="inline-flex items-center gap-1 rounded-full bg-red-950/80 border border-red-300/40 px-2 py-0.5 text-[11px] font-semibold text-red-100">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" /> {formatLimit(limit)} penalty timer
        </span>
      )}
      {makeupLabel && (
        <span data-testid="makeup-badge" className="inline-flex items-center gap-1 rounded-full bg-amber-950/80 border border-amber-300/40 px-2 py-0.5 text-[11px] font-semibold text-amber-100">
          <RotateCcw className="h-3 w-3" aria-hidden="true" /> Make-up round {makeupLabel}
        </span>
      )}
    </>
  )

  const turnWords = makeupLabel ? 'make-up pick' : `round ${round}`
  const liveRegion = (
    <div role="status" aria-live="polite" className="sr-only">
      {isUserTurn ? `Your turn, ${turnWords}` : `${currentTeam?.name ?? 'Team'} is on the clock, ${turnWords}`}
      {isPaused ? ', paused by host' : isQuietPaused ? `, paused overnight${resumeText ? ` until ${resumeText}` : ''}` : ''}
    </div>
  )

  if (compact) {
    const mine = isUserTurn && !frozen
    const lastSeconds = isUntimed || frozen || timeRemaining > 10 ? null : timeRemaining > 5 ? 'amber' : 'red'
    const tone = lastSeconds ?? (mine ? 'yours' : 'calm')
    const slot = auctionRoom ? 'Auction' : makeupLabel ? `Make-up ${makeupLabel}` : `R${round} ${round % 2 ? '→' : '←'} · P${pickInRound}`
    const yours = auctionRoom ? 'Your nomination' : makeupLabel ? 'Your make-up pick' : 'Your pick'
    return (
      <div
        className={cn('relative w-full overflow-hidden rounded-xl border-l-4 px-4 py-2', BAR[tone], mine && 'ring-2 ring-inset ring-white', className)}
        style={{ borderColor: `rgb(${teamColor.rgb} / 0.7)` }}
        data-testid="on-the-clock-compact"
        data-tone={tone}
        data-yours={mine || undefined}
      >
        {liveRegion}
        <div className="flex items-center gap-2 min-w-0">
          <span className="h-2.5 w-2.5 rounded-full shrink-0 motion-safe:animate-pulse" style={{ background: teamColor.accent }} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-xs uppercase tracking-wider opacity-80 font-bold truncate">
              {slot}{isUserTurn ? ` · ${currentTeam?.name ?? 'You'}` : ''}
              {!isUserTurn && viewerTurn && <span className="normal-case tracking-normal md:hidden"> · {viewerTurn}</span>}
            </div>
            <div className={cn('truncate font-black', mine ? 'text-lg uppercase leading-5 tracking-wide' : 'text-sm')}>
              {isUserTurn ? yours : currentTeam?.name ?? '—'}
            </div>
          </div>
          <div role="timer" className={cn('font-mono tabular-nums font-bold text-2xl md:text-3xl leading-none shrink-0 inline-flex items-center gap-1', tone === 'calm' && clockTone)}>
            {frozen && !isUntimed && (isQuietPaused && !isPaused
              ? <Moon className="h-4 w-4" aria-hidden="true" />
              : <Pause className="h-4 w-4" aria-hidden="true" />)}
            {clockText}
          </div>
        </div>
        {(isPaused || isQuietPaused || isPenaltyTurn || makeupLabel || nextUpText) && (
          <div role="group" aria-label="Clock details" tabIndex={0} className="mt-1 flex items-center gap-1.5 overflow-x-auto text-[11px] whitespace-nowrap">
            {badges}
            {nextUpText && <span className="opacity-80">{nextUpText}</span>}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'relative w-full overflow-hidden rounded-2xl border-2 shadow-2xl transition-shadow',
        (urgency === 'urgent' || urgency === 'critical') && 'ring-4 ring-red-500/50',
        className
      )}
      style={{
        borderColor: `rgb(${teamColor.rgb} / 0.7)`,
        background: `linear-gradient(115deg, ${teamColor.gradient} 0%, #0b1220 55%, #050816 100%)`,
      }}
    >
      {/* Turn-only live region: the wrapper used to be live and re-announced every clock tick. */}
      {liveRegion}
      {/* shimmer / scanline accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          background:
            'repeating-linear-gradient(135deg, transparent 0 12px, rgba(255,255,255,0.04) 12px 13px)',
        }}
      />

      {/* paused overlay */}
      {isPaused && (
        <div className="pointer-events-none absolute inset-0 bg-black/40 backdrop-blur-[1px] flex items-center justify-center">
          <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-black/70 text-white border border-white/20 text-sm font-bold tracking-wide uppercase">
            <Pause className="h-4 w-4" /> Paused by host
          </div>
        </div>
      )}

      <div className="relative z-10 flex flex-col gap-3 px-5 py-4 sm:px-7 sm:py-5">
        {/* Eyebrow */}
        <div className="flex items-center justify-between gap-3 text-[11px] uppercase tracking-[0.18em] text-white/70 font-semibold">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-2 w-2 rounded-full animate-pulse"
              style={{ background: teamColor.accent }}
            />
            {makeupLabel ? (
              <span>Make-up pick {makeupLabel}</span>
            ) : (
              <>
                <span>Round {round}</span>
                <span className="text-white/30">/</span>
                <span>Pick {pickInRound} of {totalTeams}</span>
              </>
            )}
            <span className="text-white/30 hidden sm:inline">·</span>
            <span className="hidden sm:inline">Overall {Math.min(picksMade + 1, totalPicks)} / {totalPicks}</span>
          </div>
          <div className="text-white/50 hidden sm:block">
            {isUserTurn ? 'You are on the clock' : 'Live Broadcast'}
          </div>
        </div>

        {/* Main row: team brand + clock */}
        <div className="flex items-center justify-between gap-4 sm:gap-6">
          <div className="min-w-0 flex items-center gap-3 sm:gap-4">
            <div
              className="flex h-12 w-12 sm:h-16 sm:w-16 items-center justify-center rounded-xl text-2xl sm:text-3xl font-black shadow-lg"
              style={{
                background: teamColor.base,
                color: teamColor.fg,
                boxShadow: `0 0 30px rgb(${teamColor.rgb} / 0.45)`,
              }}
              aria-hidden="true"
            >
              {currentTeam?.name?.charAt(0).toUpperCase() ?? '?'}
            </div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-xs uppercase tracking-[0.22em] text-white/70 font-bold">
                {isUserTurn ? 'You — On the Clock' : 'On the Clock'}
              </div>
              <div className="text-2xl sm:text-4xl font-black tracking-tight text-white truncate">
                {currentTeam?.name ?? '—'}
              </div>
              {currentTeam?.userName && (
                <div className="text-xs sm:text-sm text-white/60 truncate">
                  {currentTeam.userName}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end shrink-0">
            <div className="text-[10px] sm:text-xs uppercase tracking-[0.22em] text-white/70 font-bold flex items-center gap-1">
              <Clock className="h-3 w-3" />
              <span>Clock</span>
            </div>
            <div
              className={cn(
                'font-mono tabular-nums font-black leading-none transition-colors',
                isUntimed ? 'text-2xl sm:text-4xl' : 'text-4xl sm:text-6xl',
                clockTone,
                !frozen && urgency === 'critical' && timeRemaining > 0 && 'motion-safe:animate-pulse'
              )}
              style={{
                textShadow: `0 0 24px rgb(${teamColor.rgb} / 0.55)`,
              }}
            >
              {clockText}
            </div>
          </div>
        </div>

        {(isQuietPaused || isPenaltyTurn || makeupLabel || nextUpText) && (
          <div className="flex flex-wrap items-center gap-2">
            {!isPaused && badges}
            {nextUpText && <span data-testid="next-up" className="text-xs text-white/75 font-medium">{nextUpText}</span>}
          </div>
        )}

        {/* On-deck strip */}
        {onDeck.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pt-2 border-t border-white/10 -mx-1 px-1 scrollbar-thin">
            <span className="text-[10px] uppercase tracking-[0.2em] text-white/60 font-bold shrink-0 pl-1">
              On Deck
            </span>
            {onDeck.map(({ team, pick }, idx) => {
              const c = getTeamColor(team)
              const isUser = !!userTeamId && team.id === userTeamId
              return (
                <div key={pick} className="flex items-center shrink-0">
                  {idx > 0 && <ChevronRight className="h-3 w-3 text-white/30 mx-1" />}
                  <div
                    className={cn(
                      'flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-semibold border',
                      isUser ? 'ring-2 ring-white/40' : ''
                    )}
                    style={{
                      background: `rgb(${c.rgb} / 0.18)`,
                      borderColor: `rgb(${c.rgb} / 0.5)`,
                      color: '#fff',
                    }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: c.base }}
                      aria-hidden="true"
                    />
                    <span className="truncate max-w-[120px]">{team.name}</span>
                    <span className="font-mono text-white/60">#{pick}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

export default OnTheClockHero
