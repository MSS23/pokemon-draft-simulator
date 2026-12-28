import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readLeagueRules } from '@/lib/league-rules/schema'
import type { Pokemon } from '@/types'

/** The draft room pool under separate Mega / forme pricing (useFormePricedPool). */

const dir = join(process.cwd(), 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dir, 'format-manifest.json'), 'utf8')) as { pokemonFormsHash: string }
const rows = JSON.parse(readFileSync(join(dir, `pokemon_forms_${manifest.pokemonFormsHash}.json`), 'utf8'))
const loadForms = vi.fn(async () => rows)
vi.mock('@/lib/pokemon-api', async importOriginal => ({ ...(await importOriginal<object>()), loadPokemonForms: () => loadForms() }))

import { useFormePricedPool } from '@/hooks/useFormePricedPool'

const mon = (id: string, name: string, cost: number) => ({ id, name, cost, isLegal: true }) as Pokemon
const pool = [mon('6', 'Charizard', 18), mon('445', 'Garchomp', 20)]
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
const MEGA_X = rows.find((r: { name: string }) => r.name === 'charizard-mega-x').pokeapiId.toString()
const MEGA_Y = rows.find((r: { name: string }) => r.name === 'charizard-mega-y').pokeapiId.toString()

describe('useFormePricedPool', () => {
  it('shared pricing (the default) returns the same pool and loads no catalogue', () => {
    loadForms.mockClear()
    const { result } = renderHook(() => useFormePricedPool(pool, readLeagueRules({}).formePricing, 'vgc-reg-md', ['6']), { wrapper })
    expect(result.current.pokemon).toBe(pool)
    expect(result.current.formeLocks).toEqual({})
    expect(loadForms).not.toHaveBeenCalled()
  })

  it('separate pricing adds the stored formes at their price and locks siblings of a drafted Mega', async () => {
    const groups = { 6: 'charizard', [MEGA_X]: 'charizard', [MEGA_Y]: 'charizard' }
    const pricing = readLeagueRules({ formePricing: { mode: 'separate', exclusive: true, prices: { 'charizard-mega-x': 30 }, groups } }).formePricing
    const drafted = [MEGA_X]
    const { result } = renderHook(() => useFormePricedPool(pool, pricing, 'vgc-reg-md', drafted), { wrapper })
    await waitFor(() => expect(result.current.pokemon?.length).toBe(4))
    const added = result.current.pokemon!.slice(2)
    expect(added.map(p => [p.id, p.name])).toEqual(expect.arrayContaining([[MEGA_X, 'Charizard-Mega-X'], [MEGA_Y, 'Charizard-Mega-Y']]))
    expect(added.find(p => p.id === MEGA_X)?.cost).toBe(30)
    expect(result.current.formeLocks).toEqual({ 6: MEGA_X, [MEGA_Y]: MEGA_X })
  })

  it('without exclusivity nothing is locked', async () => {
    const groups = { 6: 'charizard', [MEGA_X]: 'charizard', [MEGA_Y]: 'charizard' }
    const pricing = readLeagueRules({ formePricing: { mode: 'separate', exclusive: false, prices: {}, groups } }).formePricing
    const drafted = ['6']
    const { result } = renderHook(() => useFormePricedPool(pool, pricing, 'vgc-reg-md', drafted), { wrapper })
    await waitFor(() => expect(result.current.pokemon?.length).toBe(4))
    expect(result.current.formeLocks).toEqual({})
  })
})
