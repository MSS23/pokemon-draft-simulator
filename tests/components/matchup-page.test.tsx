/** Match preview: who sees which main button, both rosters, the past, and who still gets the analysis. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { emptyGame } from '@/lib/match-report'

const viewer = vi.hoisted(() => ({ id: 'user_h' as string | null }))
const service = vi.hoisted(() => ({} as Record<string, ReturnType<typeof vi.fn>>))
const stats = vi.hoisted(() => ({} as Record<string, ReturnType<typeof vi.fn>>))
const db = vi.hoisted(() => ({ match: {} as Record<string, unknown>, ruleset: '', draftReads: [] as string[], picksError: null as object | null, games: async (): Promise<object[]> => [], kos: async (): Promise<object[]> => [] }))
const notify = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify }))
// One router object, as Next gives: a new one each render would reload the page for ever.
vi.mock('next/navigation', () => {
  const router = { push: vi.fn() }
  return { useParams: () => ({ id: 'L', matchId: 'm4' }), useRouter: () => router }
})
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: viewer.id && { id: viewer.id } }) }))
vi.mock('@/lib/supabase', () => {
  const picks = [['p1', 'h', 'garchomp', 12], ['p2', 'h', 'mr-mime', 8], ['p3', 'a', 'dragonite', 15]]
    .map(([id, team_id, pokemon_name, cost]) => ({ id, team_id, pokemon_id: '1', pokemon_name, cost, tier_name: null }))
  const channel: object = { on: () => channel, subscribe: () => channel, unsubscribe: () => {} }
  return { supabase: { channel: () => channel, removeChannel: () => {}, from: (table: string) => ({ select: (columns: string) => (table === 'drafts' && db.draftReads.push(columns), {
    eq: () => ({ single: async () => ({ data: db.match, error: null }), maybeSingle: async () => ({ data: { ruleset: db.ruleset }, error: null }) }),
    in: () => ({ order: async () => ({ data: table !== 'picks' ? [] : db.picksError ? null : picks, error: table === 'picks' ? db.picksError : null }) }),
  }) }) } }
})
vi.mock('@/lib/league-service', () => ({ LeagueService: service, mapTeamRowFull: (row: unknown) => row }))
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: stats }))
vi.mock('@/lib/match-ko-service', () => ({ MatchKOService: {
  getMatchGames: () => db.games(), listMatchKOEvents: () => db.kos(), getPickStatuses: async (_league: string, ids: string[]) => [{ pickId: 'p1', status: 'fainted', totalKos: 4 }].filter(s => ids.includes(s.pickId)),
} }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: undefined }) }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => true }))
vi.mock('@/components/league/FixtureClock', () => ({ FixtureClock: () => null }))
vi.mock('@/components/league/RescheduleProposals', () => ({ RescheduleProposals: () => null }))
vi.mock('@/components/league/ShareCard', () => ({ ShareCard: () => null }))
vi.mock('@/components/league/MatchRecorderModal', () => ({ MatchRecorderModal: (p: { onSuccess: () => void }) => <button onClick={p.onSuccess}>Save result</button> }))
vi.mock('@/components/league/SpectatorMatch', () => ({ SpectatorMatch: () => null }))
vi.mock('@/components/league/MatchupAnalysis', () => ({ MatchupAnalysis: () => <p>read-only analysis</p> }))

import MatchupPreviewPage from '@/app/league/[id]/matchup/[matchId]/page'

const teams = [{ id: 'h', name: 'Heroes', ownerId: 'user_h' }, { id: 'a', name: 'Ladies', ownerId: 'user_a' }]
const row = (over = {}) => ({
  id: 'm4', league_id: 'L', week_number: 4, match_number: 1, home_team_id: 'h', away_team_id: 'a', scheduled_date: null,
  status: 'scheduled', home_score: 0, away_score: 0, winner_team_id: null, battle_format: 'best_of_3', youtube_url: null, notes: null, ...over,
})
const meeting = (matchId: string, weekNumber: number, homeScore: number, awayScore: number) =>
  ({ matchId, weekNumber, date: '', homeTeam: 'Ladies', awayTeam: 'Heroes', homeScore, awayScore, winner: homeScore > awayScore ? 'team_b' : 'team_a' })
const form = (results: string[]) => ({ form: results, last5Wins: 1, last5Losses: 1, last5Draws: 0, last5PointsFor: 9, last5PointsAgainst: 8, streak: { displayText: '1W' } })

class NearAtOnce {
  constructor(private seen: (entries: object[]) => void) {}
  observe(target: Element) { this.seen([{ isIntersecting: true, target }]) }
  unobserve() {}
  disconnect() {}
}
beforeEach(() => {
  // happy-dom's never reports anything; this one says every card is near the screen.
  vi.stubGlobal('IntersectionObserver', NearAtOnce)
  viewer.id = 'user_h'
  db.match = row()
  db.ruleset = 'vgc-reg-md'
  db.draftReads = []
  db.picksError = null
  db.games = async () => []
  db.kos = async () => []
  const report = { games: [{ ...emptyGame(1), winner: 'home', brought: { home: ['p3'], away: [] }, leads: { home: ['p3'], away: [] },
    events: [{ victim: 'p1', victimTeam: 'away', killer: 'p3', credit: 'direct' }] }], gameKOs: {} }
  for (const [name, value] of Object.entries({
    getLeague: { id: 'L', name: 'Cup', draftId: 'd', currentWeek: 4, settings: {}, teams },
    getStandings: [], isLeagueCommissioner: false,
  })) service[name] = vi.fn().mockResolvedValue(value)
  service.addGameWins = vi.fn(async (rows: unknown) => rows)
  service.getTeamScoutingData = vi.fn(async (team: string) => ({
    legacy: new Map(), picks: new Map([['p3', { name: 'dragonite', pokemonId: '149' }]]),
    matches: team === 'a' ? [{ id: 'm1', week_number: 1, status: 'completed', home_team_id: 'a', away_team_id: 'h', winner_team_id: 'a', youtube_url: null, notes: JSON.stringify({ submissions: { home: { report } } }) }] : [],
  }))
  stats.getHeadToHeadRecord = vi.fn().mockResolvedValue({ wins: 1, losses: 1, draws: 0, totalMatches: 2, avgPointsFor: 5, avgPointsAgainst: 4, matches: [meeting('m1', 1, 2, 0), meeting('m2', 2, 1, 2)] })
  stats.getTeamForm = vi.fn(async (team: string) => form(team === 'h' ? ['L', 'W'] : []))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const show = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MatchupPreviewPage /></QueryClientProvider>)
  await screen.findByRole('heading', { level: 1, name: 'Heroes vs Ladies' })
}
/** The banner's main button, then the quieter row. */
const buttons = () => {
  const banner = document.querySelector<HTMLElement>('[data-vs-banner]')!
  const row = banner.querySelector<HTMLElement>('[data-vs-actions]')
  const names = (root: Element) => [...root.querySelectorAll('a, button')].map(b => b.textContent)
  const all = names(banner)
  const quiet = row ? names(row) : []
  return [all.filter(name => !quiet.includes(name)), quiet]
}

