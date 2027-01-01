import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { SpectatorMatch } from '@/components/league/SpectatorMatch'
import { matchSeries } from '@/lib/league-schedule-view'

const rows = vi.hoisted(() => vi.fn())
const mon = (id: string, team_id: string, pokemon_id: string, pokemon_name: string) => ({ id, team_id, pokemon_id, pokemon_name, cost: 1, teams: null })
const names = vi.hoisted(() => ({} as Record<string, { id: string }[] | undefined>))
vi.mock('@/lib/supabase', () => ({
  supabase: { from: (table: string) => ({ select: () => ({ eq: rows, in: async (_: string, ids: string[]) => (names[table]
    ? { data: names[table].filter(p => ids.includes(p.id)), error: null } : { data: null, error: { code: 'PGRST205', message: 'no table' } }) }) }) }
}))
beforeEach(() => {
  names.picks = [mon('x', 'h', '149', 'Dragonite'), mon('y', 'a', '903', 'Sneasler')]
  names.dropped_picks = undefined // the database before migration 069
})

const props = {
  match: { id: 'm', homeTeamId: 'h', awayTeamId: 'a', winnerTeamId: 'a', status: 'completed',
    battleFormat: 'best_of_3', homeScore: 9, awayScore: 6, notes: JSON.stringify({ reportedSeries: [1,2] }),
    homeTeam: { id: 'h', name: 'Heroes', coachDisplayName: 'Dave' },
    awayTeam: { id: 'a', name: 'Ladies', coachDisplayName: 'Lucie' } },
  settings: { seriesTotals: { m: { x: [3,2], y: [0,0] } } }
} as unknown as ComponentProps<typeof SpectatorMatch>

it('lists only confirmed appearances: the page shows the full rosters', async () => {
  rows.mockResolvedValue({ data: [] })
  render(<SpectatorMatch {...props} />)
  await screen.findByText(/Across the series/)
  expect(matchSeries(props.match, [])).toEqual([1, 2])
  expect(screen.getAllByText('Dragonite')).toHaveLength(1)
  expect(screen.queryByText('Sneasler')).toBeNull()
  expect(screen.queryByText(/speed tiers|type coverage|9 – 6/i)).toBeNull()
})

it('uses recorded per-game appearances instead of importing a second lineup', async () => {
  rows.mockResolvedValue({ data: [{ game_number: 1, pick_id: 'y', scorer_pick_id: 'x', ko_count: 1 }] })
  const match = { ...props.match, battleFormat: 'best_of_1', notes: null }
  render(<SpectatorMatch {...props} match={match} />)
  await screen.findByText(/Game 1 ·/)
  expect(matchSeries(match, [])).toEqual([0, 1])
  expect(screen.getAllByText('Sneasler')).toHaveLength(1)
  expect(screen.queryByText(/Across the series/)).toBeNull()
})

it('names a Pokemon that was dropped or traded since, under the team it played for', async () => {
  names.picks = [mon('y', 'elsewhere', '903', 'Sneasler')]
  names.dropped_picks = [mon('x', 'h', '149', 'Dragonite')]
  rows.mockResolvedValue({ data: [{ game_number: 1, pick_id: 'y', team_id: 'a', scorer_pick_id: null, dropped_scorer_pick_id: 'x', scorer_team_id: 'h', ko_count: 1 }] })
  render(<SpectatorMatch {...props} />)
  expect((await screen.findByText('Dragonite')).closest('ul')?.previousSibling).toHaveTextContent('Dave')
  expect(screen.getByText('Sneasler').closest('ul')?.previousSibling).toHaveTextContent('Lucie')
})
