import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { SpectatorMatch } from '@/components/league/SpectatorMatch'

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
  games: [], settings: { seriesTotals: { m: { x: [3,2], y: [0,0] } } }
} as unknown as ComponentProps<typeof SpectatorMatch>

it('shows both rosters before the series result and marks only confirmed appearances', async () => {
  rows.mockResolvedValue({ data: [] })
  render(<SpectatorMatch {...props} />)
  await screen.findByText(/Across the series/)
  screen.getByText('Best of 3 · 3 games')
  screen.getByText('1 – 2')
  screen.getByText('Lucie won')
  expect(screen.getAllByText('Dragonite')).toHaveLength(2)
  expect(screen.getAllByText('Sneasler')).toHaveLength(1)
  expect(screen.queryByText(/speed tiers|type coverage|9 – 6/i)).toBeNull()
})

it('uses recorded per-game appearances instead of importing a second lineup', async () => {
  rows.mockResolvedValue({ data: [{ game_number: 1, pick_id: 'y', scorer_pick_id: 'x', ko_count: 1 }] })
  render(<SpectatorMatch {...props} match={{ ...props.match, battleFormat: 'best_of_1', notes: null }} />)
  await screen.findByText(/Game 1 ·/)
  screen.getByText('Best of 1 · 1 game')
  screen.getByText('0 – 1')
  expect(screen.getAllByText('Sneasler')).toHaveLength(2)
  expect(screen.queryByText(/Across the series/)).toBeNull()
})
