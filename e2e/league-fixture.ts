import type { Page } from '@playwright/test'
import { buildSubmittedReport, emptyGame, type ReportGame } from '../src/lib/match-report'
import { SIGNED_IN_USER } from './gate-page'

// One small league answered in the browser for the gate's placeholder Supabase host, so a league page
// renders without a database or a login. The viewer is a guest who owns the first team, or with
// `signedIn` the user of stubClerk (gate-page.ts).
export const LEAGUE_ID = '11111111-1111-4111-8111-111111111111'
const DRAFT_ID = '99999999-9999-4999-8999-999999999999'
const VIEWER = 'guest-gate'
const AT = '2026-12-01T12:00:00Z'
const teamId = (index: number) => `33333333-3333-4333-8333-00000000000${index}`
/** The viewer's team. */
export const MY_TEAM = teamId(0)

// 10 to 12 each, the size of a real draft league roster.
const ROSTERS: [team: string, roster: [id: string, name: string][]][] = [
  ['Lagoon Lancers', [['445', 'Garchomp'], ['700', 'Sylveon'], ['94', 'Gengar'], ['727', 'Incineroar'], ['350', 'Milotic'], ['547', 'Whimsicott'], ['212', 'Scizor'], ['479', 'Rotom'], ['324', 'Torkoal'], ['80', 'Slowbro']]],
  ['Ember Knights', [['6', 'Charizard'], ['3', 'Venusaur'], ['983', 'Kingambit'], ['149', 'Dragonite'], ['10009', 'Rotom-Wash'], ['858', 'Hatterene'], ['59', 'Arcanine'], ['134', 'Vaporeon'], ['448', 'Lucario'], ['471', 'Glaceon'], ['10034', 'Charizard-Mega-X']]],
  ['Moss Giants', [['248', 'Tyranitar'], ['530', 'Excadrill'], ['130', 'Gyarados'], ['1013', 'Sinistcha'], ['823', 'Corviknight'], ['197', 'Umbreon'], ['36', 'Clefable'], ['127', 'Pinsir'], ['143', 'Snorlax'], ['308', 'Medicham'], ['478', 'Froslass'], ['635', 'Hydreigon']]],
  ['Volt Riders', [['279', 'Pelipper'], ['1018', 'Archaludon'], ['26', 'Raichu'], ['681', 'Aegislash'], ['376', 'Metagross'], ['248', 'Tyranitar'], ['115', 'Kangaskhan'], ['181', 'Ampharos'], ['652', 'Chesnaught'], ['660', 'Diggersby']]],
]
export const ROSTER_SIZES = ROSTERS.map(([, roster]) => roster.length)
const teams = ROSTERS.map(([name], i) => ({
  id: teamId(i), draft_id: DRAFT_ID, name, owner_id: i === 0 ? VIEWER : `owner-${i}`,
  budget_remaining: 20, draft_order: i + 1, created_at: AT, updated_at: AT,
}))
const picks = ROSTERS.flatMap(([teamName, roster], t) => roster.map(([pokemonId, name], i) => ({
  teams: { name: teamName },
  id: `pick-${t}-${i}`, draft_id: DRAFT_ID, team_id: teamId(t), pokemon_id: pokemonId, pokemon_name: name,
  // 124, 149, 153 and 130 points: not the draft order and not the table.
  cost: 10 + ((t * 3 + i) % 7), tier_name: null, round: i + 1, pick_order: i * 4 + t + 1, created_at: AT,
})))

// Six weeks: 1 to 3 are played (the home team won 2-1), week 4 is next and the viewer meets Ember Knights.
const ROUNDS = [[[1, 0], [3, 2]], [[0, 2], [1, 3]], [[0, 3], [2, 1]], [[0, 1], [2, 3]], [[2, 0], [3, 1]], [[3, 0], [1, 2]]]
/** The home coach's report of a 2-1: four brought and two leading in each game. */
function report(home: number, away: number) {
  const side = (t: number) => [0, 1, 2, 3].map((i) => `pick-${t}-${i}`)
  const roster = (t: number) => picks.filter((p) => p.team_id === teamId(t)).map((p) => ({ pickId: p.id, pokemonId: p.pokemon_id, name: p.pokemon_name }))
  const games = (['home', 'away', 'home'] as const).map((winner, g): ReportGame => ({
    ...emptyGame(g + 1), winner,
    brought: { home: side(home), away: side(away) },
    leads: { home: side(home).slice(0, 2), away: side(away).slice(0, 2) },
    events: side(winner === 'home' ? away : home).map((victim, i) => ({
      victim, victimTeam: winner === 'home' ? 'away' : 'home', killer: side(winner === 'home' ? home : away)[i % 3], credit: 'direct',
    })),
  }))
  return { homeScore: 8, awayScore: 4, winner: 'home', report: buildSubmittedReport(games, { home: roster(home), away: roster(away) }) }
}
const matches = ROUNDS.flatMap((round, w) => round.map(([home, away], m) => {
  const played = w < 3
  return {
    id: matchId(w + 1, m), league_id: LEAGUE_ID, week_number: w + 1, match_number: m + 1,
    home_team_id: teamId(home), away_team_id: teamId(away), home_team: teams[home], away_team: teams[away],
    scheduled_date: null, status: played ? 'completed' : 'scheduled', battle_format: 'best_of_3',
    home_score: played ? 8 : 0, away_score: played ? 4 : 0, winner_team_id: played ? teamId(home) : null,
    notes: played ? JSON.stringify({ reportedSeries: [2, 1], submissions: { home: report(home, away) } }) : null,
    youtube_url: null, created_at: AT, updated_at: AT, completed_at: played ? AT : null,
  }
}))
function matchId(week: number, index: number) { return `22222222-2222-4222-8222-0000000000${week}${index}` }
/** The viewer's next match (week 4) and a finished one (week 2). */
export const NEXT_MATCH = matchId(4, 0)
export const PLAYED_MATCH = matchId(2, 0)

