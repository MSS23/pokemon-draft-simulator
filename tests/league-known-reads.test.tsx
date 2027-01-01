/** What a page already has is not read again, and the answer stays the same. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, reads: [] as string[] }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  db.reads.push(table)
  let rows = db.tables[table] ?? []
  let single = false
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, like: () => q,
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q },
    in: (c: string, v: unknown[]) => { rows = rows.filter(r => v.includes(r[c])); return q },
    single: () => { single = true; return q }, maybeSingle: () => { single = true; return q },
    then: (done: (v: unknown) => unknown) => Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(done),
  }
  return q
} } }))
// next/link watches the screen too; only the card may answer here.
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
const getLeaguePokemonStats = vi.hoisted(() => vi.fn(async () => []))
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: { getLeaguePokemonStats } }))

import { KillLeadersCard } from '@/components/league/KillLeadersCard'
import { LEAGUE_RULES_OFF } from '@/lib/league-rules/off'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { LeagueService } from '@/lib/league-service'
import { MatchKOService } from '@/lib/match-ko-service'

const team = (id: string) => ({ id, name: id, draft_id: 'd', owner_id: id, draft_order: 1, budget_remaining: 0 })
const match = (id: string, week: number, home: string, away: string, winner: string | null, notes: string | null = null) => ({
  id, league_id: 'L', week_number: week, match_number: 1, home_team_id: home, away_team_id: away, home_team: team(home), away_team: team(away),
  status: winner ? 'completed' : 'scheduled', winner_team_id: winner, home_score: 1, away_score: 0, battle_format: 'best_of_1', notes,
})
beforeEach(() => {
  db.reads = []
  db.tables = {
    leagues: [{ id: 'L', draft_id: 'd', league_type: 'single', settings: {} }],
    drafts: [{ id: 'd', host_id: 'host' }],
    standings: [['a', 2, 0], ['b', 1, 1], ['c', 0, 2]].map(([id, wins, losses], i) => ({ id: `s${id}`, league_id: 'L', team_id: id, wins, losses, draws: 0, rank: i + 1, team: team(id as string) })),
    matches: [match('m1', 1, 'a', 'b', 'a'), match('m2', 2, 'a', 'c', 'a'), match('m3', 3, 'b', 'c', 'b'), match('m4', 4, 'a', 'b', null),
      match('final', 5, 'a', 'b', 'a', JSON.stringify({ bracketMatchId: 'f' }))],
    team_pokemon_status: [{ id: 'x', pick_id: 'p1', league_id: 'L', team_id: 'old', status: 'alive', total_kos: 2 }],
  }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('strength of schedule is the same from the schedule as from its own read, and null leaves it out', async () => {
  const own = await LeagueService.getStandings('L')
  expect(own.map(s => s.strengthOfSchedule)).toEqual(own.map(() => expect.any(Number)))
  const schedule = LeagueService.getFullSchedule('L')
  await schedule
  db.reads = []
  expect(await LeagueService.getStandings('L', schedule)).toEqual(own)
  expect((await LeagueService.getStandings('L', null)).every(s => s.strengthOfSchedule == null)).toBe(true)
  expect(db.reads).toEqual(['standings', 'standings'])
})

it('finds the commissioner in the settings it is given, and reads only the draft when they name nobody', async () => {
  expect(await LeagueService.isLeagueCommissioner('L', 'boss', { draftId: 'd', settings: { commissionerId: 'boss' } })).toBe(true)
  expect(db.reads).toEqual([])
  expect(await LeagueService.isLeagueCommissioner('L', 'host', { draftId: 'd', settings: {} })).toBe(true)
  expect(await LeagueService.isLeagueCommissioner('L', 'someone', { draftId: 'd', settings: {} })).toBe(false)
  expect(db.reads).toEqual(['drafts', 'drafts'])
})

it('reads statuses for the picks it is given, under the team that holds them now', async () => {
  expect(await MatchKOService.getTeamPokemonStatuses('a', 'L', ['p1'])).toMatchObject([{ pickId: 'p1', teamId: 'a', totalKos: 2 }])
  expect(await MatchKOService.getTeamPokemonStatuses('a', 'L', [])).toEqual([])
  expect(db.reads).toEqual(['team_pokemon_status'])
})

it('the kill leaders wait until the card is near the screen', async () => {
  let arrive = (_: { isIntersecting: boolean }[]) => {}
  vi.stubGlobal('IntersectionObserver', class { constructor(seen: typeof arrive) { arrive = seen } observe() {} disconnect() {} })
  render(<KillLeadersCard leagueId="L" teams={[]} />)
  act(() => arrive([{ isIntersecting: false }]))
  expect(getLeaguePokemonStats).not.toHaveBeenCalled()
  act(() => arrive([{ isIntersecting: true }]))
  await waitFor(() => expect(getLeaguePokemonStats).toHaveBeenCalledOnce())
})

it('the rules shown before the reader has loaded are the ones it gives for no settings', () => {
  expect(LEAGUE_RULES_OFF).toEqual(readLeagueRules({}))
})

it('reads the statuses of both teams at once', async () => {
  db.tables.team_pokemon_status.push({ id: 'y', pick_id: 'p2', league_id: 'L', team_id: 'b', status: 'dead', total_kos: 0 })
  expect((await MatchKOService.getPickStatuses('L', ['p1', 'p2'])).map(s => [s.pickId, s.status])).toEqual([['p1', 'alive'], ['p2', 'dead']])
  expect(await MatchKOService.getPickStatuses('L', [])).toEqual([])
  expect(db.reads).toEqual(['team_pokemon_status'])
})

it('counts the faints of a roster in this league only, in one read', async () => {
  const faint = (pick_id: string, league: string, ko_count = 1) => ({ pick_id, ko_count, 'matches.league_id': league })
  db.tables.match_pokemon_kos = [faint('p1', 'L', 2), faint('p1', 'L'), faint('p1', 'knockout'), faint('other', 'L')]
  expect([...await MatchKOService.getDeathCounts('L', ['p1', 'p2'])]).toEqual([['p1', 3]])
  expect((await MatchKOService.getDeathCounts('L', [])).size).toBe(0)
  expect(db.reads).toEqual(['match_pokemon_kos'])
})
