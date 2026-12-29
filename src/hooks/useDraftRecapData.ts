import { useMemo } from 'react'
import type { RecapTeam } from '@/components/draft/DraftRecap'
import { usePokemonIndexById, usePokemonListByFormat } from '@/hooks/usePokemon'
import { usePrepData } from '@/hooks/usePrepData'
import type { PoolEntry } from '@/lib/draft-grades'
import { getPrepRules } from '@/lib/prep/format-rules'

export interface RecapInput { id: string; name: string; coach?: string; picks: { pokemonId: string; name: string; cost: number }[] }

/** Stats, list prices and movepools the Draft recap grades with. Give `teams` a stable reference; empty = load nothing yet. */
export function useDraftRecapData(teams: RecapInput[], formatId?: string, customFormatId?: string) {
  const enabled = teams.length > 0
  const dex = usePokemonIndexById()
  const list = usePokemonListByFormat(formatId, customFormatId, enabled)
  const prep = usePrepData(enabled, getPrepRules(formatId).dataSource)

  const recapTeams = useMemo(() => teams.map((t): RecapTeam => ({
    id: t.id, name: t.name, coach: t.coach,
    picks: t.picks.map(p => {
      const mon = dex.data?.get(p.pokemonId)
      return {
        id: p.pokemonId, name: p.name, cost: p.cost,
        types: mon?.types.map(x => x.name) ?? [], abilities: mon?.abilities ?? [], speed: mon?.stats.speed, bst: mon?.stats.total ?? 0,
      }
    }),
  })), [teams, dex.data])
  const pool = useMemo(() => (list.data ?? []).map((p): PoolEntry => ({ id: p.id, bst: p.stats.total, cost: p.cost })), [list.data])

  return {
    teams: recapTeams,
    pool,
    /** The whole format pool with its prices. */
    mons: list.data,
    prepData: prep.data,
    loading: dex.isLoading || list.isLoading || prep.isLoading,
    /** Without the catalogue nothing can be graded; without prices or movepools the grade leaves that part out. */
    retry: dex.isError ? () => void dex.refetch() : null,
    retryMovepools: prep.error ? prep.refetch : null,
  }
}
