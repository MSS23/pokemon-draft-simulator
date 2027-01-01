'use client'

import { memo, useEffect, useRef } from 'react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { getTeamColor } from '@/lib/team-colors'
import { RoomSprite } from './RoomSprite'
import { teamSummary, type RoomTeam } from './room-logic'

interface TeamsStripProps {
  teams: RoomTeam[]
  maxPicks: number
  currentTeamId: string
  /** Next two teams up, in order. */
  nextUpIds: string[]
  viewerTeamId?: string | null
  /** picksUntilTeam() for the viewer. */
  picksUntilViewer: number | null
  pokemonById: Map<string, Pokemon>
  /** Tiered drafts have no points budget. */
  showBudget?: boolean
  /** 'chips': horizontal scroll (mobile); 'panel': vertical list (desktop sidebar). */
  variant: 'chips' | 'panel'
  className?: string
}

export function viewerTurnLabel(n: number | null): string | null {
  if (n === null) return null
  if (n === 0) return "You're on the clock"
  if (n === 1) return "You're next"
  return `Your turn in ${n} picks`
}

export const TeamsStrip = memo(function TeamsStrip({
  teams, maxPicks, currentTeamId, nextUpIds, viewerTeamId, picksUntilViewer, pokemonById, showBudget = true, variant, className,
}: TeamsStripProps) {
  const sorted = [...teams].sort((a, b) => a.draftOrder - b.draftOrder)
  const chips = variant === 'chips'
  // On phones the top banner carries the viewer's countdown.
  const label = chips ? null : viewerTurnLabel(picksUntilViewer)

  // Two chips fit on a phone. Usually the next team is beside the current one: start at the earlier of the two.
  // When full rosters lie between them, start at the current team and name the next one in the header instead.
  const listRef = useRef<HTMLOListElement>(null)
  const nowAt = sorted.findIndex(t => t.id === currentTeamId)
  const nextAt = sorted.findIndex(t => t.id === nextUpIds[0])
  const apart = nowAt >= 0 && nextAt >= 0 && Math.abs(nowAt - nextAt) > 1
  const startAt = Math.max(0, apart || nextAt < 0 ? nowAt : nowAt < 0 ? nextAt : Math.min(nowAt, nextAt))
  useEffect(() => {
    const list = listRef.current
    const first = list?.children[0] as HTMLElement | undefined
    const target = list?.children[startAt] as HTMLElement | undefined
    if (chips && list && first && target) list.scrollLeft = target.offsetLeft - first.offsetLeft
  }, [chips, startAt])

  return (
    <section aria-label="Teams" className={className}>
      <div className={cn('flex items-center justify-between gap-2 px-1', (!chips || apart) && 'mb-1')}>
        <h2 className={cn(chips && 'sr-only', 'text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground')}>Teams</h2>
        {chips && apart && (
          <span data-testid="next-team" className="min-w-0 flex-1 break-words text-xs font-semibold text-amber-700 dark:text-amber-400">Next: {sorted[nextAt].name}</span>
        )}
        {label && (
          <span data-testid="viewer-turn" className={cn(
            'shrink-0 text-xs font-semibold',
            picksUntilViewer === 0 ? 'text-primary' : picksUntilViewer === 1 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'
          )}>
            {label}
          </span>
        )}
      </div>
      <ol ref={listRef} tabIndex={chips ? 0 : undefined} className={cn(chips ? 'flex gap-2 overflow-x-auto snap-x snap-mandatory scroll-px-1 p-1 -mx-1' : 'flex flex-col gap-1.5')}>
        {sorted.map(team => {
          const s = teamSummary(team, maxPicks)
          const c = getTeamColor(team)
          const isCurrent = team.id === currentTeamId
          const upIdx = nextUpIds.indexOf(team.id)
          const isViewer = !!viewerTeamId && team.id === viewerTeamId
          const status = (
            <>
              {isCurrent && (
                <span className={cn('flex shrink-0 text-[10px] font-bold uppercase leading-tight text-primary', chips ? 'gap-1.5' : 'flex-col')}>
                  <span>Now</span>
                  {/* The end of a snake round: the same team picks again. */}
                  {upIdx === 0 && <span>Next</span>}
                </span>
              )}
              {!isCurrent && upIdx >= 0 && <span className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-400 shrink-0">{upIdx === 0 ? 'Next' : '2nd'}</span>}
            </>
          )
          return (
            <li
              key={team.id}
              data-testid={`team-chip-${team.id}`}
              aria-current={isCurrent ? 'true' : undefined}
              className={cn(
                'rounded-lg border bg-card px-2.5 py-2 transition-shadow',
                chips && 'snap-start shrink-0 w-[10.25rem]',
                isCurrent && 'ring-2 ring-primary shadow-md',
                !isCurrent && upIdx >= 0 && 'border-dashed border-amber-400/80',
                isViewer && 'bg-primary/5'
              )}
              style={{ boxShadow: isCurrent ? undefined : `inset 3px 0 0 0 ${c.base}` }}
            >
              <div className="flex items-center gap-2 min-w-0">
                {chips ? null : team.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={team.logoUrl} alt="" className="h-6 w-6 rounded object-cover shrink-0" />
                ) : (
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded text-[11px] font-black shrink-0" style={{ background: c.base, color: c.fg }} aria-hidden="true">
                    {team.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="min-w-0 line-clamp-2 break-words text-sm font-semibold leading-tight">{team.name}{isViewer && !chips && <span className="text-muted-foreground font-normal"> (you)</span>}</span>
                {!chips && status}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground tabular-nums [&>span]:whitespace-nowrap">
                {chips && isViewer && <span className="rounded bg-primary/15 px-1 text-[10px] font-bold uppercase text-foreground">You</span>}
                {chips && status}
                <span data-testid="team-slots">{s.slotsFilled}/{s.rosterSize}</span>
                {showBudget && <span data-testid="team-budget">{s.budgetLeft} left</span>}
                {showBudget && isViewer && s.slotsFilled < s.rosterSize && (
                  <span data-testid="viewer-avg-slot">avg {Math.floor(s.budgetLeft / (s.rosterSize - s.slotsFilled))}/slot</span>
                )}
                <span data-testid="team-spent">{s.spent} spent</span>
                {team.penaltyPending && <span className="text-red-600 dark:text-red-400 font-semibold">penalty</span>}
              </div>
              {team.picks.length > 0 && (
                // One row on phones, so the strip never grows; the Teams tab lists the whole roster.
                <div className={cn('mt-1 flex gap-0.5', !chips && 'flex-wrap')} aria-label={chips ? `${team.name}, latest picks` : `${team.name} picks`}>
                  {(chips ? team.picks.slice(-6) : team.picks).map(id => (
                    <RoomSprite key={id} pokemonId={id} name={pokemonById.get(id)?.name} size={22} />
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
})
