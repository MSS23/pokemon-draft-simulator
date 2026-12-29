'use client'

import { memo } from 'react'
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
  const label = viewerTurnLabel(picksUntilViewer)
  const chips = variant === 'chips'

  return (
    <section aria-label="Teams" className={className}>
      <div className="flex items-center justify-between gap-2 px-1 mb-1">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Teams</h3>
        {label && (
          <span data-testid="viewer-turn" className={cn(
            'text-xs font-semibold',
            picksUntilViewer === 0 ? 'text-primary' : picksUntilViewer === 1 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
          )}>
            {label}
          </span>
        )}
      </div>
      <ol className={cn(chips ? 'flex gap-2 overflow-x-auto snap-x snap-mandatory scroll-px-1 p-1 -mx-1' : 'flex flex-col gap-1.5')}>
        {sorted.map(team => {
          const s = teamSummary(team, maxPicks)
          const c = getTeamColor(team)
          const isCurrent = team.id === currentTeamId
          const upIdx = nextUpIds.indexOf(team.id)
          const isViewer = !!viewerTeamId && team.id === viewerTeamId
          return (
            <li
              key={team.id}
              data-testid={`team-chip-${team.id}`}
              aria-current={isCurrent ? 'true' : undefined}
              className={cn(
                'rounded-lg border bg-card px-2.5 py-2 transition-shadow',
                chips && 'snap-start shrink-0 w-max min-w-[11.5rem] max-w-[17rem]',
                isCurrent && 'ring-2 ring-primary shadow-md',
                !isCurrent && upIdx >= 0 && 'border-dashed border-amber-400/80',
                isViewer && 'bg-primary/5'
              )}
              style={{ boxShadow: isCurrent ? undefined : `inset 3px 0 0 0 ${c.base}` }}
            >
              <div className="flex items-center gap-2 min-w-0">
                {team.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={team.logoUrl} alt="" className="h-6 w-6 rounded object-cover shrink-0" />
                ) : (
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded text-[11px] font-black shrink-0" style={{ background: c.base, color: c.fg }} aria-hidden="true">
                    {team.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="font-semibold text-sm truncate flex-1">{team.name}{isViewer && <span className="text-muted-foreground font-normal"> (you)</span>}</span>
                {isCurrent && <span className="text-[10px] font-bold uppercase text-primary shrink-0">Now</span>}
                {!isCurrent && upIdx >= 0 && <span className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400 shrink-0">{upIdx === 0 ? 'Next' : '2nd'}</span>}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground tabular-nums [&>span]:whitespace-nowrap">
                <span data-testid="team-slots">{s.slotsFilled}/{s.rosterSize}</span>
                {showBudget && <span data-testid="team-budget">{s.budgetLeft} left</span>}
                {showBudget && isViewer && s.slotsFilled < s.rosterSize && (
                  <span data-testid="viewer-avg-slot">avg {Math.floor(s.budgetLeft / (s.rosterSize - s.slotsFilled))}/slot</span>
                )}
                <span data-testid="team-spent">{s.spent} spent</span>
                {team.penaltyPending && <span className="text-red-600 dark:text-red-400 font-semibold">penalty</span>}
              </div>
              {team.picks.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-0.5" aria-label={`${team.name} picks`}>
                  {team.picks.map(id => (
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
