/** A Pokemon dropped in free agency keeps its name on the results, score, match and stats pages (migration 069). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ComponentType } from 'react'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[] | undefined> }))
vi.mock('@/lib/supabase', () => {
  const channel: object = { on: () => channel, subscribe: () => channel, unsubscribe: () => {} }
  return { supabase: { channel: () => channel, removeChannel: () => {}, from: (table: string) => {
    const tests: ((r: Row) => boolean)[] = []
    const q: Row = {}
    for (const m of ['select', 'order', 'limit', 'or', 'not']) q[m] = () => q
    q.eq = (c: string, v: unknown) => { tests.push(r => r[c] === v); return q }
    q.in = (c: string, v: unknown[]) => { tests.push(r => v.includes(r[c])); return q }
    const result = (single: boolean) => {
      const rows = db.tables[table]?.filter(r => tests.every(t => t(r)))
      return rows ? { data: single ? rows[0] ?? null : rows, error: null } : { data: null, error: { code: 'PGRST205', message: 'no table' } }
    }
    q.single = q.maybeSingle = async () => result(true)
    q.then = (done: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result(false)).then(done, fail)
    return q
  } } }
})
const nav = vi.hoisted(() => ({ params: { id: 'L', matchId: 'm1' }, router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }, auth: { user: { id: 'user_a' }, loading: false } }))
vi.mock('next/navigation', () => ({ useParams: () => nav.params, useRouter: () => nav.router, usePathname: () => '/league/L', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => nav.auth }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: async () => ({ userId: 'user_a' }) } }))
vi.mock('@/lib/league-service', () => ({
  mapTeamRowFull: (row: unknown) => row,
  LeagueService: {
    getLeague: async () => ({ id: 'L', name: 'Cup', draftId: 'd', currentWeek: 1, settings: {}, teams: [{ id: 'A', name: 'Ash', ownerId: 'user_a', draftOrder: 1 }, { id: 'B', name: 'Brock', ownerId: 'user_b', draftOrder: 2 }] }),
    getStandings: async () => [], isLeagueCommissioner: async () => false, addGameWins: async (rows: unknown) => rows,
    getLeagueScoutingData: async () => ({ // it names dropped Pokemon: tests/dropped-picks.test.ts
      matches: db.tables.matches, legacy: new Map([['m1', { A: { g: { k: 1, d: 0 } }, B: { b: { k: 0, d: 1 } } }]]),
      picks: new Map([['g', { name: 'garchomp', pokemonId: '445' }], ['b', { name: 'bulbasaur', pokemonId: '1' }]]),
    }),
    getTeamScoutingData: async () => ({ legacy: new Map(), picks: new Map(), matches: [] }),
  },
}))
const stats = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: {
  getLeaguePokemonStats: async () => stats.rows, getHeadToHeadRecord: async () => null, getTeamForm: async () => null,
} }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/components/league/VsBanner', () => ({ VsBanner: () => <p>banner</p> }))
vi.mock('@/components/league/MatchHistory', () => ({ MatchHistory: () => null }))
vi.mock('@/components/league/ScoutingHighlights', () => ({ ScoutingHighlights: () => null }))
vi.mock('@/components/league/WeeklyHighlights', () => ({ WeeklyHighlights: () => null }))
vi.mock('@/components/league/RescheduleProposals', () => ({ RescheduleProposals: () => null }))
vi.mock('@/components/league/ShareCard', () => ({ ShareCard: () => null }))
vi.mock('@/components/league/MatchRecorderModal', () => ({ MatchRecorderModal: () => null }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => true }))

import MatchupPage from '@/app/league/[id]/matchup/[matchId]/page'
import ScorePage from '@/app/league/[id]/matchup/[matchId]/score/page'
import StatsPage from '@/app/league/[id]/stats/page'
import WeeklyResultsPage from '@/app/league/[id]/weekly-results/page'

const mon = (id: string, team_id: string, pokemon_id: string, pokemon_name: string): Row => ({ id, team_id, draft_id: 'd', pokemon_id, pokemon_name, cost: 1, teams: null })
const team = (id: string, name: string, owner: string) => ({ id, name, owner_id: owner, ownerId: owner })
const ko = (over: Row): Row => ({ id: 'k1', match_id: 'm1', game_number: 1, turn_number: 1, ko_count: 1, pick_id: 'b', team_id: 'B', pokemon_id: '1', pokemon_name: 'bulbasaur', scorer_pick_id: 'g', scorer_team_id: 'A', recorded_by: null, created_at: 'x', ...over })

/** Garchomp (A) knocked out Bulbasaur (B). `dropped`: both left their team afterwards. */
function database(dropped: boolean) {
  const mons = [mon('g', 'A', '445', 'garchomp'), mon('b', 'B', '1', 'bulbasaur')]
  db.tables = {
    matches: [{ id: 'm1', league_id: 'L', week_number: 1, match_number: 1, home_team_id: 'A', away_team_id: 'B', home_team: team('A', 'Ash', 'user_a'), away_team: team('B', 'Brock', 'user_b'),
      status: 'completed', home_score: 1, away_score: 0, winner_team_id: 'A', battle_format: 'best_of_3', notes: null }],
    teams: [team('A', 'Ash', 'user_a'), team('B', 'Brock', 'user_b')],
    match_games: [], team_pokemon_status: [], drafts: [], leagues: [],
    picks: dropped ? [] : mons,
    dropped_picks: dropped ? mons : undefined,
    match_pokemon_kos: [dropped ? ko({ pick_id: null, dropped_pick_id: 'b', pokemon_name: null, scorer_pick_id: null, dropped_scorer_pick_id: 'g' }) : ko({})],
  }
}
const show = (Page: ComponentType) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>)