it('leads a coach with Prep before the match, and with Record result once it is due', async () => {
  await show()
  expect(buttons()).toEqual([['Prep this match'], ['Record result', 'Score live', 'Record final', 'Game notes']])
  expect(screen.getByRole('link', { name: 'Record result' })).toHaveAttribute('href', '/league/L/matchup/m4/report')
  cleanup()
  db.match = row({ week_number: 3 })
  await show()
  expect(buttons()).toEqual([['Record result'], ['Prep this match', 'Score live', 'Record final', 'Game notes']])
})

it('gives a commissioner who does not play the result, and a visitor no action', async () => {
  viewer.id = 'user_c'
  service.isLeagueCommissioner.mockResolvedValue(true)
  await show()
  await waitFor(() => expect(buttons()).toEqual([['Record result'], ['Score live', 'Record final']]))
  cleanup()
  viewer.id = null
  await show()
  expect(buttons()).toEqual([[], []])
})

it('shows both full rosters under their team names, with points, KOs and who is out', async () => {
  await show()
  expect(within(await screen.findByRole('list', { name: 'Heroes roster' })).getAllByRole('listitem')).toHaveLength(2)
  const [mine, theirs] = document.querySelectorAll<HTMLElement>('[data-match-roster]')
  expect(within(mine).getByRole('heading')).toHaveTextContent('Heroes (you)')
  expect(within(theirs).getByRole('heading')).toHaveTextContent('Ladies')
  await waitFor(() => expect(mine).toHaveTextContent(/Garchomp12 pts4 KOs.*Fainted/i))
  expect(theirs).toHaveTextContent('Dragonite15 pts')
  expect(await screen.findByText(/Champions.*Best of 3/)).toBeVisible()
})

