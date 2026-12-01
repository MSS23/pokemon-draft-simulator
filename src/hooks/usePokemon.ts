import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  fetchPokemon,
  fetchPokemonList,
  searchPokemon,
  fetchPokemonByType,
  fetchPokemonForFormat,
  fetchPokemonForCustomFormat,
  pokemonFromIndex,
  loadPokemonFormsById,
  pokemonQueries,
  type PokemonIndexEntry,
} from '@/lib/pokemon-api'
import { Pokemon } from '@/types'
import { createLogger } from '@/lib/logger'

const log = createLogger('UsePokemon')

export const usePokemon = (id: string) => {
  return useQuery({
    queryKey: pokemonQueries.detail(id),
    queryFn: () => fetchPokemon(id),
    enabled: !!id,
    // PERF-02: Static Pokemon data — 30 min stale time (species don't change between sessions)
    staleTime: 30 * 60 * 1000, // 30 minutes
    gcTime: 60 * 60 * 1000, // 60 minutes
  })
}

export const usePokemonList = (enabled: boolean = true) => {
  return useQuery({
    queryKey: pokemonQueries.list({}),
    queryFn: () => fetchPokemonList(),
    enabled,
    // PERF-02: Static Pokemon data — 30 min stale time (species don't change between sessions)
    staleTime: 30 * 60 * 1000, // 30 minutes
    gcTime: 60 * 60 * 1000, // 60 minutes
    retry: 1,
    retryDelay: 2000, // 2 second delay before retry
  })
}

export const usePokemonListByFormat = (formatId?: string, customFormatId?: string, enabled: boolean = true) => {
  return useQuery({
    queryKey: customFormatId
      ? ['pokemon', 'custom-format', customFormatId]
      : formatId
      ? pokemonQueries.listByFormat(formatId)
      : pokemonQueries.list({}),
    queryFn: () => {
      // If custom format ID is provided, fetch from database
      if (customFormatId) {
        return fetchPokemonForCustomFormat(customFormatId)
      }
      // Otherwise use regular format-based fetching
      if (formatId) {
        return fetchPokemonForFormat(formatId)
      }
      return fetchPokemonList(150)
    },
    enabled: enabled && (!!formatId || !!customFormatId),
    // PERF-02: Static Pokemon data — 30 min stale time (species don't change between sessions)
    staleTime: 30 * 60 * 1000, // 30 minutes
    gcTime: 60 * 60 * 1000, // 60 minutes
    retry: 1,
    retryDelay: 2000, // 2 second delay before retry
  })
}

export const usePokemonByType = (typeName: string) => {
  return useQuery({
    queryKey: pokemonQueries.list({ type: typeName }),
    queryFn: () => fetchPokemonByType(typeName),
    enabled: !!typeName,
    // PERF-02: Static Pokemon data — 30 min stale time (species don't change between sessions)
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
  })
}

export const usePokemonSearch = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (query: string) => searchPokemon(query),
    onSuccess: (data, _query) => {
      // Cache individual Pokemon
      data.forEach(pokemon => {
        queryClient.setQueryData(
          pokemonQueries.detail(pokemon.id),
          pokemon
        )
      })
    },
  })
}

// Custom hook for filtered Pokemon lists
export const useFilteredPokemon = (filters: {
  type?: string
  minStatTotal?: number
  maxCost?: number
  searchQuery?: string
}) => {
  const { data: allPokemon, isLoading, error } = usePokemonList()

  const filteredPokemon = allPokemon?.filter(pokemon => {
    if (filters.type && !pokemon.types.some(t => t.name === filters.type)) {
      return false
    }

    if (filters.minStatTotal && pokemon.stats.total < filters.minStatTotal) {
      return false
    }

    if (filters.maxCost && pokemon.cost > filters.maxCost) {
      return false
    }

    if (filters.searchQuery) {
      const query = filters.searchQuery.toLowerCase()
      if (!pokemon.name.toLowerCase().includes(query)) {
        return false
      }
    }

    return true
  })

  return {
    data: filteredPokemon || [],
    isLoading,
    error,
  }
}

// Hook for getting Pokemon by IDs (useful for draft picks)
export const usePokemonByIds = (ids: string[]) => {
  return useQuery({
    queryKey: pokemonQueries.list({ ids }),
    queryFn: async () => {
      try {
        const promises = ids.map(id => fetchPokemon(id).catch(() => null))
        const results = await Promise.all(promises)
        return results.filter(pokemon => pokemon !== null)
      } catch (error) {
        log.warn('Error fetching Pokemon by IDs:', error)
        return []
      }
    },
    enabled: ids.length > 0,
    // PERF-02: Static Pokemon data — 30 min stale time (species don't change between sessions)
    staleTime: 30 * 60 * 1000,
  })
}

// Hook for caching Pokemon data in local storage for offline use
export const usePokemonCache = () => {
  const queryClient = useQueryClient()

  const cachePokemonList = (pokemon: Pokemon[]) => {
    pokemon.forEach(p => {
      queryClient.setQueryData(pokemonQueries.detail(p.id), p)
    })

    // Cache the full list
    queryClient.setQueryData(pokemonQueries.list({}), pokemon)
  }

  const getCachedPokemon = (id: string): Pokemon | undefined => {
    return queryClient.getQueryData(pokemonQueries.detail(id))
  }

  const getCachedPokemonList = (): Pokemon[] | undefined => {
    return queryClient.getQueryData(pokemonQueries.list({}))
  }

  return {
    cachePokemonList,
    getCachedPokemon,
    getCachedPokemonList,
  }
}
// Rosters must resolve every drafted id (any dex number, any format), so this
// reads the static National Dex index once with no legality filter instead of
// the 400-request fetchPokemonList loop. Megas and alternate forms (PokeAPI ids
// > 10000, public/data/pokemon_forms_<hash>.json) are merged in so drafted
// forms resolve too.
async function fetchPokemonIndexById(): Promise<Map<string, Pokemon>> {
  const manifestRes = await fetch('/data/format-manifest.json')
  if (!manifestRes.ok) throw new Error('Pokemon catalogue manifest unavailable')
  const { pokemonIndexHash } = await manifestRes.json() as { pokemonIndexHash: string }
  const indexRes = await fetch(`/data/pokemon_index_${pokemonIndexHash}.json`)
  if (!indexRes.ok) throw new Error('Pokemon catalogue unavailable')
  const index = await indexRes.json() as Record<string, PokemonIndexEntry>

  const byId = new Map<string, Pokemon>()
  for (const entry of Object.values(index)) {
    const pokemon = pokemonFromIndex(entry, 0)
    byId.set(pokemon.id, pokemon)
  }
  try {
    for (const [id, form] of await loadPokemonFormsById()) {
      if (!byId.has(id)) byId.set(id, form)
    }
  } catch (error) {
    // Species still resolve; only drafted forms would show as unknown.
    log.warn('Pokemon forms unavailable', error)
  }
  return byId
}

export function usePokemonIndexById() {
  return useQuery({
    queryKey: ['pokemon', 'index-by-id'],
    queryFn: fetchPokemonIndexById,
    staleTime: Infinity,
    gcTime: Infinity,
  })
}