class NearAtOnce {
  constructor(private seen: (entries: object[]) => void) {}
  observe(target: Element) { this.seen([{ isIntersecting: true, target }]) }
  unobserve() {}
  disconnect() {}
}
// happy-dom's IntersectionObserver never reports anything; this one says every card is near the screen.
beforeEach(() => { database(false); vi.stubGlobal('IntersectionObserver', NearAtOnce) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const KO_LISTS: [string, ComponentType][] = [['matchup', MatchupPage], ['score', ScorePage]]
for (const [state, dropped] of [['before 069, on the roster', false], ['after 069, dropped', true]] as const) {
  it.each(KO_LISTS)(`%s page names both Pokemon of a KO (${state})`, async (_, Page) => {
    database(dropped)
    show(Page)
    const line = (await screen.findByText("KO'd")).closest('li')
    expect(line).toHaveTextContent("1.GarchompKO'dBulbasaur")
  }, 20_000)

}

it('weekly results show each Pokemon of a match with its team, from the match reports', async () => {
  show(WeeklyResultsPage)
  for (const [name, coach, kd] of [['Garchomp', 'Ash', '1/0'], ['Bulbasaur', 'Brock', '0/1']]) {
    fireEvent.click((await screen.findAllByText(coach))[0])
    expect((await screen.findByText(name)).closest('li')).toHaveTextContent(`${name}${kd}`)
  }
}, 20_000)

it.each(KO_LISTS)('%s page: a scorer dropped before 069 has lost its name, and the line says so instead of a dash', async (_, Page) => {
  db.tables.match_pokemon_kos = [ko({ scorer_pick_id: null })]
  show(Page)
  expect((await screen.findByText("KO'd")).closest('li')).toHaveTextContent("1.Dropped PokémonKO'dBulbasaur")
}, 20_000)

it.each(KO_LISTS)('%s page prints recorder totals as totals, and counts every KO in them', async (_, Page) => {
  db.tables.match_pokemon_kos = [
    ko({ pick_id: null, team_id: 'A', pokemon_id: '445', pokemon_name: 'garchomp', ko_count: 3 }),
    ko({ id: 'k2', scorer_pick_id: null, scorer_team_id: null }),
  ]
  show(Page)
  const lineOf = async (text: RegExp) => (await screen.findByText(text)).closest('li')
  expect(await lineOf(/: 3 KOs/)).toHaveTextContent('1.Garchomp: 3 KOs')
  expect(await lineOf(/: 1 faint/)).toHaveTextContent('2.Bulbasaur: 1 faint')
  expect(screen.queryByText("KO'd")).toBeNull()
  expect(screen.getByText(/Live tally: Ash 3 — 0 Brock|You: 3 · Opponent: 0/)).toBeInTheDocument()
}, 20_000)

it('league stats label a dropped Pokemon instead of showing its status', async () => {
  const row = { pickId: 'g', pokemonId: '445', pokemonName: 'garchomp', teamId: 'A', teamName: 'Ash', cost: 1, matchesPlayed: 1, matchesWon: 1, matchesLost: 0, totalKOs: 3, totalDeaths: 0, kdRatio: 3, winRate: 1, status: 'alive' }
  stats.rows = [{ ...row, dropped: true }, { ...row, pickId: 'b', pokemonId: '1', pokemonName: 'bulbasaur' }]
  show(StatsPage)
  const rowOf = async (name: string) => (await screen.findAllByText(name)).map(n => n.closest('tr')).find(Boolean)
  expect(await rowOf('Garchomp')).toHaveTextContent('No longer on this team')
  expect(await rowOf('Bulbasaur')).not.toHaveTextContent('No longer on this team')
}, 20_000)
