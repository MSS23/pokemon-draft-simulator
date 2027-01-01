/** Results page without matches: only the league's commissioner is offered the import. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const db = vi.hoisted(() => ({ matches: [] as object[] }))
const league = vi.hoisted(() => ({ getLeague: vi.fn(), isLeagueCommissioner: vi.fn(), getLeagueScoutingData: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L' }), useRouter: () => router, usePathname: () => '/' }))
vi.mock('@/hooks/useViewerId', () => ({ useViewerId: () => 'user_a' }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user_a' }, loading: false }) }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/components/league/WeeklyHighlights', () => ({ WeeklyHighlights: () => null }))
vi.mock('@/lib/league-service', () => ({ LeagueService: league }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: db.matches, error: null }) }) }) }) } }))

import WeeklyResultsPage from '@/app/league/[id]/weekly-results/page'

const teams = ['Ash', 'Brock'].map((name, i) => ({ id: `t${i}`, name, ownerId: `user_${i}`, draftOrder: i }))
const info = { id: 'L', name: 'Rage', draftId: 'd', settings: { commissionerId: 'user_a' }, teams }
const show = () => render(<QueryClientProvider client={new QueryClient()}><WeeklyResultsPage /></QueryClientProvider>)
beforeEach(() => {
  db.matches = []
  league.getLeague.mockResolvedValue(info)
  league.getLeagueScoutingData.mockResolvedValue({ matches: [], legacy: new Map(), picks: new Map() })
  league.isLeagueCommissioner.mockReset().mockResolvedValue(true)
})
afterEach(cleanup)

it('offers the commissioner the import', async () => {
  show()
  expect(await screen.findByRole('link', { name: 'Import schedule' })).toHaveAttribute('href', '/league/L/admin?tab=settings')
  expect(league.isLeagueCommissioner).toHaveBeenCalledWith('L', 'user_a', info)
})

it.each([['a coach', () => league.isLeagueCommissioner.mockResolvedValue(false)], ['a check that fails', () => league.isLeagueCommissioner.mockRejectedValue(new Error('down'))]])(
  'tells %s who they wait for, without the import', async (_, arrange) => {
    arrange()
    show()
    await waitFor(() => expect(league.isLeagueCommissioner).toHaveBeenCalled())
    expect(await screen.findByText(/The commissioner still has to add the schedule/)).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Import schedule' })).toBeNull()
  })

it('does not ask who the commissioner is once there are matches', async () => {
  db.matches = [{ id: 'm1', week_number: 1, status: 'scheduled', home_team: teams[0], away_team: teams[1] }]
  show()
  expect((await screen.findAllByText('Ash')).length).toBeGreaterThan(0)
  expect(league.isLeagueCommissioner).not.toHaveBeenCalled()
})
