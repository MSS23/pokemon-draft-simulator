import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { SpectatorMatch } from '@/components/league/SpectatorMatch'
import { matchSeries } from '@/lib/league-schedule-view'

const rows = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: rows }) }) }
}))

const props = {
  match: { id: 'm', homeTeamId: 'h', awayTeamId: 'a', winnerTeamId: 'a', status: 'completed',
    battleFormat: 'best_of_3', homeScore: 9, awayScore: 6, notes: JSON.stringify({ reportedSeries: [1,2] }),
    homeTeam: { id: 'h', name: 'Heroes', coachDisplayName: 'Dave' },
    awayTeam: { id: 'a', name: 'Ladies', coachDisplayName: 'Lucie' } },
  home: [{ id: 'x', pokemonName: 'Dragonite', pokemonId: '149' }],
  away: [{ id: 'y', pokemonName: 'Sneasler', pokemonId: '903' }],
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
