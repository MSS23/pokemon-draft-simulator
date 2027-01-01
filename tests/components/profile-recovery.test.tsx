import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import ProfilePage from '@/app/profile/page'

const mocks = vi.hoisted(() => ({ from: vi.fn(), standings: vi.fn(), user: { id: 'user-1', email: 'player@example.com', user_metadata: {} } }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: mocks.from, rpc: () => mocks.from('get_my_profile') } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('@/components/auth/AuthModal', () => ({ AuthModal: () => null }))
vi.mock('@/components/profile/SeasonHistory', () => ({ SeasonHistory: () => null }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getUserLeagueStandings: mocks.standings } }))
vi.mock('@/lib/player-profile-service', () => ({ PlayerProfileService: { getCareer: async () => null } }))

function response(error: unknown = null, offline = false) {
  const result = async () => { if (offline) throw new Error('offline'); return { data: null, error } }
  const query = { select: () => query, eq: () => query, is: result, maybeSingle: result }
  return query
}

describe('profile load recovery', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.standings.mockResolvedValue([]) })
  it('shows a retry on database errors and recovers without inventing empty records', async () => {
    mocks.from.mockImplementation(() => response({ message: 'database internal detail' }))
    render(<ProfilePage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your profile')
    expect(screen.queryByText('database internal detail')).toBeNull()
    mocks.from.mockImplementation(() => response())
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(await screen.findByRole('heading', { name: 'player' })).toBeInTheDocument()
  })
  it('settles rejected requests rather than leaving an endless spinner', async () => {
    mocks.from.mockImplementation(() => response(null, true))
    render(<ProfilePage />)
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
  it('does not silently show a zero league record when standings fail', async () => {
    mocks.from.mockImplementation(() => response())
    mocks.standings.mockRejectedValue(new Error('offline'))
    render(<ProfilePage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your profile')
  })
})
