import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { Pokemon } from '@/types'

const h = vi.hoisted(() => ({
  result: { data: null as unknown, error: null as unknown },
  calls: [] as string[],
  logError: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: h.logError, debug: vi.fn() }),
}))
vi.mock('@/lib/draft-service', () => ({
  DraftService: { getDraftState: async () => ({ draft: { id: 'uuid-1' } }) },
}))
vi.mock('@/lib/supabase', () => {
  const b: Record<string, unknown> = {}
  b.select = () => b
  b.eq = () => b
  b.single = async () => { h.calls.push('single'); return { data: null, error: { code: 'PGRST116' } } }
  b.maybeSingle = async () => { h.calls.push('maybeSingle'); return h.result }
  return { supabase: { from: () => b } }
})

import { getCurrentAuction } from '@/lib/draft-auction-methods'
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
