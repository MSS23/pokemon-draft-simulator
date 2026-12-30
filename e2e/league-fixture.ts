import type { Page } from '@playwright/test'

// One small league answered in the browser for the gate's placeholder Supabase host, so a league page
// renders without a database or a login. The viewer is a guest who owns the first team.
export const LEAGUE_ID = '11111111-1111-4111-8111-111111111111'
const DRAFT_ID = '99999999-9999-4999-8999-999999999999'
const VIEWER = 'guest-gate'
const AT = '2026-12-01T12:00:00Z'

const teams = ['Lagoon Lancers', 'Ember Knights', 'Moss Giants', 'Volt Riders'].map((name, i) => ({
  id: `team-${i}`, draft_id: DRAFT_ID, name, owner_id: i === 0 ? VIEWER : `owner-${i}`,
  budget_remaining: 20, draft_order: i + 1, created_at: AT, updated_at: AT,
}))
const picks = teams.flatMap((team, t) => ['Garchomp', 'Sylveon', 'Gengar'].map((name, i) => ({
  id: `pick-${t}-${i}`, draft_id: DRAFT_ID, team_id: team.id, pokemon_id: ['445', '700', '94'][i], pokemon_name: name,
  cost: 10, tier_name: null, round: i + 1, pick_order: i * 4 + t + 1, created_at: AT,
})))
const tables: Record<string, object[]> = {
  teams,
  picks,
  drafts: [{ id: DRAFT_ID, settings: { maxPokemonPerTeam: 8 }, host_id: 'owner-1' }],
  leagues: [{
    id: LEAGUE_ID, draft_id: DRAFT_ID, name: 'Gate League', league_type: 'single', season_number: 1, status: 'active',
    start_date: AT, end_date: null, current_week: 4, total_weeks: 6, created_at: AT, updated_at: AT,
    settings: { commissionerId: 'owner-1', enableTrades: true, weeklyTradeDeadline: false },
    league_teams: teams.map((team) => ({ team })),
  }],
  // Three incoming offers: cards, tags and Accept buttons to scroll under the bar.
  trades: [1, 2, 3].map((t) => ({
    id: `trade-${t}`, league_id: LEAGUE_ID, week_number: 4, team_a_id: `team-${t}`, team_b_id: 'team-0',
    team_a_gives: [`pick-${t}-0`], team_b_gives: [`pick-0-${t - 1}`], status: 'proposed', proposed_by: `owner-${t}`, proposed_at: AT,
  })),
}

/** Call after blockRemote: the route added last wins. */
export async function mockLeague(page: Page) {
  await page.addInitScript((userId) => {
    localStorage.setItem('tour:completed', '1')
    localStorage.setItem('pokemon-draft-user-session', JSON.stringify({ userId, displayName: 'Gate', createdAt: '', lastActivity: '', isAuthenticated: false }))
  }, VIEWER)
  await page.route('http://127.0.0.1:9/rest/v1/**', (route) => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (!['GET', 'HEAD'].includes(request.method())) return route.abort()
    const rows = tables[new URL(request.url()).pathname.split('/').pop()!] ?? []
    // .single() asks for one object instead of a list.
    const single = request.headers().accept?.includes('vnd.pgrst.object')
    return route.fulfill({ headers, json: single ? rows[0] : rows })
  })
}
