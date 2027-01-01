/**
 * League Matchup Prep: a failed load with no saved snapshot shows an error
 * with Retry (not a blank page), and Retry loads again.
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

// Stable like Next's router: the page's load effect depends on it.
const router = vi.hoisted(() => ({ replace: () => {}, push: () => {} }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({}) }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'league-1' }),
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(''),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-a' } }) }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: vi.fn() } }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/components/prep/PrepWorkspace', () => ({ PrepWorkspace: () => <p>workspace</p> }))
const getLeague = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-service', () => ({
  LeagueService: { getLeague: (id: string) => getLeague(id), getFullSchedule: async () => [] },
}))

import PrepPage from '@/app/league/[id]/prep/page'

describe('/league/[id]/prep load error', () => {
  it('shows Retry when the league fails to load and nothing is saved', async () => {
    localStorage.clear()
    getLeague.mockRejectedValueOnce(new Error('network down'))
    getLeague.mockResolvedValueOnce({ id: 'league-1', name: 'L', teams: [], currentWeek: 1, totalWeeks: 1 })
    render(<PrepPage />)
    await screen.findByText('Failed to load league')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('workspace')
    await waitFor(() => expect(getLeague).toHaveBeenCalledTimes(2))
  })
})