it('shows head-to-head, the last meeting, form and scouting facts', async () => {
  await show()
  await waitFor(() => expect(document.querySelector('[data-h2h]')).toHaveTextContent('1 – 1'))
  expect(document.querySelector('[data-last-meeting]')).toHaveTextContent(/1 – 2.*Ladies – Heroes.*Week 2 · Heroes won/)
  const heroes = screen.getByRole('list', { name: 'Heroes form' })
  expect(within(heroes).getAllByRole('listitem').map(li => li.querySelector('.sr-only')!.textContent)).toEqual(['Lost', 'Won'])
  expect(document.querySelector('[data-form]')).toHaveTextContent('No results yet.')
  await waitFor(() => expect(document.querySelector('[data-scouting="Ladies"]')).toHaveTextContent(/Brought most.*Dragonite1 game.*Led most.*Most KOs.*Dragonite1 KO/))
  expect(document.querySelector('[data-scouting="Heroes"]')).toHaveTextContent('No match reports yet.')
  expect(screen.getByRole('link', { name: /Full scouting in Prep for Ladies/ })).toHaveAttribute('href', '/league/L/prep?team=h&opponent=a')
})

it.each(['getHeadToHeadRecord', 'getTeamForm'])('says so and offers a retry when %s fails, never an empty history', async read => {
  const works = stats[read]
  stats[read] = vi.fn().mockRejectedValue(new Error('network'))
  await show()
  expect(await screen.findByText(/Past results could not be loaded/)).toBeVisible()
  expect(screen.queryByText('First meeting.')).toBeNull()
  expect(screen.queryByText('No results yet.')).toBeNull()
  stats[read] = works
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('list', { name: 'Heroes form' })).toBeVisible()
})

it('looks back from its own week in a recap, and from today before the match', async () => {
  await show()
  await waitFor(() => expect(stats.getTeamForm.mock.calls).toEqual([['h', undefined, 'Heroes'], ['a', undefined, 'Ladies']]))
  expect(stats.getHeadToHeadRecord).toHaveBeenCalledWith('h', 'a', undefined, ['Heroes', 'Ladies'])
  cleanup()
  stats.getTeamForm.mockClear()
  db.match = row({ week_number: 1, status: 'completed', winner_team_id: 'h' })
  await show()
  expect(await screen.findByText('Before Week 1.')).toBeVisible()
  expect(stats.getTeamForm.mock.calls).toEqual([['h', 1, 'Heroes'], ['a', 1, 'Ladies']])
  expect(stats.getHeadToHeadRecord).toHaveBeenLastCalledWith('h', 'a', 1, ['Heroes', 'Ladies'])
  // The only match report is from week 1 itself.
  await waitFor(() => expect(document.querySelector('[data-scouting="Ladies"]')).toHaveTextContent('No match reports yet.'))
})

it('never downloads the draft settings, which hold the team sheets, and names only a format it knows', async () => {
  const banner = () => document.querySelector('[data-vs-banner]')
  viewer.id = null
  await show()
  await waitFor(() => expect(banner()).toHaveTextContent(/Regulation M-D/))
  // The format, and the Tera Captains of the matchup card.
  expect(db.draftReads).toHaveLength(2)
  for (const columns of db.draftReads) expect(columns.split(',').map(c => c.trim())).not.toContainEqual(expect.stringMatching(/^(\*|settings|.*teamSheets.*)$/))
  cleanup()
  db.ruleset = 'regulation-h' // the column's default, not a format
  await show()
  await waitFor(() => expect(db.draftReads).toHaveLength(4))
  expect(banner()).not.toHaveTextContent(/Regulation|Custom/)
  cleanup()
  service.getLeague.mockResolvedValue({ id: 'L', name: 'Cup', draftId: 'd', currentWeek: 4, settings: { formatId: 'vgc-reg-mc' }, teams })
  await show()
  await waitFor(() => expect(banner()).toHaveTextContent(/Regulation M-C/))
})

