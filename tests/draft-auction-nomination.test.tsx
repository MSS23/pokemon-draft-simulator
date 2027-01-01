import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Pokemon } from '@/types'

const h = vi.hoisted(() => ({
  result: { data: null as unknown, error: null as unknown },
  calls: [] as string[],
  rpc: vi.fn(),
  logError: vi.fn(),
  state: { draft: { id: 'uuid-1' } } as Record<string, unknown>,
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: h.logError, debug: vi.fn() }),
}))
vi.mock('@/lib/draft-service', () => ({
  DraftService: { getDraftState: async () => h.state },
}))
vi.mock('@/lib/draft-picks-service', () => ({ getUserTeam: async () => 't1' }))
vi.mock('@/lib/supabase', () => {
  const b: Record<string, unknown> = {}
  b.select = () => b
  b.eq = () => b
  b.single = async () => { h.calls.push('single'); return { data: null, error: { code: 'PGRST116' } } }
  b.maybeSingle = async () => { h.calls.push('maybeSingle'); return h.result }
  return { supabase: { from: () => b, rpc: h.rpc } }
})

import { getCurrentAuction, nominatePokemon } from '@/lib/draft-auction-methods'
import { resolvePokemonPickAction } from '@/utils/draft'
import PokemonDetailsModal from '@/components/pokemon/PokemonDetailsModal'

describe('getCurrentAuction (L1)', () => {
  beforeEach(() => {
    h.calls = []
    h.logError.mockReset()
    h.result = { data: null, error: null }
  })

  it('returns null with no error log when no auction is active', async () => {
    await expect(getCurrentAuction('abc123')).resolves.toBeNull()
    expect(h.calls).toEqual(['maybeSingle'])
    expect(h.logError).not.toHaveBeenCalled()
  })

  it('returns the active auction row', async () => {
    h.result = { data: { id: 'a1', status: 'active' }, error: null }
    await expect(getCurrentAuction('abc123')).resolves.toEqual({ id: 'a1', status: 'active' })
  })
})

describe('resolvePokemonPickAction (L1)', () => {
  const base = { status: 'drafting', isAuctionDraft: true, isSpectator: false, hasTeam: true, isUserTurn: false, canNominate: true }

  it('auction nominator selects the card for nomination', () => {
    expect(resolvePokemonPickAction(base)).toBe('nominate')
  })
  it('auction non-nominator only views details', () => {
    expect(resolvePokemonPickAction({ ...base, canNominate: false })).toBe('details')
  })
  it('spectators and non-drafting rooms only view details', () => {
    expect(resolvePokemonPickAction({ ...base, isSpectator: true })).toBe('details')
    expect(resolvePokemonPickAction({ ...base, status: 'paused' })).toBe('details')
  })
  it('snake drafts keep the draft-on-your-turn path', () => {
    expect(resolvePokemonPickAction({ ...base, isAuctionDraft: false, isUserTurn: true })).toBe('draft')
    expect(resolvePokemonPickAction({ ...base, isAuctionDraft: false, isUserTurn: false })).toBe('details')
  })
})

const pokemon: Pokemon = {
  id: '1000', name: 'Gholdengo',
  types: [{ name: 'steel', color: '#999' }],
  stats: { hp: 87, attack: 60, defense: 95, specialAttack: 133, specialDefense: 91, speed: 84, total: 550 },
  abilities: ['Good As Gold'], sprite: '', cost: 20, isLegal: true,
}

describe('PokemonDetailsModal nominate action (L1)', () => {
  it('nominator gets a Nominate button that calls the select handler', () => {
    const onSelect = vi.fn()
    render(<PokemonDetailsModal pokemon={pokemon} isOpen onClose={vi.fn()} onSelect={onSelect} selectLabel="Nominate" />)
    fireEvent.click(screen.getByRole('button', { name: 'Nominate Gholdengo' }))
    expect(onSelect).toHaveBeenCalledWith(pokemon)
  })

  it('non-nominator (no onSelect) gets no Nominate button', () => {
    render(<PokemonDetailsModal pokemon={pokemon} isOpen onClose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /Nominate/ })).toBeNull()
  })
})

describe('nominatePokemon', () => {
  const me = { user_id: 'u1', team_id: 't1' }
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('PokeAPI is down') }))
    h.state = { draft: { id: 'uuid-1', status: 'active', format: 'auction', current_turn: 1, settings: {} }, teams: [{ id: 't1', name: 'A', draft_order: 1, owner_id: 'u1' }], participants: [me], picks: [], auctions: [] }
    h.result = { data: null, error: null }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('needs no other site, and shows the server refusal', async () => {
    h.rpc.mockResolvedValueOnce({ data: { success: true }, error: null })
    await nominatePokemon('abc123', 'u1', '25', 'pikachu', 3, 30)
    expect(h.rpc).toHaveBeenCalledWith('nominate_auction', { p_draft_id: 'uuid-1', p_pokemon_id: '25', p_pokemon_name: 'pikachu', p_starting_bid: 3, p_duration_seconds: 30 })
    expect(fetch).not.toHaveBeenCalled()
    h.rpc.mockResolvedValueOnce({ data: { success: false, error: 'Pokemon is not in this draft pool' }, error: null })
    await expect(nominatePokemon('abc123', 'u1', '150', 'mewtwo', 3, 30)).rejects.toThrow('Pokemon is not in this draft pool')
  })
})
