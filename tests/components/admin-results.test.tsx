/** League admin on the real services and an in-memory database: overriding a disputed playoff result, and the schedule import preview. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

type Row = Record<string, unknown>
const db: { leagues: Row[]; matches: Row[] } = { leagues: [], matches: [] }
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: 'leagues' | 'matches') => {
      const tests: ((r: Row) => boolean)[] = []
      let patch: Row | null = null
      let single = false
      const q: Record<string, unknown> = {
        select: () => q, order: () => q,
        eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q },
        single: () => { single = true; return q },
        update: (p: Row) => { patch = p; return q },
        then: (done: (v: unknown) => unknown) => {
          const found = db[table].filter(r => tests.every(t => t(r)))
          if (patch) found.forEach(r => Object.assign(r, patch))
          return Promise.resolve({ data: structuredClone(single ? found[0] : found), error: null }).then(done)
        },
      }
      return q
    },
  },
}))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L' }), useRouter: () => router, useSearchParams: () => new URLSearchParams() }))
const router = { push: vi.fn() }
const auth = { user: { id: 'boss' } }
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/components/league/LeaguePowerRulesPanel', () => ({ LeaguePowerRulesPanel: () => null }))
vi.mock('@/components/sheets-import/SheetsImporter', () => ({ SheetsImporter: () => null }))
vi.mock('@/lib/notifications', () => ({ notify: { error: vi.fn(), success: vi.fn() } }))

import CommissionerPage from '@/app/league/[id]/admin/page'
import { readReport } from '@/lib/discord-dispatch'
import { mvpRows, playoffMvp } from '@/lib/league-mvp'
import { LeagueService } from '@/lib/league-service'
import { notify } from '@/lib/notifications'
import { scoutGames, type ScoutMatchRow } from '@/lib/scouting'
import { TradeService } from '@/lib/trade-service'

const teams = ['Ash', 'Brock', 'Misty', 'Gary'].map((name, i) => ({ id: `t${i + 1}`, name }))
const match = (id: string, week: number, home: number, away: number, over: Row = {}): Row => ({
  id, league_id: 'L', week_number: week, status: 'scheduled', home_team_id: `t${home}`, away_team_id: `t${away}`, home_score: 0, away_score: 0,
  winner_team_id: null, updated_at: 'v1', notes: null, home_team: teams[home - 1], away_team: teams[away - 1], ...over,
})
const semi = (id: string, n: number, home: number, away: number, notes: object = {}) =>
  match(id, 3, home, away, { notes: JSON.stringify({ bracketMatchId: `round-1-match-${n}`, ...notes }) })

beforeEach(() => {
  db.leagues = [{ id: 'L', settings: {}, updated_at: 'v1' }]
  vi.spyOn(LeagueService, 'isLeagueCommissioner').mockResolvedValue(true)
  vi.spyOn(LeagueService, 'getLeague').mockResolvedValue({ id: 'L', name: 'Rage', leagueType: 'single', status: 'active', currentWeek: 3, totalWeeks: 2, settings: {}, teams } as never)
  vi.spyOn(LeagueService, 'getStandings').mockResolvedValue([])
  vi.spyOn(LeagueService, 'recalculateStandings').mockResolvedValue()
  vi.spyOn(TradeService, 'getTradesPendingApproval').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })

it('an override for the side that sent only a score drops the rejected report from scouting and the MVP', async () => {
  const report = { games: [1, 2].map(gameNumber => ({
    gameNumber, winner: 'home', brought: { home: ['p1'], away: ['p2'] }, events: [{ victimTeam: 'away', victim: 'p2', killer: 'p1', credit: 'direct' }],
  })) }
  db.matches = [semi('m1', 1, 1, 4, { confirmationStatus: 'disputed', submissions: {
    home: { homeScore: 6, awayScore: 2, winnerTeamId: 't1', report },
    away: { homeScore: 5, awayScore: 7, winnerTeamId: 't4' },
  } })]
  render(<CommissionerPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit result' }))
  fireEvent.change(screen.getByLabelText('Home team score'), { target: { value: '5' } })
  fireEvent.change(screen.getByLabelText('Away team score'), { target: { value: '7' } })
  fireEvent.change(screen.getByLabelText('Winner'), { target: { value: 'away' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Override' }))
  await waitFor(() => expect(notify.success).toHaveBeenCalled())

  expect(db.matches[0]).toMatchObject({ status: 'completed', winner_team_id: 't4', home_score: 5, away_score: 7 })
  expect(JSON.parse(db.matches[0].notes as string)).toMatchObject({ bracketMatchId: 'round-1-match-1', confirmationStatus: 'confirmed', approvedSide: 'away' })
  const matches = db.matches as unknown as ScoutMatchRow[]
  expect(scoutGames(matches, 't1').filter(g => g.source === 'brought')).toEqual([])
  expect(playoffMvp({ matches, legacy: new Map(), picks: new Map([['p1', { name: 'garchomp', pokemonId: '445' }]]) }, teams)).toBeNull()
})

it.each(['playoff', 'season'])('confirming an approved %s result unchanged keeps the approved report', async kind => {
  const sent = (killer: string) => ({ homeScore: 1, awayScore: 0, winnerTeamId: 't1', report: { games: [{
    gameNumber: 1, winner: 'home', brought: { home: [killer], away: ['p2'] }, events: [{ victimTeam: 'away', victim: 'p2', killer, credit: 'direct' }],
  }] } })
  const notes = { confirmationStatus: 'confirmed', approvedSide: 'away', submissions: { home: sent('rejected'), away: sent('approved') } }
  const result = { status: 'completed', winner_team_id: 't1', home_score: 1, away_score: 0 }
  db.matches = [kind === 'playoff' ? { ...semi('m1', 1, 1, 4, notes), ...result } : match('m1', 1, 1, 4, { ...result, notes: JSON.stringify(notes) })]
  render(<CommissionerPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit result' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Override' }))
  await waitFor(() => expect(notify.success).toHaveBeenCalled())

  expect(db.matches[0].updated_at).not.toBe('v1')
  const matches = db.matches as unknown as ScoutMatchRow[]
  const picks = new Map([['approved', { name: 'garchomp', pokemonId: '445' }], ['rejected', { name: 'pelipper', pokemonId: '279' }]])
  expect(mvpRows({ matches, legacy: new Map(), picks }, teams).filter(r => r.kos).map(r => r.name)).toEqual(['garchomp'])
  expect(readReport(db.matches[0].notes as string)).toEqual(readReport(JSON.stringify(notes)))
  if (kind === 'playoff') expect(playoffMvp({ matches, legacy: new Map(), picks }, teams)?.name).toBe('garchomp')
})

it('a second override never brings back the KO rows of a report the first one dropped', async () => {
  const report = { games: [{ gameNumber: 1, winner: 'home', brought: { home: ['p1'], away: ['p2'] }, events: [{ victimTeam: 'away', victim: 'p2', killer: 'p1', credit: 'direct' }] }] }
  db.matches = [match('m1', 1, 1, 4, { status: 'completed', winner_team_id: 't1', home_score: 6, away_score: 2, notes: JSON.stringify({ confirmationStatus: 'confirmed', approvedSide: 'home', submissions: {
    home: { homeScore: 6, awayScore: 2, winnerTeamId: 't1', report }, away: { homeScore: 5, awayScore: 7, winnerTeamId: 't4' },
  } }) })]
  const legacy = new Map([['m1', { t1: { p1: { k: 6, d: 2 } }, t4: { p2: { k: 2, d: 6 } } }]]) as never
  const picks = new Map([['p1', { name: 'garchomp', pokemonId: '445' }], ['p2', { name: 'pelipper', pokemonId: '279' }]])
  const kos = () => {
    const matches = db.matches as unknown as ScoutMatchRow[]
    return {
      scouting: ['t1', 't4'].flatMap(t => scoutGames(matches, t, legacy)).flatMap(g => Object.values(g.stats)).length,
      mvp: mvpRows({ matches, legacy, picks }, teams).filter(r => r.kos).length,
      report: readReport(db.matches[0].notes as string).topPerformer,
    }
  }
  expect(kos()).toMatchObject({ scouting: 2, mvp: 1 })
  render(<CommissionerPage />)
  for (const [home, away, winner] of [['5', '7', 'away'], ['6', '3', 'home']]) {
    vi.mocked(notify.success).mockClear()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit result' }))
    fireEvent.change(screen.getByLabelText('Home team score'), { target: { value: home } })
    fireEvent.change(screen.getByLabelText('Away team score'), { target: { value: away } })
    fireEvent.change(screen.getByLabelText('Winner'), { target: { value: winner } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Override' }))
    await waitFor(() => expect(notify.success).toHaveBeenCalled())
    expect(db.matches[0]).toMatchObject({ home_score: Number(home), away_score: Number(away), winner_team_id: winner === 'home' ? 't1' : 't4' })
    expect(kos()).toEqual({ scouting: 0, mvp: 0, report: null })
  }
})

it('reimporting the same season previews no removals while semifinals are scheduled', async () => {
  db.matches = [match('a', 1, 1, 2), match('b', 1, 3, 4), match('c', 2, 1, 3), match('d', 2, 2, 4), semi('s1', 1, 1, 4), semi('s2', 2, 2, 3)]
  render(<CommissionerPage />)
  const tab = await screen.findByRole('tab', { name: /Settings/ })
  fireEvent.mouseDown(tab, { button: 0 })
  fireEvent.click(tab)
  fireEvent.change(await screen.findByLabelText(/One fixture per line/), { target: { value: '1,Ash,Brock\n1,Misty,Gary\n2,Ash,Misty\n2,Brock,Gary' } })
  expect(await screen.findByText(/0 new, 4 unchanged, 0 already played, 0 unplayed removed/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Import schedule' }))
  expect(await screen.findByRole('alertdialog')).toHaveTextContent('0 unplayed matches will be removed and 0 new ones added')
})
