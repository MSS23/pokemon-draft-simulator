import { it, vi, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TeamBrings } from '@/components/league/TeamBrings'
import { LeagueService } from '@/lib/league-service'

const HOME = '11111111-1111-4111-8111-111111111111'
const AWAY = '22222222-2222-4222-8222-222222222222'
const MATCH = '33333333-3333-4333-8333-333333333333'

const tables: Record<string, unknown> = {}

vi.mock('@/lib/supabase', () => ({
  supabase: { from: (table: string) => {
    const result = { data: tables[table] ?? [], error: null }
    const q = {
      select() { return q },
      eq() { return q },
      in: () => Promise.resolve(result),
      or: () => Promise.resolve(result),
      maybeSingle: () => Promise.resolve({ data: tables[table] ?? null, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve(result).then(done),
    }
    return q
  } },
}))

const picks = [{ id: 'a', pokemonName: 'Heatran', pokemonId: '485' }, { id: 'b', pokemonName: 'Scrafty', pokemonId: '560' }]
const fixtures = [{ matchId: MATCH, opponentId: HOME, opponentName: 'Home', weekNumber: 1 }]
const completed = (notes: unknown) => [{ id: MATCH, league_id: 'l', week_number: 1, status: 'completed', home_team_id: HOME, away_team_id: AWAY, notes: notes ? JSON.stringify(notes) : null }]

it('separates confirmed series appearances (seen scoring or fainting) from personal game notes', async () => {
  tables.matches = completed(null)
  tables.match_pokemon_kos = []
  tables.leagues = { settings: { seriesTotals: { [MATCH]: { a: [0, 1], b: [0, 0] } } } }
  tables.picks = [{ id: 'a', team_id: AWAY, pokemon_name: 'Heatran', pokemon_id: '485' }, { id: 'b', team_id: AWAY, pokemon_name: 'Scrafty', pokemon_id: '560' }]
  const key = `prep:l:u:games:${HOME}:${AWAY}:${MATCH}`
  localStorage.setItem(key, JSON.stringify({ format: 1, games: [
    { theirs: { b: { role: 'lead' } } }, { theirs: { a: { role: 'back' } } }
  ] }))
  try {
    render(<TeamBrings userId="u" teamId={AWAY} leagueId="l" fixtures={fixtures} picks={picks} />)
    await screen.findByText('Heatran')
    expect(screen.queryByText('Scrafty')).toBeNull()
    screen.getByText('Seen scoring or fainting across the series')
    expect(screen.getAllByRole('option')).toHaveLength(2)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    screen.getByText('Scrafty')
    screen.getByText('Lead')
    expect(screen.queryByText('Heatran')).toBeNull()
  } finally {
    localStorage.removeItem(key)
  }
})

it('shows the bring list from a match report, including a Pokemon that never scored or fainted', async () => {
  tables.matches = completed({ submissions: { home: { report: {
    games: [{ gameNumber: 1, winner: 'home', brought: { home: ['h1'], away: ['a', 'b'] }, leads: { home: ['h1'], away: ['b'] }, events: [{ victim: 'a', victimTeam: 'away', killer: 'h1', credit: 'direct' }] }],
    gameKOs: {},
  } } } })
  tables.match_pokemon_kos = []
  tables.leagues = { settings: {} }
  render(<TeamBrings userId={null} teamId={AWAY} leagueId="l" fixtures={fixtures} picks={picks} />)
  await screen.findByText('Scrafty')
  screen.getByText('Heatran')
  screen.getByText('Lead')
  screen.getByText('Brought, from the match report')
  screen.getByText('Week 1 vs Home · Game 1')
})

it('keeps the viewer\'s own game notes and warns when the match reports cannot be read', async () => {
  const key = `prep:l:u:games:${HOME}:${AWAY}:${MATCH}`
  localStorage.setItem(key, JSON.stringify({ format: 1, games: [{ theirs: { b: { role: 'lead' } } }] }))
  const failed = vi.spyOn(LeagueService, 'getTeamScoutingData').mockRejectedValue(new Error('offline'))
  try {
    render(<TeamBrings userId="u" teamId={AWAY} leagueId="l" fixtures={fixtures} picks={picks} />)
    await screen.findByText('Scrafty')
    screen.getByText('Your game notes')
    expect(screen.getByRole('status').textContent).toMatch(/could not be loaded, so only your own game notes/)
    expect(screen.queryByText('No confirmed brings available.')).toBeNull()
  } finally {
    failed.mockRestore()
    localStorage.removeItem(key)
  }
})
