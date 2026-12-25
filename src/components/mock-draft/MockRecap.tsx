'use client'

import Link from 'next/link'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName, generateShowdownPaste, getTypeColor } from '@/utils/pokemon'
import { TeamHQPanel } from '@/components/draft/hq/TeamHQPanel'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import type { Pokemon } from '@/types'
import { notify } from '@/lib/notifications'
import type { MockDraftState, MockPokemon } from '@/lib/mock-draft/engine'
import { cn } from '@/lib/utils'

interface MockRecapProps {
  state: MockDraftState
  onTryAgain: () => void
  onRunForReal?: () => void
}

export function MockRecap({ state, onTryAgain, onRunForReal }: MockRecapProps) {
  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool])
  const rosterOf = (picks: string[]) => picks.map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p)
  const user = state.teams[state.config.userSeat]
  const userRoster = useMemo(
    () => user.picks.map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p),
    [user.picks, byId],
  )
  const spent = userRoster.reduce((s, p) => s + Math.max(0, p.cost), 0)
  // Mock pool entries carry no stats or abilities: take them from the dex index (BST-only until it loads).
  const { data: dexById } = usePokemonIndexById()
  const hqRoster = useMemo(() => userRoster.map((p): Pokemon => {
    const full = dexById?.get(p.id)
    if (full) return { ...full, cost: p.cost }
    return {
      id: p.id, name: p.name, cost: p.cost, sprite: '', isLegal: true, abilities: [],
      types: p.types.map((t) => ({ name: t, color: getTypeColor(t) })),
      stats: { hp: 0, attack: 0, defense: 0, specialAttack: 0, specialDefense: 0, speed: 0, total: p.bst },
    }
  }), [dexById, userRoster])

  const copyPaste = async () => {
    const paste = generateShowdownPaste({ teamName: 'Mock draft', pokemonNames: userRoster.map((p) => p.name) })
    try {
      await navigator.clipboard.writeText(paste)
      notify.success('Showdown paste copied')
    } catch {
      notify.error('Could not copy', 'Your browser blocked clipboard access.')
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-primary">
        <CardHeader className="pb-2">
          <CardTitle>Your team</CardTitle>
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
          <div className="flex flex-col lg:flex-row gap-2">
            <Button onClick={copyPaste} variant="outline" className="min-h-11 lg:flex-1">Copy Showdown paste</Button>
            <Button asChild className="min-h-11 lg:flex-1">
              <Link href={`/create-draft?format=${encodeURIComponent(state.config.formatId)}`} onClick={onRunForReal}>
                Run this draft with friends
              </Link>
            </Button>
            <Button onClick={onTryAgain} variant="secondary" className="min-h-11 lg:flex-1">Try again</Button>
          </div>
        </CardContent>
      </Card>

      <TeamHQPanel
        teamName={user.name}
        roster={hqRoster}
        budget={state.tiers ? null : { total: state.config.budget, left: user.budgetRemaining }}
        maxPicks={state.config.rosterSize}
        readOnly
      />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">All teams</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {state.teams.map((t) => (
              <li key={t.seat} className={cn('text-sm', t.isUser && 'font-semibold')}>
                <p>{t.name} <span className="text-muted-foreground font-normal">· pick {t.seat + 1}</span></p>
                <p className="text-muted-foreground font-normal">{rosterOf(t.picks).map((p) => formatPokemonName(p.name)).join(', ')}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
