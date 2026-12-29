import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { loadPokemonForms, pokemonFromIndex } from '@/lib/pokemon-api'
import { formeLocks, planFormesForFormat } from '@/lib/league-rules/forme-pricing'
import type { FormePricing } from '@/lib/league-rules/schema'
import type { Pokemon } from '@/types'

const NO_LOCKS: Record<string, string> = {}

/**
 * The draft room pool under separate Mega / forme pricing: adds the formes the create route
 * priced into pokemon_tiers (same plan, same catalogue), and with exclusivity returns each
 * undrafted sibling of a drafted species -> the drafted id. Shared pricing (the default)
 * returns the pool it was given, unchanged.
 */
export function useFormePricedPool(
  pool: Pokemon[] | undefined,
  pricing: FormePricing,
  formatId: string | undefined,
  draftedIds: readonly string[],
): { pokemon: Pokemon[] | undefined; formeLocks: Record<string, string> } {
  const separate = pricing.mode === 'separate' && !!formatId && formatId !== 'custom'
  const { data: rows } = useQuery({ queryKey: ['pokemon-forms'], queryFn: () => loadPokemonForms(), enabled: separate, staleTime: Infinity })

  // The groups stored at creation say which formes the server allowed; trust them over a newer catalogue.
  const stored = Object.keys(pricing.groups).length > 0
  const plan = useMemo(
    () => (separate && pool && rows && formatId ? planFormesForFormat(formatId, pool, rows, pricing) : null),
    [separate, pool, rows, formatId, pricing],
  )
  const pokemon = useMemo(() => {
    if (!plan || !pool) return pool
    const extra = plan.added.filter(a => !stored || pricing.groups[a.form.id]).map(a => pokemonFromIndex(a.form.row, a.cost))
    return extra.length ? [...pool, ...extra] : pool
  }, [plan, stored, pool, pricing])

  const locks = useMemo(
    () => (separate && pricing.exclusive ? formeLocks(draftedIds, stored ? pricing.groups : plan?.groups ?? {}) : NO_LOCKS),
    [separate, pricing, stored, plan, draftedIds],
  )
  return { pokemon, formeLocks: locks }
}
