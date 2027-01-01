'use client'

import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName, getTypeColor } from '@/utils/pokemon'
import { TeamHQPanel } from '@/components/draft/hq/TeamHQPanel'
import { DraftRecap, type RecapTeam } from '@/components/draft/DraftRecap'
import { HQCard, LoadingLine } from '@/components/team-hq/ui'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { usePrepData } from '@/hooks/usePrepData'
import { getPrepRules } from '@/lib/prep/format-rules'
import type { Pokemon } from '@/types'
import { getFormatById } from '@/lib/formats'
import type { MockDraftState, MockPokemon } from '@/lib/mock-draft/engine'

interface MockRecapProps {
  state: MockDraftState
  onTryAgain: () => void
  onRunForReal?: () => void
}

export function MockRecap({ state, onTryAgain, onRunForReal }: MockRecapProps) {
  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool])
  const user = state.teams[state.config.userSeat]
  const userRoster = useMemo(
    () => user.picks.map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p),
    [user.picks, byId],
  )
  const spent = userRoster.reduce((s, p) => s + Math.max(0, p.cost), 0)
  // Mock pool entries carry no stats or abilities: take them from the dex index (BST-only until it loads).
  const { data: dexById, isLoading: dexLoading } = usePokemonIndexById()
  const hqRoster = useMemo(() => userRoster.map((p): Pokemon => {
    const full = dexById?.get(p.id)
    if (full) return { ...full, cost: p.cost }
    return {
      id: p.id, name: p.name, cost: p.cost, sprite: '', isLegal: true, abilities: [],
      types: p.types.map((t) => ({ name: t, color: getTypeColor(t) })),
      stats: { hp: 0, attack: 0, defense: 0, specialAttack: 0, specialDefense: 0, speed: 0, total: p.bst },
    }
  }), [dexById, userRoster])

  // Abilities and Speed are missing from mocks saved before they were stored: the dex index fills them in.
  const recapTeams = useMemo(() => state.teams.map((t): RecapTeam => ({
    id: String(t.seat),
    name: t.name,
    picks: t.picks.flatMap((id) => {
      const p = byId.get(id)
      if (!p) return []
      const full = dexById?.get(id)
      return [{ id, name: p.name, types: p.types, abilities: p.abilities ?? full?.abilities, speed: p.speed ?? full?.stats.speed, bst: p.bst, cost: p.cost }]
    }),
  })), [state.teams, byId, dexById])
  const prep = usePrepData(true, getPrepRules(state.config.formatId).dataSource)

  return (
    <div className="space-y-4">
      <Card className="border-primary">
        <CardHeader className="pb-2">
          <CardTitle id="mock-results" role="heading" aria-level={2} tabIndex={-1} className="outline-none">Your team</CardTitle>
          <p className="text-sm text-muted-foreground">
            {state.tiers ? `${userRoster.length} Pokémon` : `${spent} of ${state.config.budget} points spent`}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="grid grid-cols-2 lg:grid-cols-3 gap-2">
            {userRoster.map((p) => (
              <li key={p.id} className="flex min-w-0 flex-col items-center gap-1 rounded-lg border p-2 text-center text-sm sm:flex-row sm:gap-2 sm:text-left">
                <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="w-10 h-10 object-contain" />
                <span className="max-w-full break-words">{formatPokemonName(p.name)}</span>
              </li>
            ))}
          </ul>
          <Button onClick={onTryAgain} variant="secondary" className="min-h-11 w-full sm:w-auto sm:px-8">Try again</Button>
        </CardContent>
      </Card>

      <DraftRecap
        draftName={`${getFormatById(state.config.formatId)?.shortName ?? 'Practice'} mock draft`}
        teams={recapTeams}
        pool={state.pool}
        formatId={state.config.formatId}
        draftType={state.tiers ? 'tiered' : 'points'}
        budget={state.config.budget}
        viewerTeamId={String(user.seat)}
        prepData={prep.data}
        loading={prep.isLoading || dexLoading}
        retryMovepools={prep.error ? prep.refetch : null}
        steps={{ kind: 'mock', create: `/create-draft?format=${encodeURIComponent(state.config.formatId)}`, onCreate: onRunForReal }}
        freeAgentsHref={null}
      />

      {dexLoading ? <HQCard><LoadingLine text="Loading stats and abilities…" /></HQCard> : <TeamHQPanel
        teamName={user.name}
        roster={hqRoster}
        budget={state.tiers ? null : { total: state.config.budget, left: user.budgetRemaining }}
        maxPicks={state.config.rosterSize}
        readOnly
      />}
    </div>
  )
}
