/** Live scorer: the chosen scorer outlives a reload, for its account and match only, and never over a result. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const db = vi.hoisted(() => ({ match: {} as Record<string, unknown>, garchompOn: 't1' }))
const viewer = vi.hoisted(() => ({ user: { id: 'user_1' } as { id: string } | null }))
const ko = vi.hoisted(() => ({ recordScoredKO: vi.fn(), listMatchKOEvents: vi.fn(), saveGameResults: vi.fn(), deleteScoredKO: vi.fn() }))
const league = vi.hoisted(() => ({ getLeague: vi.fn(), isLeagueCommissioner: vi.fn(), submitMatchResult: vi.fn(), updateMatchResult: vi.fn() }))
const notify = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L', matchId: 'm1' }), useRouter: () => router, usePathname: () => '/' }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => viewer }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: async () => ({ userId: 'guest-1' }) } }))
vi.mock('@/lib/notifications', () => ({ notify }))
vi.mock('@/lib/match-ko-service', () => ({ MatchKOService: ko }))
vi.mock('@/lib/league-service', () => ({ LeagueService: league, mapTeamRowFull: (row: unknown) => row }))
vi.mock('@/components/league/VsBanner', () => ({ VsBanner: (p: { primary?: React.ReactNode }) => <div>{p.primary}</div> }))
vi.mock('@/lib/supabase', () => {
  const channel: object = { on: () => channel, subscribe: () => channel }
  return { supabase: { channel: () => channel, removeChannel: () => {}, from: (table: string) => {
    const mon = (id: string, team_id: string, pokemon_name: string) => ({ id, team_id, pokemon_id: '1', pokemon_name })
    const data = () => (table === 'matches' ? db.match : [mon('p1', db.garchompOn, 'garchomp'), mon('p2', 't2', 'milotic'), mon('p3', 't1', 'sylveon')])
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: data(), error: null }).then(done) }
    for (const f of ['select', 'eq', 'in', 'order', 'single']) q[f] = () => q
    return q
  } } }
})

import MatchScorePage from '@/app/league/[id]/matchup/[matchId]/score/page'

const KEY = 'unsent:user_1:scorer:m1'
const open = async () => {
  cleanup()
  render(<MatchScorePage />)
  return [await screen.findByRole('button', { name: /Garchomp/ }), screen.getByRole('button', { name: /Milotic/ })]
}
const notice = () => screen.queryByText(/You had chosen Garchomp as the scorer/)

beforeEach(() => {
  viewer.user = { id: 'user_1' }
  db.garchompOn = 't1'
  db.match = { id: 'm1', league_id: 'L', home_team_id: 't1', away_team_id: 't2', status: 'scheduled', notes: null }
  league.getLeague.mockResolvedValue({ id: 'L', name: 'Rage', settings: {}, teams: [{ id: 't1', name: 'Kanto', ownerId: 'user_1' }, { id: 't2', name: 'Johto', ownerId: 'user_2' }] })
  league.isLeagueCommissioner.mockResolvedValue(false)
  ko.listMatchKOEvents.mockResolvedValue([{ id: 'k0', scorerTeamId: 't1', victimTeamId: 't2', koCount: 1 }])
  ko.recordScoredKO.mockReset().mockResolvedValue({ id: 'k' })
  league.submitMatchResult.mockReset()
  Object.values(notify).forEach(f => f.mockClear())
})
afterEach(() => { cleanup(); localStorage.clear() })

it('brings the scorer back after a reload, and the next tap logs the KO and forgets it', async () => {
  const [garchomp] = await open()
  expect(notice()).toBeNull()
  fireEvent.click(garchomp)
  const [again, milotic] = await open()
  expect(notice()).toBeVisible()
  expect(again).toHaveAttribute('aria-pressed', 'true')
  ko.recordScoredKO.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(milotic)
  await waitFor(() => expect(notify.error).toHaveBeenCalled())
  expect(localStorage.getItem(KEY)).not.toBeNull() // not saved yet
  fireEvent.click(milotic)
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
  expect(ko.recordScoredKO).toHaveBeenLastCalledWith(expect.objectContaining({ scorerPickId: 'p1', victimPickId: 'p2' }))
  expect(notice()).toBeNull()
})

it('a KO that was saved is never called failed when only the log did not refresh', async () => {
  const [garchomp, milotic] = await open()
  fireEvent.click(garchomp)
  ko.listMatchKOEvents.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(milotic)
  await waitFor(() => expect(notify.warning).toHaveBeenCalledWith('KO saved', expect.any(String)))
  expect(notify.error).not.toHaveBeenCalled()
  expect(garchomp).toHaveAttribute('aria-pressed', 'false')
})

it('a KO that is saved late clears only the scorer it was made with, and no second tap logs it twice', async () => {
  const [garchomp, milotic] = await open()
  const sylveon = screen.getByRole('button', { name: /Sylveon/ })
  let saved = () => {}
  ko.recordScoredKO.mockImplementationOnce(() => new Promise<void>(r => { saved = r }))
  fireEvent.click(garchomp)
  fireEvent.click(milotic)
  fireEvent.click(milotic)
  expect(ko.recordScoredKO).toHaveBeenCalledTimes(1)
  fireEvent.click(garchomp) // cancel
  fireEvent.click(sylveon)
  const reads = ko.listMatchKOEvents.mock.calls.length
  saved()
  await waitFor(() => expect(ko.listMatchKOEvents.mock.calls.length).toBeGreaterThan(reads))
  expect(sylveon).toHaveAttribute('aria-pressed', 'true')
  expect(localStorage.getItem(KEY)).toBe('{"scorer":"p3"}')
  fireEvent.click(milotic)
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
  expect(ko.recordScoredKO).toHaveBeenLastCalledWith(expect.objectContaining({ scorerPickId: 'p3' }))
})

it('starts over', async () => {
  fireEvent.click((await open())[0])
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
  expect(localStorage.getItem(KEY)).toBeNull()
  expect((await open())[0]).toHaveAttribute('aria-pressed', 'false')
})

it('drops the scorer when the result is sent, and keeps it when sending fails', async () => {
  fireEvent.click((await open())[0])
  league.submitMatchResult.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ status: 'pending' })
  fireEvent.click(screen.getByRole('button', { name: /Submit Final Score/ }))
  await waitFor(() => expect(notify.error).toHaveBeenCalled())
  expect(localStorage.getItem(KEY)).not.toBeNull()
  await waitFor(() => expect(screen.getByRole('button', { name: /Submit Final Score/ })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: /Submit Final Score/ }))
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
})

it.each([
  ['the match is over', () => { db.match.status = 'completed' }],
  ['a coach sent a result meanwhile', () => { db.match.notes = JSON.stringify({ submissions: { away: { homeScore: 1, awayScore: 2 } } }) }],
])('forgets the scorer when %s', async (_, happens) => {
  fireEvent.click((await open())[0])
  happens()
  const [garchomp] = await open()
  await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull())
  expect(garchomp).toHaveAttribute('aria-pressed', 'false')
  expect(notice()).toBeNull()
})

it.each([
  ['a damaged save', () => localStorage.setItem(KEY, '{"scorer":')],
  ['a Pokemon that is not in this match', () => localStorage.setItem(KEY, '{"scorer":"p9"}')],
  ['a Pokemon traded to the other team', () => { localStorage.setItem(KEY, '{"scorer":"p1"}'); db.garchompOn = 't2' }],
  ['another account', () => { localStorage.setItem(KEY, '{"scorer":"p1"}'); viewer.user = { id: 'user_2' } }],
  ['a signed-out viewer', () => { localStorage.setItem(KEY, '{"scorer":"p1"}'); viewer.user = null }],
])('never restores %s', async (_, arrange) => {
  arrange()
  const buttons = await open()
  await waitFor(() => expect(league.isLeagueCommissioner).toHaveBeenCalled())
  for (const button of buttons) expect(button).toHaveAttribute('aria-pressed', 'false')
  expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull()
})

it('gives a commissioner who does not play their chosen scorer back', async () => {
  viewer.user = { id: 'boss' }
  league.isLeagueCommissioner.mockResolvedValue(true)
  localStorage.setItem('unsent:boss:scorer:m1', '{"scorer":"p2"}')
  expect((await open())[1]).toHaveAttribute('aria-pressed', 'true')
})
