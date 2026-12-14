'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { BarChart3, ChevronDown, Swords } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TeamHQPanel } from '@/components/draft/hq/TeamHQPanel'
import { HQCard, SectionHeader } from '@/components/team-hq/ui'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { cn } from '@/lib/utils'
import type { Pokemon } from '@/types'

export interface ResultsAnalysisProps {
  teams: Array<{ id: string; name: string; budgetRemaining?: number | null }>
  picks: Array<{ team_id: string; pokemon_id: string; cost: number; pick_order: number }>
  viewerTeamId: string | null
  maxPicks: number
  /** Points budget per team; null hides points (tiered drafts). */
  budgetPerTeam: number | null
  /** A round-robin league made from this draft: prep links to it. */
  leagueId: string | null
  /** Room code or draft id, for /draft/<key>/prep. */
  draftKey: string
}

/** Where "Prep a matchup" goes: the league's prep page, else the draft's own prep page with the viewer's team. */
export function prepHref(leagueId: string | null, draftKey: string, viewerTeamId: string | null): string {
  if (leagueId) return `/league/${leagueId}/prep`
  return `/draft/${draftKey}/prep${viewerTeamId ? `?team=${encodeURIComponent(viewerTeamId)}` : ''}`
}

/** Read-only Team HQ for any team after the draft, plus the way into Matchup Prep. */
export function ResultsAnalysis({ teams, picks, viewerTeamId, maxPicks, budgetPerTeam, leagueId, draftKey }: ResultsAnalysisProps) {
  const [chosen, setChosen] = useState<string | null>(null)
  // Phones: closed by default under the team cards. md and up: always open (CSS only).
  const [open, setOpen] = useState(false)
  const { data: pokemonById } = usePokemonIndexById()

  const team = teams.find(t => t.id === (chosen ?? viewerTeamId)) ?? teams[0]
  const roster = useMemo<Pokemon[]>(() => {
    if (!team || !pokemonById) return []
    return picks
      .filter(p => p.team_id === team.id)
      .sort((a, b) => a.pick_order - b.pick_order)
      .flatMap(p => {
        const mon = pokemonById.get(p.pokemon_id)
        return mon ? [{ ...mon, cost: p.cost }] : []
      })
  }, [team, picks, pokemonById])
  const teamOptions = useMemo(() => teams.map(t => ({ id: t.id, name: t.name })), [teams])

  if (!team) return null

  return (
    <HQCard aria-label="Team analysis" className="mb-6 space-y-4">
      <SectionHeader
        as="h2"
        icon={BarChart3}
        title="Team analysis"
        hint="Defence, roles and stats for any team in this draft."
        action={(
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 md:hidden"
              aria-expanded={open}
              aria-controls="results-analysis-body"
              onClick={() => setOpen(o => !o)}
            >
              {open ? 'Hide' : 'Show'}
              <ChevronDown className={cn('ml-1 h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
            </Button>
            <Button asChild size="sm" className="h-11 md:h-8">
              <Link href={prepHref(leagueId, draftKey, viewerTeamId)}>
                <Swords className="mr-2 h-4 w-4" />
                Prep a matchup
              </Link>
            </Button>
          </>
        )}
      />
      <div id="results-analysis-body" className={cn('border-t pt-4', !open && 'hidden md:block')}>
        <TeamHQPanel
          bare
          readOnly
          teamName={team.name}
          roster={roster}
          budget={budgetPerTeam != null ? { total: budgetPerTeam, left: team.budgetRemaining ?? null } : null}
          maxPicks={maxPicks}
          teams={teamOptions}
          selectedTeamId={team.id}
          onSelectTeam={setChosen}
        />
      </div>
    </HQCard>
  )
}
