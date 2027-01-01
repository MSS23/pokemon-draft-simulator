import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

const { rows, team, down } = vi.hoisted(() => {
  const team = { id: 't1', name: 'Lagoon Lancers', owner_id: 'u1' }
  return { team, down: { current: false }, rows: { leagues: { draft_id: 'd', current_week: 2, name: 'Cup', total_weeks: 8, settings: {} }, league_teams: [{ team }] } as Record<string, unknown> }
})
vi.mock('@/lib/supabase', () => {
  const from = (table: string) => {
    const query: Record<string, unknown> = { then: (ok: (r: unknown) => unknown) => Promise.resolve(down.current ? { data: null, error: { message: 'down' } } : { data: rows[table] ?? [], error: null }).then(ok) }
    for (const call of ['select', 'eq', 'in', 'order', 'limit', 'maybeSingle', 'single']) query[call] = () => query
    return query
  }
  return { supabase: { from } }
})
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: {
  getAdvancedTeamStats: async () => ({ teamId: team.id, teamName: team.name, matchesPlayed: 1, wins: 1, losses: 0, draws: 0, pointDifferential: 3, winPercentage: 1,
    offensiveRating: 4, defensiveRating: 4, pythagoreanExpectation: 1, avgPointsFor: 4, avgPointsAgainst: 1, currentStreak: 'W1', strengthOfSchedule: 0 }),
  getTeamForm: async () => ({ teamId: team.id, formType: 'neutral', form: ['W'], formString: 'W', streak: { type: 'win', count: 1, displayText: '1W' }, last5Wins: 1, last5Losses: 0 }),
} }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'l1' }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

import PowerRankingsPage from '@/app/league/[id]/rankings/page'

it('opens a team by a link and keeps the vote box out of any other control', async () => {
  render(<PowerRankingsPage />)
  expect(await screen.findByRole('link', { name: 'Lagoon Lancers' })).toHaveAttribute('href', '/league/l1/team/t1')
  await userEvent.click(screen.getByRole('button', { name: /vote|your ranking/i, pressed: false }))
  expect(screen.getByRole('spinbutton').closest('a, button, [role="button"]')).toBeNull()
})

it('offers a retry when the league cannot be read', async () => {
  down.current = true
  render(<PowerRankingsPage />)
  const retry = await screen.findByRole('button', { name: 'Try again' })
  down.current = false
  await userEvent.click(retry)
  expect(await screen.findByRole('link', { name: 'Lagoon Lancers' })).toBeInTheDocument()
})
