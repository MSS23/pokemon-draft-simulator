import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import SpectateRoomPage from '@/app/spectate/[id]/page'

const mocks = vi.hoisted(() => ({ room: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ id: 'ABC123' }) }))
vi.mock('@/hooks/useDraftRealtime', () => ({ useDraftStateWithRealtime: mocks.room }))
vi.mock('@/lib/notification-service', () => ({ notificationService: { getPermissionStatus: () => ({ granted: false }) } }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/components/spectator/SpectatorDraftGrid', () => ({ default: () => null }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))

const HOUR = 60 * 60 * 1000
function spectate(status: string, hoursAgo: number) {
  mocks.room.mockReturnValue({
    connectionStatus: { status: 'connected' },
    draftState: {
      draft: { id: 'd', status, format: 'snake', current_turn: 1, updated_at: new Date(Date.now() - hoursAgo * HOUR).toISOString(), settings: { pokemonPerTeam: 6, timeLimit: 0 } },
      auctions: [], picks: [],
      // Two coaches, a team nobody took, and three spectators.
      teams: ['red', 'blue', 'empty'].map((id, i) => ({ id, name: id, draft_order: i + 1 })),
      participants: ['red', 'blue', null, null, null].map((team_id, i) => ({ id: `p${i}`, user_id: `u${i}`, display_name: `User ${i}`, team_id })),
    },
  })
  render(<QueryClientProvider client={new QueryClient()}><SpectateRoomPage /></QueryClientProvider>)
}

it('an active draft with no activity for a day is Idle, as in the lobby', () => {
  spectate('active', 25)
  expect(screen.getByText('Idle')).toBeVisible()
  expect(screen.queryByText('Active')).toBeNull()
})

it.each([['active', 'Active'], ['paused', 'Paused'], ['completed', 'Completed']])('a recent %s draft says %s', (status, label) => {
  spectate(status, 1)
  expect(screen.getAllByText(label)[0]).toBeVisible()
  expect(screen.queryByText('Idle')).toBeNull()
})

it('counts teams with a coach, not spectators or empty teams', () => {
  spectate('active', 1)
  expect(screen.getByText('2 participants')).toBeVisible()
})

it.each([
  ['paused_at', { paused_at: '2026-01-01T10:00:00Z' }, {}],
  ['the draft pause time (the lot row comes later)', { paused_at: null, updated_at: '2026-01-01T09:59:00Z' }, { turnPausedAt: '2026-01-01T10:00:00Z' }],
])('a paused auction shows its lot with the time left, from %s', (_, lot, settings) => {
  mocks.room.mockReturnValue({
    connectionStatus: { status: 'connected' },
    draftState: {
      draft: { id: 'd', status: 'paused', format: 'auction', current_turn: 1, updated_at: new Date().toISOString(), settings },
      auctions: [{ id: 'a', status: 'active', pokemon_name: 'garchomp', current_bidder: 'red', auction_end: '2026-01-01T10:00:17Z', ...lot }],
      picks: [], teams: [{ id: 'red', name: 'Red', draft_order: 1 }], participants: [],
    },
  })
  render(<QueryClientProvider client={new QueryClient()}><SpectateRoomPage /></QueryClientProvider>)
  expect(screen.getByText('Paused with 17s left')).toBeVisible()
  expect(screen.getByText(/bidding on/)).toHaveTextContent('Garchomp')
})
