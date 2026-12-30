/** Report page: a dispute asks the commissioner to choose a side only while the match is open. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const playoff = vi.hoisted(() => ({ current: null as object | null }))
const row = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
const teams = [{ id: 't1', name: 'Kanto', ownerId: 'user_1' }, { id: 't2', name: 'Johto', ownerId: 'user_2' }]
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L', matchId: 'm1' }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user_c' } }) }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: table === 'matches' ? row.current : [], error: null }).then(done) }
      for (const f of ['select', 'eq', 'in', 'order', 'single', 'maybeSingle']) q[f] = () => q
      return q
    },
  },
}))
vi.mock('@/lib/league-service', () => ({
  LeagueService: { getLeague: async () => ({ id: 'L', name: 'Rage', settings: {}, teams }), addGameWins: async (rows: unknown[]) => rows, isLeagueCommissioner: async () => true, getPlayoffState: async () => playoff.current }, mapTeamRowFull: vi.fn(),
}))
vi.mock('@/components/league/report/MatchReportWorkspace', () => ({ MatchReportWorkspace: (p: { playoffBestOf?: number }) => <p>series {p.playoffBestOf ?? 'free'}</p> }))

import MatchReportPage from '@/app/league/[id]/matchup/[matchId]/report/page'

afterEach(cleanup)
const sent = (winnerTeamId: string) => ({ homeScore: 3, awayScore: 3, winnerTeamId })
const show = async (status: string, notes: object) => {
  row.current = { id: 'm1', league_id: 'L', home_team_id: 't1', away_team_id: 't2', status, battle_format: 'best_of_3', notes: JSON.stringify({ submissions: { home: sent('t1'), away: sent('t2') }, ...notes }) }
  render(<MatchReportPage />)
  await screen.findByText('Submitted results')
}

it('asks for a side while the dispute is open', async () => {
  await show('scheduled', { confirmationStatus: 'disputed' })
  expect(screen.getByText('Disputed')).toBeInTheDocument()
  expect(screen.getByText(/The commissioner approves one side/)).toBeInTheDocument()
  expect(await screen.findAllByRole('button', { name: /^Approve/ })).toHaveLength(2)
})

// 'disputed' on a completed match: an admin override finishes one without touching its notes.
it.each(['confirmed', 'disputed'])('asks for nothing once the match is completed (%s)', async confirmationStatus => {
  await show('completed', { confirmationStatus })
  expect(screen.getByText('Confirmed')).toBeInTheDocument()
  expect(screen.queryByText(/The commissioner approves one side/)).toBeNull()
  expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull()
})

it('asks for a finished series on a season playoff match only', async () => {
  const notes = { bracketMatchId: 'round-1-match-1' }
  playoff.current = {}
  await show('scheduled', notes)
  expect(screen.getByText('series 3')).toBeInTheDocument()
  cleanup()
  await show('scheduled', {})
  expect(screen.getByText('series free')).toBeInTheDocument()
  cleanup()
  playoff.current = null // a knockout tournament
  await show('scheduled', notes)
  expect(screen.getByText('series free')).toBeInTheDocument()
})
