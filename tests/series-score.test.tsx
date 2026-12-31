/** A best of three confirmed with game winners only (no KOs) prints 2-0 on the hub, schedule, standings and admin. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ matches: [] as Row[], match_games: [] as Row[], leagues: [] as Row[], teams: [] as Row[], queried: [] as string[] }))
const rpc = vi.hoisted(() => vi.fn())
const channel = vi.hoisted(() => { const c = { on: () => c, subscribe: () => c, unsubscribe: () => {} }; return c })
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, channel: () => channel, removeChannel: vi.fn(), from: (table: 'matches' | 'match_games' | 'leagues' | 'teams') => {
  db.queried.push(table)
  const tests: ((r: Row) => boolean)[] = []
  let patch: Row | null = null
  let single = false
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, like: () => q, limit: () => q, or: () => q,
    eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q },
    lt: (c: string, v: number) => { tests.push(r => Number(r[c]) < v); return q },
    in: (c: string, v: unknown[]) => { tests.push(r => v.includes(r[c])); return q },
    single: () => { single = true; return q }, maybeSingle: () => { single = true; return q },
    update: (p: Row) => { patch = p; return q },
    then: (done: (v: unknown) => unknown) => {
      const found = (db[table] ?? []).filter(r => tests.every(t => t(r)))
      if (patch) found.forEach(r => Object.assign(r, patch))
      return Promise.resolve({ data: structuredClone(single ? found[0] ?? null : found), error: null }).then(done)
    },
  }
  return q
} } }))
vi.mock('next/navigation', () => ({ useParams: () => params, useRouter: () => router, useSearchParams: () => new URLSearchParams() }))
const params: Record<string, string> = { id: 'L' }
const router = { push: vi.fn() }
const auth = { user: { id: 'boss' } }
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/components/league/LeaguePowerRulesPanel', () => ({ LeaguePowerRulesPanel: () => null }))
vi.mock('@/components/sheets-import/SheetsImporter', () => ({ SheetsImporter: () => null }))
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))
vi.mock('@/lib/discord-notify', () => ({ notifyDiscord: vi.fn() }))

import CommissionerPage from '@/app/league/[id]/admin/page'
import MatchupPage from '@/app/league/[id]/matchup/[matchId]/page'
import SchedulePage from '@/app/league/[id]/schedule/page'
import TeamPage from '@/app/league/[id]/team/[teamId]/page'
import MatchDetailPage from '@/app/match/[id]/page'
import { TeamFixtureList } from '@/components/league/TeamFixtureList'
import { teamFixtures } from '@/lib/league-schedule-view'
import { LeagueService } from '@/lib/league-service'
import { LeagueStatsService } from '@/lib/league-stats-service'
import { computeTeamRecords, matchScore, reportedSeries } from '@/lib/league-standings'
import { TradeService } from '@/lib/trade-service'

const teams = ['Ash', 'Brock'].map((name, i) => ({ id: `t${i + 1}`, name, owner_id: `u${i + 1}`, ownerId: `u${i + 1}`, draft_order: i + 1 }))
const report = (...winners: string[]) => ({ games: winners.map((winner, i) => ({ gameNumber: i + 1, winner, events: [] })), gameKOs: {} })
const sent = (winnerTeamId: string, over: Row = {}) => ({ homeScore: 0, awayScore: 0, winnerTeamId, ...over })
const saved = (over: Row = {}): Row => ({
  id: 'm1', league_id: 'L', week_number: 1, match_number: 1, status: 'completed', home_team_id: 't1', away_team_id: 't2', home_score: 0, away_score: 0,
  winner_team_id: 't1', battle_format: 'best_of_3', updated_at: 'v1', notes: null, home_team: teams[0], away_team: teams[1], ...over,
})
const confirmed = (home: Row, away: Row, over: Row = {}) => JSON.stringify({ confirmationStatus: 'confirmed', submissions: { home, away }, ...over })
const view = (over: Record<string, unknown> = {}) => ({ id: 'm1', homeTeamId: 't1', awayTeamId: 't2', status: 'completed', winnerTeamId: 't1', homeScore: 0, awayScore: 0, notes: null, ...over })

beforeEach(() => {
  auth.user = { id: 'boss' }
  Object.assign(db, { matches: [], match_games: [], leagues: [{ id: 'L', settings: {}, updated_at: 'v1' }], queried: [] })
  rpc.mockReset()
  vi.spyOn(LeagueService, 'isLeagueCommissioner').mockResolvedValue(true)
  vi.spyOn(LeagueService, 'getLeague').mockResolvedValue({ id: 'L', name: 'Rage', leagueType: 'single', status: 'active', currentWeek: 1, totalWeeks: 2, settings: {}, teams } as never)
  vi.spyOn(LeagueService, 'getStandings').mockResolvedValue([])
  vi.spyOn(LeagueService, 'updateStandings').mockResolvedValue(undefined as never)
  vi.spyOn(TradeService, 'getTradesPendingApproval').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the pages', () => {
  it.each([
    ['both coaches used Report result', { notes: confirmed(sent('t1', { report: report('home', 'home') }), sent('t1', { report: report('home', 'home') })) }, []],
    ['both coaches used the quick recorder', { notes: confirmed(sent('t1', { series: [2, 0] }), sent('t1', { series: [2, 0] })) }, []],
    ['only match_games says so (recorded before the series was saved)', { notes: confirmed(sent('t1'), sent('t1')) }, ['t1', 't1']],
  ])('print 2-0 when %s', async (_how, over, games) => {
    db.matches = [saved(over)]
    db.match_games = games.map((winner_team_id, i) => ({ match_id: 'm1', game_number: i + 1, winner_team_id }))
    const schedule = await LeagueService.getFullSchedule('L')
    expect(matchScore(schedule[0].matches[0])).toEqual([2, 0])
    expect(matchScore((await LeagueService.getWeekFixtures('L', 1))[0])).toEqual([2, 0])

    render(<TeamFixtureList hrefFor={f => `/league/L/matchup/${f.matchId}`} fixtures={teamFixtures(schedule, 't2')} currentWeek={1} />)
    expect(screen.getByText('0-2')).toBeVisible()
    cleanup()
    render(<CommissionerPage />)
    expect(await screen.findByText('2 - 0')).toBeVisible()
    cleanup()
    render(<SchedulePage />)
    const row = (await screen.findByLabelText('Winner')).parentElement
    expect(row).toHaveTextContent('2-0')
  })

  it.each([
    ['match detail', { id: 'm1' }, MatchDetailPage, '2 - 0'],
    ['matchup', { id: 'L', matchId: 'm1' }, MatchupPage, /^0–0 KOs/],
    ['team history', { id: 'L', teamId: 't1' }, TeamPage, /2–0/],
  ] as [string, Record<string, string>, ComponentType, string | RegExp][])('%s prints a 2-0 that only match_games knows', async (_page, route, Page, score) => {
    Object.assign(params, route)
    auth.user = { id: 'u1' } // a player: others get the spectator view of the matchup
    db.leagues = [{ id: 'L', name: 'Rage', league_type: 'single', settings: {}, updated_at: 'v1' }]
    Object.assign(db, { teams })
    db.matches = [saved({ league: db.leagues[0], notes: confirmed(sent('t1'), sent('t1')) })]
    db.match_games = [1, 2].map(n => ({ match_id: 'm1', game_number: n, winner_team_id: 't1' }))
    render(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>)
    if (route.teamId) await userEvent.click(await screen.findByRole('tab', { name: /History/ }, { timeout: 8000 }))
    expect((await screen.findAllByText(score, {}, { timeout: 8000 }))[0]).toBeVisible()
  }, 20_000)

  it('does not load games when every score is known', async () => {
    db.matches = [saved({ home_score: 7, away_score: 3 }), saved({ id: 'm2', status: 'scheduled', winner_team_id: null })]
    await LeagueService.getFullSchedule('L')
    expect(db.queried).not.toContain('match_games')
  })
})

describe('saving', () => {
  it('a coach submission without a report carries its series', async () => {
    db.matches = [saved({ status: 'scheduled', winner_team_id: null })]
    rpc.mockResolvedValue({ data: { status: 'pending' }, error: null })
    await LeagueService.submitMatchResult('m1', 't1', { homeScore: 0, awayScore: 0, winnerTeamId: 't1', series: [2, 0] })
    expect(rpc.mock.calls[0][1].p_submission).toMatchObject({ winnerTeamId: 't1', series: [2, 0] })
  })

  it('a commissioner result keeps the series beside a legacy text note', async () => {
    db.matches = [saved({ status: 'scheduled', winner_team_id: null, notes: 'Cross-conference' })]
    await LeagueService.updateMatchResult('m1', { homeScore: 0, awayScore: 0, winnerTeamId: 't2', series: [1, 2], status: 'completed' })
    expect(JSON.parse(db.matches[0].notes as string)).toEqual({ note: 'Cross-conference', reportedSeries: [1, 2] })
  })
})

describe('reportedSeries and matchScore', () => {
  const twoNil = sent('t1', { report: report('home', 'home') })
  const twoOne = sent('t1', { report: report('home', 'away', 'home') })
  it.each([
    ['the approved side only', { approvedSide: 'away' }, [2, 1]],
    ['nobody when the coaches sent different series and nobody approved one', {}, null],
    ['nobody when the commissioner entered another score', { approvedSide: null }, null],
    ['nobody while disputed', { confirmationStatus: 'disputed' }, null],
    ['what the commissioner recorded first', { approvedSide: 'home', reportedSeries: [2, 1] }, [2, 1]],
  ])('read %s', (_who, over, expected) => {
    expect(reportedSeries(view({ notes: confirmed(twoNil, twoOne, over) }))).toEqual(expected)
  })

  it('ignore a series that contradicts the winner or an open match', () => {
    expect(reportedSeries(view({ winnerTeamId: 't2', notes: confirmed(twoNil, twoNil) }))).toBeNull()
    expect(reportedSeries(view({ status: 'in_progress', notes: confirmed(twoNil, twoNil) }))).toBeNull()
  })

  it('print the series over KO totals, except a best of one that has KOs', () => {
    const kos = { homeScore: 4, awayScore: 6 }
    expect(matchScore(view({ ...kos, notes: confirmed(twoNil, twoNil) }))).toEqual([2, 0])
    expect(matchScore(view({ ...kos, notes: JSON.stringify({ reportedSeries: [1, 0] }) }))).toEqual([4, 6])
    expect(matchScore(view({ notes: JSON.stringify({ reportedSeries: [1, 0] }) }))).toEqual([1, 0])
    expect(matchScore(view(kos))).toEqual([4, 6])
  })

  it('standings count the series the pages print, whatever match_games says', () => {
    const rows = (...winners: string[]) => winners.map(winnerTeamId => ({ matchId: 'm1', winnerTeamId }))
    const diff = (m: ReturnType<typeof view>, games: ReturnType<typeof rows>) => computeTeamRecords(['t1', 't2'], [m], games).get('t1')!.gameDiff
    // Confirmed with home 2-0 and away 2-1 (the SQL does not compare series); the away side's games were saved last.
    // Neither series prints or counts: the KO totals both sent, and an estimated 1-0.
    const conflict = view({ homeScore: 7, awayScore: 5, notes: confirmed(twoNil, twoOne) })
    expect(matchScore({ ...conflict, gameWins: [2, 1] })).toEqual([7, 5])
    expect(diff(conflict, rows('t1', 't2', 't1'))).toBe(1)
    // The commissioner then gave it to the other team: the old winner's games no longer count.
    const overturned = view({ winnerTeamId: 't2', notes: confirmed(twoNil, twoNil, { approvedSide: null }) })
    expect(reportedSeries(overturned)).toBeNull()
    expect(diff(overturned, rows('t1', 't1'))).toBe(-1)
    // No series in the notes: the saved games are the series. A 1-1 draw stays 1-1.
    expect(diff(view(), rows('t1', 't1'))).toBe(2)
    expect(computeTeamRecords(['t1', 't2'], [view({ winnerTeamId: null })], rows('t1', 't2')).get('t1')).toMatchObject({ gamesWon: 1, gamesLost: 1, gameDiffEstimated: false })
  })

  it('game difference counts a 2-0 report as +2 when match_games is missing', () => {
    expect(computeTeamRecords(['t1', 't2'], [view({ notes: confirmed(twoNil, twoNil) })]).get('t1')).toMatchObject({ wins: 1, gameDiff: 2, gameDiffEstimated: false })
  })
})

it('head-to-head history on the matchup page prints the series', async () => {
  Object.assign(db, { teams, matches: [saved()], match_games: [1, 2].map(n => ({ match_id: 'm1', game_number: n, winner_team_id: 't1' })) })
  const record = await LeagueStatsService.getHeadToHeadRecord('t1', 't2')
  expect(record?.matches[0]).toMatchObject({ homeScore: 2, awayScore: 0 })
  expect(record?.lastMeeting?.score).toBe('2-0')
})
