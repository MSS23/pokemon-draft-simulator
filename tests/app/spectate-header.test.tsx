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
