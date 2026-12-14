'use client'

import { useMemo } from 'react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { spendSummary } from '@/lib/team-analysis'
import { Eyebrow, HQ_CARD, HQ_SELECT, StatTile } from '@/components/team-hq/ui'
import { RosterStatTable } from './RosterStatTable'
import { DefenceMatrix } from './DefenceMatrix'
import { RoleCoverage } from './RoleCoverage'
import { RosterNotes } from './RosterNotes'
import { useAbilityOverrides, useRosterNotes } from './useRosterNotes'

export interface TeamHQPanelProps {
  teamName: string
  /** Drafted Pokemon in pick order; pass the price paid as cost. */
  roster: Pokemon[]
  /** Points budget; null or omitted hides the points (tiered drafts). */
  budget?: { total: number | null; left: number | null } | null
  maxPicks: number
  /** No notes (results, mock recap, other teams). */
  readOnly?: boolean
  /** localStorage key for notes ("teamhq:<draftId>:<teamId>"); notes show only with a key and !readOnly. */
  notesKey?: string | null
  /** With onSelectTeam: a team picker (anyone can view any team). */
  teams?: Array<{ id: string; name: string }>
  selectedTeamId?: string
  onSelectTeam?: (id: string) => void
  /** No card chrome: the parent is already an HQCard (results page). */
  bare?: boolean
  className?: string
}

/** Team HQ: the sheet's DRAFT HQ for one team (points, defence matrix, roles, stats, notes). */
export function TeamHQPanel({
  teamName, roster, budget, maxPicks, readOnly = false, notesKey = null,
  teams, selectedTeamId, onSelectTeam, bare = false, className,
}: TeamHQPanelProps) {
  const showNotes = !readOnly && !!notesKey
  const { notes, setNote } = useRosterNotes(showNotes ? notesKey : null)
  const overrides = useAbilityOverrides(roster, notes)

  const spend = useMemo(() => {
    const total = budget?.total ?? (budget?.left != null ? budget.left + roster.reduce((s, p) => s + p.cost, 0) : null)
    return spendSummary({ budgetTotal: total, costs: roster.map(p => p.cost), maxPicks })
  }, [budget, roster, maxPicks])
  const showPoints = spend.left != null

  return (
    <section aria-label={`Team HQ: ${teamName}`} className={cn('min-w-0 space-y-6', !bare && HQ_CARD, className)}>
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <Eyebrow>Team HQ</Eyebrow>
            <h3 className="text-base sm:text-lg font-bold tracking-tight break-words">{teamName}</h3>
          </div>
          {teams && onSelectTeam && teams.length > 1 && (
            <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <span className="sr-only sm:not-sr-only">Team</span>
              <select
                value={selectedTeamId ?? ''}
                onChange={e => onSelectTeam(e.target.value)}
                aria-label="Team"
                className={cn(HQ_SELECT, 'max-w-[14rem]')}
              >
                {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
        </div>
        <dl className="grid grid-cols-4 gap-2">
          <StatTile label="Slots" value={`${roster.length}/${maxPicks}`} />
          {showPoints && (
            <>
              <StatTile label="Spent" value={spend.spent} />
              <StatTile label="Points left" value={spend.left} tone={spend.left! < 0 ? 'bad' : undefined} />
              <StatTile label="Max next pick" value={spend.maxPerSlot ?? 0} />
            </>
          )}
        </dl>
      </header>

      <DefenceMatrix roster={roster} abilityOverrides={overrides} />
      <RoleCoverage roster={roster} />
      <RosterStatTable roster={roster} />
      {showNotes && <RosterNotes roster={roster} notes={notes} onChange={setNote} />}

      <p className="text-xs text-muted-foreground">Inspired by TeamBirb / ScicleX&apos;s Master Prep Doc</p>
    </section>
  )
}
