import type { ReactNode } from 'react'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import DashboardPage from '@/app/dashboard/page'

const mocks = vi.hoisted(() => ({
  user: { id: 'player', user_metadata: { display_name: 'Alex' } },
  teams: [] as unknown[],
  otherTeams: [] as unknown[],
  picks: [] as unknown[],
  auctions: [] as unknown[],
  matches: vi.fn(),
  search: '',
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(mocks.search) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/league-service', () => ({ LeagueService: {
  getUpcomingMatches: mocks.matches, getUserLeagueStandings: async () => [],
} }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  let all = false
  const query = {
    select: (cols: string) => { all = cols.includes("draft_id"); return query }, eq: () => query, is: () => query, order: () => query, limit: () => query, in: () => query,
    then: (resolve: (val: unknown) => unknown) => Promise.resolve({ data: table === 'auctions' ? mocks.auctions : table === 'picks' && all ? mocks.picks : table === 'teams' ? (all ? mocks.teams.concat(mocks.otherTeams) : mocks.teams) : table === 'drafts' ? mocks.teams.map(t => (t as { drafts: unknown }).drafts) : [], error: null }).then(resolve),
  }
  return query
} } }))

function team(id: string, status: string, updatedAt = new Date().toISOString()) {
  return {
    id, owner_id: 'player', draft_id: id, draft_order: 1, name: 'Aces', budget_remaining: 75,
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
  it('opens on the Leagues tab from the sidebar link', async () => {
    mocks.search = 'view=leagues'
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    expect(await screen.findByRole('tab', { name: /Leagues/ })).toHaveAttribute('aria-selected', 'true')
    mocks.search = ''
  })

  it('a new account gets one welcome and a way to start a league', async () => {
    mocks.teams = []
    mocks.matches.mockResolvedValue([])
    const view = render(<DashboardPage />)
    expect(await screen.findByText('Ready for your first draft?')).toBeVisible()
    expect(screen.queryByText('Ready to play again?')).toBeNull()
    mocks.search = 'view=leagues'
    view.rerender(<DashboardPage />)
    expect(await screen.findByRole('link', { name: 'Start a league' })).toHaveAttribute('href', '/start-league')
    mocks.search = ''
  })

  it('links to a live room ahead of setup and fixtures and uses its roster size', async () => {
    mocks.teams = [team('SETUP1', 'setup'), team('LIVE01', 'active')]
    mocks.matches.mockResolvedValue([fixture('cup', 'scheduled')])
    render(<DashboardPage />)
    const panel = within(await screen.findByRole('region', { name: 'Up next' }))
    expect(await panel.findByRole('link', { name: 'Make your pick' })).toHaveAttribute('href', '/draft/live01')
    expect(panel.getByText(/0\/8 picks/)).toBeVisible()
  })

  it('shows how many teams joined a waiting room and which rooms the host can start', async () => {
    const room = (id: string, joined: number, host = 'player') => {
      const t = team(id, 'setup')
      return { ...t, drafts: { ...t.drafts, host_id: host, max_teams: 8, teams: [{ count: joined }] } }
    }
    mocks.teams = [room('ALONE1', 1), room('READY1', 3), room('GUEST1', 4, 'someone')]
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    const next = within(await screen.findByRole('region', { name: 'Up next' }))
    expect(next.getByText('READY1')).toBeVisible()
    expect(next.getByText(/3\/8 joined · Ready to start/)).toBeVisible()
    expect(screen.getByText('1/8 joined')).toBeVisible()
    expect(screen.getByText('4/8 joined')).toBeVisible()
    expect(screen.getAllByText('Ready to start')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Open READY1' })).toHaveAttribute('href', '/draft/ready1')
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

  it('returns the first player to an idle room with a direct link and instructions', async () => {
    mocks.teams = [team('OLD123', 'active', '2001-01-01')]
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    const panel = within(await screen.findByRole('region', { name: 'Opening pick reminder' }))
    expect(panel.getByText(/You pick first in OLD123/)).toBeVisible()
    expect(panel.getByText(/confirm your pick/)).toBeVisible()
    expect(panel.getByRole('link')).toHaveAttribute('href', '/draft/old123')
    expect(screen.queryByText('Live')).toBeNull()
  })

  it('shows waiting only to another player and suppresses conflicting or stale rooms', async () => {
    const idle = (id: string) => team(id, 'active', '2001-01-01')
    mocks.teams = [
      { ...idle('SECOND'), draft_order: 2 },
      idle('PICKED'), idle('STALE1'), idle('LATER1'), idle('BID001'),
    ]
    mocks.otherTeams = [{ id: 'first', draft_order: 1, draft_id: 'SECOND', owner_id: 'other' }]
    mocks.auctions = [{ draft_id: 'BID001' }]
    mocks.picks = [{ draft_id: 'PICKED' }]
    Object.assign(mocks.teams[2] as object, { owner_id: 'new-owner' })
    Object.assign((mocks.teams[3] as ReturnType<typeof team>).drafts, { current_turn: 2 })
    Object.assign((mocks.teams[4] as ReturnType<typeof team>).drafts, { format: 'auction' })
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    expect(await screen.findByText(/Waiting for the first pick/)).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Opening pick reminder' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Nominate first' })).toBeNull()
    mocks.otherTeams = []
    mocks.picks = []
    mocks.auctions = []
  })

  it('invites only the current owner to make the first auction nomination', async () => {
    const auction = (id: string, owner: string) => {
      const row = team(id, 'active', '2001-01-01')
      row.drafts.format = 'auction'
      row.owner_id = owner
      return row
    }
    mocks.teams = [auction('BIDNOW', 'player'), auction('MOVED1', 'other')]
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    const reminder = within(await screen.findByRole('region', { name: 'First nomination reminder' }))
    expect(reminder.getByText(/review the starting bid and tap Start Auction/)).toBeVisible()
    expect(reminder.getByRole('link', { name: 'Nominate first' })).toHaveAttribute('href', '/draft/bidnow')
    expect(screen.queryByRole('link', { name: 'Make the first pick' })).toBeNull()
  })

  it('gives a first-time player a practice board and public rooms', async () => {
    mocks.teams = []
    mocks.matches.mockResolvedValue([])
    render(<DashboardPage />)
    expect(await screen.findByRole('link', { name: 'Browse public rooms' })).toHaveAttribute('href', '/lobby')
    expect(screen.getByRole('button', { name: /^Draft slot 1:/ })).toBeVisible()
  })
})
