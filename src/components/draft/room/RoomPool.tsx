'use client'

import { memo, useCallback, useDeferredValue, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import PokemonGrid from '@/components/pokemon/PokemonGrid'
import { usePrepData } from '@/hooks/usePrepData'
import { getPrepRules } from '@/lib/prep/format-rules'
import { learnsetKey } from '@/lib/team-analysis'
import type { Pokemon } from '@/types'
import { DEFAULT_POOL_FILTERS, filterPool, type PoolFilters } from './room-logic'

type RoomPoolProps = Omit<ComponentProps<typeof PokemonGrid>, 'poolControls'> & {
  formatId?: string
  availableTotal: number
  summary: ReactNode
  canFilterAffordable: boolean
  /** Highest price that still leaves a full roster possible, whether or not it is the viewer's turn. */
  affordableCost?: number
}

/**
 * The draft room's pool with its own search and filters, so a key typed here never renders the room, and
 * (memo) the room never renders the pool: give it stable props. The field follows the keyboard at once,
 * the cards a moment later.
 */
export const RoomPool = memo(function RoomPool({
  pokemon, formatId, availableTotal, summary, canFilterAffordable, affordableCost, unsafeIds, draftedPokemonIds, ...grid
}: RoomPoolProps) {
  const [filters, setFilters] = useState<PoolFilters>(DEFAULT_POOL_FILTERS)
  const shownFilters = useDeferredValue(filters)

  // Movepools (about 410 KB) load on first focus of the "Learns move" box.
  const [learnsWanted, setLearnsWanted] = useState(false)
  const wantLearns = useCallback(() => setLearnsWanted(true), [])
  const { data: prepData } = usePrepData(learnsWanted, getPrepRules(formatId).dataSource)
  const moveOptions = useMemo(
    () => (prepData ? Object.entries(prepData.moves).map(([id, m]) => ({ id, name: m.name })).sort((a, b) => a.name.localeCompare(b.name)) : undefined),
    [prepData]
  )
  const learnsetFor = useMemo(
    () => (prepData ? (p: Pokemon) => prepData.learnsets[learnsetKey(p.name)]?.moves : undefined),
    [prepData]
  )

  const draftedIds = useMemo(() => new Set(draftedPokemonIds), [draftedPokemonIds])
  const shown = useMemo(
    () => filterPool(pokemon, shownFilters, { maxAffordableCost: affordableCost, unsafeIds, draftedIds, learnsetFor }),
    [pokemon, shownFilters, affordableCost, unsafeIds, draftedIds, learnsetFor]
  )

  return (
    <PokemonGrid
      {...grid}
      pokemon={shown}
      unsafeIds={unsafeIds}
      draftedPokemonIds={draftedPokemonIds}
      poolControls={{ value: filters, onChange: setFilters, availableTotal, summary, canFilterAffordable, moveOptions, onLearnsFocus: wantLearns }}
    />
  )
})