const standings = teams.map((team) => {
  const played = matches.filter((m) => m.status === 'completed' && [m.home_team_id, m.away_team_id].includes(team.id))
  const wins = played.filter((m) => m.winner_team_id === team.id).length
  const points_for = wins * 8 + (played.length - wins) * 4
  const points_against = wins * 4 + (played.length - wins) * 8
  return { id: `standing-${team.id}`, league_id: LEAGUE_ID, team_id: team.id, team, wins, losses: played.length - wins, draws: 0, points_for, points_against, point_differential: points_for - points_against, current_streak: null, updated_at: AT }
}).sort((a, b) => b.wins - a.wins).map((row, i) => ({ ...row, rank: i + 1 }))

const league = {
  id: LEAGUE_ID, draft_id: DRAFT_ID, name: 'Gate League', league_type: 'single', season_number: 1, status: 'active',
  start_date: AT, end_date: null, current_week: 4, total_weeks: 6, created_at: AT, updated_at: AT,
  settings: { commissionerId: 'owner-1', enableTrades: true, weeklyTradeDeadline: false },
  league_teams: teams.map((team) => ({ team })),
}
/** The rows every league page reads. */
export const tables: Record<string, object[]> = {
  teams,
  picks,
  matches,
  standings,
  drafts: [{ id: DRAFT_ID, settings: { maxPokemonPerTeam: 12 }, host_id: 'owner-1' }],
  leagues: [league],
  // `leagues` and 'teams.owner_id' are what the sidebar asks for: the leagues of the teams an account owns.
  league_teams: teams.map((team) => ({ league_id: LEAGUE_ID, team_id: team.id, team, league, leagues: league, 'teams.owner_id': team.owner_id })),
  // Three incoming offers: cards, tags and Accept buttons to scroll under the bar.
  trades: [1, 2, 3].map((t) => ({
    id: `trade-${t}`, league_id: LEAGUE_ID, week_number: 4, team_a_id: teamId(t), team_b_id: MY_TEAM,
    team_a_gives: [`pick-${t}-0`], team_b_gives: [`pick-0-${t - 1}`], status: 'proposed', proposed_by: `owner-${t}`, proposed_at: AT,
  })),
}

/** `eq`, `lt`, `in`, and `or` / `and` groups of `eq`, on columns the rows have; `order` by one column and `limit`. Other filters are ignored. */
function select(rows: object[], params: URLSearchParams) {
  const get = (row: object, column: string) => (row as Record<string, unknown>)[column]
  const passes = (row: object, column: string, filter: string): boolean => {
    if (column === 'or' || column === 'and') {
      const parts = (filter.slice(1, -1).match(/(?:and|or)\([^()]*\)|[^,]+/g) ?? []).map((part) => {
        const [, name, rest] = /^(and|or)(\(.*\))$/.exec(part) ?? /^([^.]+)\.(.*)$/.exec(part)!
        return passes(row, name, rest)
      })
      return column === 'or' ? parts.some(Boolean) : parts.every(Boolean)
    }
    const value = get(row, column)
    if (value === undefined) return true
    if (filter.startsWith('eq.')) return String(value) === filter.slice(3)
    if (filter.startsWith('lt.')) return Number(value) < Number(filter.slice(3))
    if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').map((v) => v.replace(/"/g, '')).includes(String(value))
    return true
  }
  const found = rows.filter((row) => [...params].every(([column, filter]) => passes(row, column, filter)))
  const [column, direction] = params.get('order')?.split(',')[0].split('.') ?? []
  if (column && found.every((row) => typeof get(row, column) === 'number')) {
    found.sort((a, b) => (Number(get(a, column)) - Number(get(b, column))) * (direction === 'desc' ? -1 : 1))
  }
  return found.slice(0, Number(params.get('limit') ?? found.length))
}

/** Call after blockRemote: the route added last wins. */
export async function mockLeague(page: Page, { commissioner = false, signedIn = false, currentWeek = league.current_week, rows: own = {} }: {
  commissioner?: boolean; signedIn?: boolean; currentWeek?: number
  /** Other rows for a table. */
  rows?: Record<string, object[]>
} = {}) {
  await page.addInitScript((userId) => {
    localStorage.setItem('tour:completed', '1')
    localStorage.setItem('pokemon-draft-user-session', JSON.stringify({ userId, displayName: 'Gate', createdAt: '', lastActivity: '', isAuthenticated: false }))
  }, VIEWER)
  await page.route('http://127.0.0.1:9/rest/v1/**', (route) => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (!['GET', 'HEAD'].includes(request.method())) return route.abort()
    const url = new URL(request.url())
    const table = url.pathname.split('/').pop()!
    const all = own[table] ?? (table === 'leagues'
      ? [{ ...league, current_week: currentWeek, settings: { ...league.settings, ...(commissioner && { commissionerId: VIEWER }) } }]
      : tables[table] ?? [])
    const rows = select(signedIn ? JSON.parse(JSON.stringify(all).replaceAll(VIEWER, SIGNED_IN_USER)) : all, url.searchParams)
    // .single() asks for one object instead of a list.
    const single = request.headers().accept?.includes('vnd.pgrst.object')
    return route.fulfill({ headers, json: single ? rows[0] ?? null : rows })
  })
}
