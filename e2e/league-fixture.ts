import type { Page } from '@playwright/test'

// One small league answered in the browser for the gate's placeholder Supabase host, so a league page
// renders without a database or a login. The viewer is a guest who owns the first team.
export const LEAGUE_ID = '11111111-1111-4111-8111-111111111111'
const DRAFT_ID = '99999999-9999-4999-8999-999999999999'
const VIEWER = 'guest-gate'
const AT = '2026-12-01T12:00:00Z'

const ROSTERS: [team: string, roster: [id: string, name: string][]][] = [
  ['Lagoon Lancers', [['445', 'Garchomp'], ['700', 'Sylveon'], ['94', 'Gengar'], ['727', 'Incineroar'], ['350', 'Milotic'], ['547', 'Whimsicott']]],
  ['Ember Knights', [['6', 'Charizard'], ['3', 'Venusaur'], ['983', 'Kingambit'], ['149', 'Dragonite'], ['10009', 'Rotom-Wash'], ['858', 'Hatterene']]],
  ['Moss Giants', [['248', 'Tyranitar'], ['530', 'Excadrill'], ['130', 'Gyarados'], ['1013', 'Sinistcha'], ['823', 'Corviknight'], ['197', 'Umbreon']]],
  ['Volt Riders', [['279', 'Pelipper'], ['1018', 'Archaludon'], ['26', 'Raichu'], ['681', 'Aegislash'], ['376', 'Metagross'], ['248', 'Tyranitar']]],
]
const teams = ROSTERS.map(([name], i) => ({
  id: `team-${i}`, draft_id: DRAFT_ID, name, owner_id: i === 0 ? VIEWER : `owner-${i}`,
  budget_remaining: 20, draft_order: i + 1, created_at: AT, updated_at: AT,
}))
const picks = ROSTERS.flatMap(([teamName, roster], t) => roster.map(([pokemonId, name], i) => ({
  teams: { name: teamName },
  id: `pick-${t}-${i}`, draft_id: DRAFT_ID, team_id: `team-${t}`, pokemon_id: pokemonId, pokemon_name: name,
  cost: 10, tier_name: null, round: i + 1, pick_order: i * 4 + t + 1, created_at: AT,
})))

// Six weeks: 1 to 3 are played (the home team won 2-1), week 4 is next and the viewer meets Ember Knights.
const ROUNDS = [[[1, 0], [3, 2]], [[0, 2], [1, 3]], [[0, 3], [2, 1]], [[0, 1], [2, 3]], [[2, 0], [3, 1]], [[3, 0], [1, 2]]]
const matches = ROUNDS.flatMap((round, w) => round.map(([home, away], m) => {
  const played = w < 3
  return {
    id: matchId(w + 1, m), league_id: LEAGUE_ID, week_number: w + 1, match_number: m + 1,
    home_team_id: `team-${home}`, away_team_id: `team-${away}`, home_team: teams[home], away_team: teams[away],
    scheduled_date: null, status: played ? 'completed' : 'scheduled', battle_format: 'best_of_3',
    home_score: played ? 10 : 0, away_score: played ? 7 : 0, winner_team_id: played ? `team-${home}` : null,
    notes: played ? JSON.stringify({ reportedSeries: [2, 1] }) : null,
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
  const points_for = wins * 10 + (played.length - wins) * 7
  const points_against = wins * 7 + (played.length - wins) * 10
  return { id: `standing-${team.id}`, league_id: LEAGUE_ID, team_id: team.id, team, wins, losses: played.length - wins, draws: 0, points_for, points_against, point_differential: points_for - points_against, current_streak: null, updated_at: AT }
}).sort((a, b) => b.wins - a.wins).map((row, i) => ({ ...row, rank: i + 1 }))

const league = {
  id: LEAGUE_ID, draft_id: DRAFT_ID, name: 'Gate League', league_type: 'single', season_number: 1, status: 'active',
  start_date: AT, end_date: null, current_week: 4, total_weeks: 6, created_at: AT, updated_at: AT,
  settings: { commissionerId: 'owner-1', enableTrades: true, weeklyTradeDeadline: false },
  league_teams: teams.map((team) => ({ team })),
}
const tables: Record<string, object[]> = {
  teams,
  picks,
  matches,
  standings,
  drafts: [{ id: DRAFT_ID, settings: { maxPokemonPerTeam: 8 }, host_id: 'owner-1' }],
  leagues: [league],
  league_teams: teams.map((team) => ({ league_id: LEAGUE_ID, team_id: team.id, team, league })),
  // Three incoming offers: cards, tags and Accept buttons to scroll under the bar.
  trades: [1, 2, 3].map((t) => ({
    id: `trade-${t}`, league_id: LEAGUE_ID, week_number: 4, team_a_id: `team-${t}`, team_b_id: 'team-0',
    team_a_gives: [`pick-${t}-0`], team_b_gives: [`pick-0-${t - 1}`], status: 'proposed', proposed_by: `owner-${t}`, proposed_at: AT,
  })),
}

/** `column=eq.value` and `column=in.(a,b)` on columns the rows have; every other filter is ignored. */
function select(rows: object[], params: URLSearchParams) {
  return rows.filter((row) => [...params].every(([column, filter]) => {
    const value = (row as Record<string, unknown>)[column]
    if (value === undefined) return true
    if (filter.startsWith('eq.')) return String(value) === filter.slice(3)
    if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').map((v) => v.replace(/"/g, '')).includes(String(value))
    return true
  }))
}

/** Call after blockRemote: the route added last wins. */
export async function mockLeague(page: Page, { commissioner = false } = {}) {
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
    const all = commissioner && table === 'leagues' ? [{ ...league, settings: { ...league.settings, commissionerId: VIEWER } }] : tables[table] ?? []
    const rows = select(all, url.searchParams)
    // .single() asks for one object instead of a list.
    const single = request.headers().accept?.includes('vnd.pgrst.object')
    return route.fulfill({ headers, json: single ? rows[0] ?? null : rows })
  })
}
