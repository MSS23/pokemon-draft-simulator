import type { ReactNode } from 'react'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import DashboardPage from '@/app/dashboard/page'

const mocks = vi.hoisted(() => ({
  user: { id: 'player', user_metadata: { display_name: 'Alex' } },
  teams: [] as unknown[],
  matches: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/league-service', () => ({ LeagueService: {
  getUpcomingMatches: mocks.matches, getUserLeagueStandings: async () => [],
} }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  const query = {
    select: () => query, eq: () => query, is: () => query, order: () => query, limit: () => query, in: () => query,
    then: (resolve: (val: unknown) => unknown) => Promise.resolve({ data: table === 'teams' ? mocks.teams : table === 'drafts' ? mocks.teams.map(t => (t as { drafts: unknown }).drafts) : [], error: null }).then(resolve),
  }
  return query
} } }))

function team(id: string, status: string, updatedAt = new Date().toISOString()) {
  return {
    id, draft_id: id, draft_order: 1, name: 'Aces', budget_remaining: 75,
    drafts: { id, current_turn: 1, name: id, status, updated_at: updatedAt, room_code: id, settings: { pokemonPerTeam: 8 }, format: 'snake' },
  }
}
function fixture(id: string, status: string) {
  return {
    league: { id, name: 'Cup', leagueType: 'single' }, match: { id, status, weekNumber: 4 },
    userTeamName: 'Aces', opponentTeamName: 'Rivals', userTeamId: 'us', opponentTeamId: 'them', opponentTeamPicks: [],
  }
}

describe('dashboard priorities', () => {
  it('links to a live room ahead of setup and fixtures and uses its roster size', async () => {
    mocks.teams = [team('SETUP1', 'setup'), team('LIVE01', 'active')]
    mocks.matches.mockResolvedValue([fixture('cup', 'scheduled')])
    render(<DashboardPage />)
    const panel = within(await screen.findByRole('region', { name: 'Up next' }))
    expect(await panel.findByRole('link', { name: 'Make your pick' })).toHaveAttribute('href', '/draft/live01')
    expect(panel.getByText(/0\/8 picks/)).toBeVisible()
  })

  it('leaves idle drafts accessible and opens the league for the in-progress fixture', async () => {
    mocks.teams = [team('OLD001', 'active', '2001-01-01'), team('SETUP1', 'setup')]
    mocks.matches.mockResolvedValue(['completed', 'cancelled', 'scheduled', 'in_progress'].map(s => fixture(s, s)))
    render(<DashboardPage />)
    expect(await screen.findByRole('link', { name: 'View match' })).toHaveAttribute('href', '/league/in_progress')
    expect(screen.getByText('Idle')).toBeVisible()
    expect(screen.queryByText('Live')).toBeNull()
  })

  it('offers a way back to an idle room without counting it as live', async () => {
    mocks.teams = [team('OLD001', 'active', '2001-01-01')]
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    expect(await screen.findByRole('link', { name: 'OLD001' })).toHaveAttribute('href', '/draft/old001')
    expect(screen.queryByRole('region', { name: 'Up next' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'Unfinished (1)' })).toBeVisible()
    expect(screen.queryByText('Live')).toBeNull()
  })

  it('gives a first-time player a practice board and public rooms', async () => {
    mocks.teams = []
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    expect(await screen.findByRole('link', { name: 'Browse public rooms' })).toHaveAttribute('href', '/lobby')
    expect(screen.getByRole('button', { name: 'Draft slot 1' })).toBeVisible()
  })
})
