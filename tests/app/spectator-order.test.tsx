import type { ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SpectateRoomPage from '@/app/spectate/[id]/page'

const mocks = vi.hoisted(() => ({ room: vi.fn() }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ id: 'ABC123' }) }))
vi.mock('@/hooks/useDraftRealtime', () => ({ useDraftStateWithRealtime: mocks.room }))
vi.mock('@/lib/draft-picks-service', () => ({ fetchMakeupQueue: async () => ['blue'] }))
vi.mock('@/lib/notification-service', () => ({ notificationService: { getPermissionStatus: () => ({ granted: false }) } }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/components/spectator/SpectatorDraftGrid', () => ({ default: () => null }))
vi.mock('@/components/team/TeamRoster', () => ({ default: () => null }))
vi.mock('@/components/team/DraftProgress', () => ({ default: () => <div>Snake progress</div> }))

function room(status: string, format: string, currentTurn: number, bidding = false, picks: object[] = [], turnStartedAt?: string) {
  mocks.room.mockReturnValue({
    connectionStatus: { status: 'connected' },
    draftState: {
      draft: { id: 'a', status, format, current_turn: currentTurn, turn_started_at: turnStartedAt, settings: { timeLimit: turnStartedAt ? 600 : 0, pokemonPerTeam: 6, timeoutAction: 'wishlist_then_skip' } },
      participants: [], picks,
      auctions: bidding ? [{ status: 'active', current_bidder: 'blue', pokemon_name: 'rotom-wash' }] : [],
      teams: [{ id: 'red', name: 'Red', draft_order: 1 }, { id: 'blue', name: 'Blue', draft_order: 2 }],
    },
  })
  render(<SpectateRoomPage />)
}

describe('spectator view', () => {
  it('separates connection health from the phase of the room', () => {
    room('setup', 'snake', 1)
    expect(screen.getByText('Setting Up')).toBeVisible()
    expect(screen.queryByText('Live')).toBeNull()
  })

  it('shows one connection pill while the draft runs', () => {
    room('active', 'snake', 1)
    expect(screen.getAllByText(/^(Live|Reconnecting…|Offline)$/)).toHaveLength(1)
  })

  it('reverses at the start of round two', () => {
    room('active', 'snake', 3)
    expect(screen.getByText(/Blue is picking/)).toBeVisible()
    expect(screen.getByText('Snake progress')).toBeVisible()
  })

  it('lists the picks made before the spectator arrived, newest first', () => {
    const pick = (order: number, team: string, name: string) => ({ id: `p${order}`, team_id: team, pokemon_id: String(order), pokemon_name: name, pick_order: order, created_at: new Date().toISOString() })
    room('active', 'snake', 3, false, [pick(1, 'red', 'rotom-wash'), pick(2, 'blue', 'garchomp')])
    expect(screen.queryByText('No recent activity')).toBeNull()
    expect(screen.getAllByText(/^picked /).map(e => e.textContent)).toEqual(['picked Garchomp', 'picked Rotom-Wash'])
  })

  it('leaves the turn clock to the progress banner, and shows it in a make-up turn that has none', async () => {
    const now = new Date().toISOString()
    room('active', 'snake', 3, false, [], now)
    expect(screen.queryByText(/remaining/)).toBeNull()
    cleanup()
    room('active', 'snake', 13, false, [], now)
    expect(await screen.findByText(/\d+s remaining/)).toBeVisible()
  })

  it('uses the owed pick queue beyond the regular rounds', async () => {
    room('active', 'snake', 13)
    expect(await screen.findByText(/Blue is picking/)).toBeVisible()
    expect(screen.queryByText('Snake progress')).toBeNull()
  })

  it('shows the bidder instead of the nominator while a lot is open', () => {
    room('active', 'auction', 3, true)
    expect(screen.getByText(/Blue is bidding on Rotom/i)).toBeVisible()
    expect(screen.queryByText(/Red is nominating/)).toBeNull()
  })

  it('keeps auction nominations in order', () => {
    room('active', 'auction', 3)
    expect(screen.getByText(/Red is nominating/)).toBeVisible()
    expect(screen.queryByText('Snake progress')).toBeNull()
  })
})