it('sends the two coaches to Prep for the analysis and keeps it for everyone else', async () => {
  await show()
  expect(screen.queryByText('read-only analysis')).toBeNull()
  expect(screen.getByRole('link', { name: 'Matchup Prep' })).toHaveAttribute('href', '/league/L/prep?team=h&opponent=a')
  cleanup()
  viewer.id = null
  await show()
  expect(screen.getByText('read-only analysis')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Matchup Prep' })).toBeNull()
})

it('reads what is far below the rosters only when it is near the screen', async () => {
  const waiting: ((seen: { isIntersecting: boolean }[]) => void)[] = []
  vi.stubGlobal('IntersectionObserver', class { constructor(seen: typeof waiting[number]) { waiting.push(seen) } observe() {} unobserve() {} disconnect() {} })
  await show()
  expect(await screen.findByRole('list', { name: 'Ladies roster' })).toBeVisible()
  expect(screen.getByText('Loading past results…')).toBeVisible()
  expect(stats.getHeadToHeadRecord).not.toHaveBeenCalled()
  expect(service.getTeamScoutingData).not.toHaveBeenCalled()
  expect(db.draftReads).toEqual(['ruleset']) // the Tera Captains of the card at the foot wait too
  act(() => waiting.forEach(seen => seen([{ isIntersecting: true }])))
  await waitFor(() => expect(document.querySelector('[data-h2h]')).toHaveTextContent('1 – 1'))
  expect(service.getTeamScoutingData).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(db.draftReads).toHaveLength(2))
})

it('shows a result recorded here at once, with its games and the new records', async () => {
  await show()
  fireEvent.click(screen.getByRole('button', { name: 'Record final' }))
  db.match = row({ status: 'completed', winner_team_id: 'h', home_score: 4, away_score: 2 })
  db.games = async () => [{ gameNumber: 1, winnerTeamId: 'h', homeTeamScore: 4, awayTeamScore: 2 }]
  service.getStandings.mockResolvedValue([{ teamId: 'h', wins: 3, losses: 1, draws: 0 }])
  fireEvent.click(await screen.findByRole('button', { name: 'Save result' }))
  // The page stays on screen while it reads.
  expect(screen.getByRole('heading', { level: 1, name: 'Heroes vs Ladies' })).toBeVisible()
  expect(await screen.findByText(/Game 1: 4–2/)).toBeVisible()
  expect(document.querySelector('[data-vs-banner]')).toHaveTextContent(/3-1/)
  expect(screen.queryByRole('button', { name: 'Record final' })).toBeNull()
})

it('keeps the page and says the result is saved when it cannot be read back', async () => {
  await show()
  fireEvent.click(screen.getByRole('button', { name: 'Record final' }))
  db.picksError = { message: 'down' }
  fireEvent.click(await screen.findByRole('button', { name: 'Save result' }))
  await waitFor(() => expect(notify.warning).toHaveBeenCalledWith('Result saved', expect.stringContaining('Reload')))
  expect(within(screen.getByRole('list', { name: 'Heroes roster' })).getAllByRole('listitem')).toHaveLength(2)
})

it.each([
  ['rosters', () => { db.picksError = { message: 'down' } }],
  ['games', () => { db.match = row({ status: 'completed', winner_team_id: 'h' }); db.games = async () => { throw new Error('down') } }],
])('says so with a retry when the %s cannot be read, never an empty match', async (_, fail) => {
  fail()
  render(<QueryClientProvider client={new QueryClient()}><MatchupPreviewPage /></QueryClientProvider>)
  expect(await screen.findByText('This matchup could not be loaded')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Try Again' })).toBeVisible()
})

it('a KO log that cannot be read is an error with a retry, never 0 to 0 and no KOs', async () => {
  db.kos = async () => { throw new Error('down') }
  await show()
  const notice = await screen.findByText(/The KOs of this match did not load/)
  expect(screen.queryByText(/No KOs logged yet/)).toBeNull()
  expect(screen.queryByText(/Live tally/)).toBeNull()
  db.kos = async () => []
  fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/No KOs logged yet/)).toBeInTheDocument()
  expect(screen.queryByText(/did not load/)).toBeNull()
})
