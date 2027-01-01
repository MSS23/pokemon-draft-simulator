import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const nav = vi.hoisted(() => ({ search: '', replace: vi.fn(), push: vi.fn(), moves: { data: null as unknown, isLoading: false, error: null as Error | null } }))
const router = vi.hoisted(() => ({ replace: (...a: unknown[]) => nav.replace(...a), push: (...a: unknown[]) => nav.push(...a) }))
const pool = vi.hoisted(() => ({ failed: false, refetch: vi.fn() }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'L1' }), useRouter: () => router, usePathname: () => '/league/L1/free-agents',
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: async () => ({ userId: 'guest' }) } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeague: async () => ({ id: 'L1', name: 'Rage', draftId: 'D1', teams: [] }), getLeagueSettings: async () => ({}) } }))
vi.mock('@/lib/waiver-service', () => ({ WaiverService: {
  getDraftedPokemonIds: async () => new Set(['4']), getDraftPrices: async () => { throw new Error('offline') }, getWaiverSettings: async () => ({ allowInSeasonWaivers: true }), getWaiverHistory: async () => [],
} }))
const mon = (id: string, name: string, type: string, abilities: string[] = []) => ({ id, name, types: [{ name: type, color: '#000' }], abilities, cost: 10, stats: { total: 500, speed: 80 } })
vi.mock('@/hooks/usePokemon', () => ({ usePokemonListByFormat: () => ({ isLoading: false, refetch: pool.refetch, data: pool.failed ? undefined : [
  mon('1', 'Garchomp', 'dragon'), mon('2', 'Arcanine', 'fire', ['intimidate']), mon('3', 'Kangaskhan', 'normal'), mon('4', 'Incineroar', 'fire', ['intimidate']),
] }) }))
vi.mock('@/hooks/useFormePricedPool', () => ({ useFormePricedPool: (pokemon: unknown) => ({ pokemon, formeLocks: {} }) }))
vi.mock('@/hooks/usePrepData', () => ({ usePrepData: () => nav.moves }))

import FreeAgentsPage from '@/app/league/[id]/free-agents/page'

const names = async () => (await screen.findAllByText(/Garchomp|Arcanine|Kangaskhan|Incineroar/)).map(e => e.textContent)

describe('Free Agents ?need=', () => {
  beforeEach(() => {
    nav.search = ''
    pool.failed = false
    nav.replace.mockReset()
    nav.moves = { data: { moves: {}, learnsets: { kangaskhan: ['fakeout'] } }, isLoading: false, error: null }
  })
  afterEach(cleanup)

  it('lists every free agent without the parameter', async () => {
    render(<FreeAgentsPage />)
    expect(await names()).toEqual(['Garchomp', 'Arcanine', 'Kangaskhan'])
  })

  it('shows only the free agents that fill the needs, and why', async () => {
    nav.search = 'need=resist-ice'
    render(<FreeAgentsPage />)
    expect(await names()).toEqual(['Arcanine'])
    expect(screen.getByRole('button', { name: 'Remove filter: Resists Ice' })).toBeInTheDocument()
    expect(screen.getAllByText('Resists Ice').length).toBe(2)
  })

  it('removes one need from the address and keeps the others', async () => {
    nav.search = 'need=resist-ice,intimidate'
    render(<FreeAgentsPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove filter: Resists Ice' }))
    expect(nav.replace).toHaveBeenCalledWith('/league/L1/free-agents?need=intimidate', { scroll: false })
  })

  it('says so when nobody fills the need', async () => {
    nav.search = 'need=resist-ground'
    render(<FreeAgentsPage />)
    expect(await screen.findByText(/No free agent fills these needs/)).toBeInTheDocument()
  })

  it('reports moves that did not load', async () => {
    nav.search = 'need=fakeout'
    nav.moves = { data: null, isLoading: false, error: new Error('offline') }
    render(<FreeAgentsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Moves did not load')
  })

  it('a pool that did not load is never "all drafted"', async () => {
    pool.failed = true
    render(<FreeAgentsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The Pokemon list could not be loaded')
    expect(screen.queryByText(/All Pokemon have been drafted/)).toBeNull()
  })
})
