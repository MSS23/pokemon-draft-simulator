/** Report page: a dispute asks the commissioner to choose a side only while the match is open. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const playoff = vi.hoisted(() => ({ current: null as object | null }))
const row = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
const teams = [{ id: 't1', name: 'Kanto', ownerId: 'user_1' }, { id: 't2', name: 'Johto', ownerId: 'user_2' }]
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L', matchId: 'm1' }) }))
const viewer = vi.hoisted(() => ({ user: { id: 'user_c' } as { id: string } | null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => viewer }))
const onSent = vi.hoisted(() => vi.fn())
const submitMatchResult = vi.hoisted(() => vi.fn())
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
  LeagueService: { submitMatchResult, getLeague: async () => ({ id: 'L', name: 'Rage', settings: {}, teams }), addGameWins: async (rows: unknown[]) => rows, isLeagueCommissioner: async () => true, getPlayoffState: async () => playoff.current }, mapTeamRowFull: vi.fn(),
}))
vi.mock('@/components/league/report/MatchReportWorkspace', () => ({
  MatchReportWorkspace: (p: { playoffBestOf?: number; onSubmit: (games: object[], onSent: () => void) => void }) => <><p>series {p.playoffBestOf ?? 'free'}</p><button onClick={() => p.onSubmit([], onSent)}>Send</button></>,
}))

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

it('tells the form that its report has arrived only when it has, and drops the save of a finished match', async () => {
  submitMatchResult.mockRejectedValueOnce(new Error('down'))
  await show('scheduled', {})
  fireEvent.click(screen.getByText('Send'))
  await waitFor(() => expect(submitMatchResult).toHaveBeenCalledTimes(1))
  expect(onSent).not.toHaveBeenCalled()
  submitMatchResult.mockResolvedValue({ status: 'pending' })
  await waitFor(() => { fireEvent.click(screen.getByText('Send')); expect(onSent).toHaveBeenCalled() })
  cleanup()
  const key = 'unsent:user_c:report:m1'
  localStorage.setItem(key, '{}')
  await show('completed', {})
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull())
})

it('does not send over a newer result of the same side, shows it, and sends when asked again', async () => {
  submitMatchResult.mockResolvedValue({ status: 'pending' })
  await show('scheduled', {})
  const newer = { ...sent('t1'), homeScore: 6, submittedAt: '2027-01-01T10:00:00Z' }
  row.current = { ...row.current, notes: JSON.stringify({ submissions: { home: newer } }) } // another device
  fireEvent.click(screen.getByText('Send'))
  expect(await screen.findByText(/Kanto 6–3 Johto/)).toBeInTheDocument()
  expect(submitMatchResult).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Send'))
  await waitFor(() => expect(submitMatchResult).toHaveBeenCalledTimes(1))
})

it('shows the newer result when the database refuses this one', async () => {
  await show('scheduled', {})
  const newer = { ...sent('t1'), homeScore: 6, submittedAt: '2027-01-01T10:00:00Z' }
  submitMatchResult.mockReset().mockImplementation(async () => {
    row.current = { ...row.current, notes: JSON.stringify({ submissions: { home: newer } }) } // the other tab was faster
    throw Object.assign(new Error('A newer result was sent for this side'), { code: 'PT409' })
  })
  onSent.mockClear()
  fireEvent.click(screen.getByText('Send'))
  expect(await screen.findByText(/Kanto 6–3 Johto/)).toBeInTheDocument()
  expect(submitMatchResult.mock.calls[0][5]).toBe('unknown') // the result on the page has no time
  expect(onSent).not.toHaveBeenCalled()
  submitMatchResult.mockReset().mockResolvedValue({ status: 'pending' })
  fireEvent.click(screen.getByText('Send'))
  await waitFor(() => expect(submitMatchResult).toHaveBeenCalled())
  expect(submitMatchResult.mock.calls[0][5]).toBe('2027-01-01T10:00:00Z')
})

it('gives a signed-out coach a way in that comes back here', async () => {
  viewer.user = null
  await show('scheduled', {})
  expect(screen.getByRole('link', { name: 'Sign in to report this match' })).toHaveAttribute('href', '/sign-in?redirect_url=%2Fleague%2FL%2Fmatchup%2Fm1%2Freport')
  viewer.user = { id: 'user_c' }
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
