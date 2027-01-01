/** The schedule page names the teams without a match each week; such a week still gets its Completed badge. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const m = vi.hoisted(() => ({ schedule: [] as object[], router: { push: () => {}, replace: () => {} }, auth: { user: { id: 'u-C' }, loading: false } }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L' }), useRouter: () => m.router }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => m.auth }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))
const team = (id: string) => ({ id, name: `Team ${id}`, ownerId: `u-${id}`, draftOrder: 1 })
vi.mock('@/lib/league-service', () => ({ LeagueService: {
  getLeague: async () => ({ id: 'L', name: 'Rage', draftId: 'D', currentWeek: 2, totalWeeks: 2, settings: {}, teams: ['A', 'B', 'C'].map(team) }),
  getFullSchedule: async () => m.schedule, isLeagueCommissioner: async () => false,
} }))

import SchedulePage from '@/app/league/[id]/schedule/page'

const match = (id: string, home: string, away: string, over: object = {}) => ({
  id, homeTeamId: home, awayTeamId: away, homeTeam: team(home), awayTeam: team(away), status: 'scheduled', homeScore: 0, awayScore: 0, winnerTeamId: null, notes: null, ...over,
})
afterEach(cleanup)

it('shows Bye and No cross-conference match, in My Games too, and a played week stays Completed', async () => {
  m.schedule = [
    { weekNumber: 1, matches: [match('a', 'A', 'B', { status: 'completed', winnerTeamId: 'A' })] },
    { weekNumber: 2, matches: [match('b', 'A', 'X', { notes: '{"note":"Cross-conference"}' }), match('c', 'B', 'Y', { notes: '{"note":"Cross-conference"}' })] },
  ]
  render(<SchedulePage />)
  const mine = await screen.findByRole('button', { name: /My Games/ }) // on by default for a coach
  // The season opens at the current week; the played one is behind one row.
  expect(screen.queryByText('Bye: Team C')).toBeNull()
  expect(screen.getByText('No cross-conference match: Team C')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show completed weeks (1)' }))
  expect(screen.getByText('Bye: Team C')).toBeInTheDocument()
  expect(screen.getByText('Completed')).toBeInTheDocument()
  fireEvent.click(mine)
  expect(screen.getByText('Bye: Team C')).toBeInTheDocument()
  expect(screen.getByText('No cross-conference match: Team C')).toBeInTheDocument()
})

it('a finished season folds nothing, and choosing a played week shows it', async () => {
  const played = (week: number) => ({ weekNumber: week, matches: [match(`m${week}`, 'A', 'B', { status: 'completed', winnerTeamId: 'A' })] })
  m.schedule = [played(0), played(1)]
  render(<SchedulePage />)
  fireEvent.click(await screen.findByRole('button', { name: /My Games/ }))
  expect(screen.getAllByText('Completed')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: /completed weeks/ })).toBeNull()
  cleanup()
  m.schedule = [played(1), { weekNumber: 2, matches: [match('c', 'B', 'C')] }]
  render(<SchedulePage />)
  fireEvent.change(await screen.findByLabelText('Filter by week'), { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: /My Games/ }))
  expect(screen.getByText('Completed')).toBeInTheDocument()
})
