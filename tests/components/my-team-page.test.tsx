/** My team: my own roster shows items and note marks from my private prep; nobody else sees either. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const viewer = vi.hoisted(() => ({ id: 'user_a' }))
const read = vi.hoisted(() => ({ error: null as null | { code: string; message: string } }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L', teamId: 't1' }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => viewerAuth() }))
const viewerAuth = vi.hoisted(() => {
  const users = new Map<string, { user: { id: string } }>()
  // One object per user, as the real context gives: a new one each render would reload the page for ever.
  return () => users.get(viewer.id) ?? users.set(viewer.id, { user: { id: viewer.id } }).get(viewer.id)!
})
vi.mock('@/hooks/useViewerId', () => ({ useViewerId: () => viewer.id }))
vi.mock('@/lib/supabase', () => {
  const tables: Record<string, Record<string, unknown>[]> = {
    teams: [{ id: 't1', draftId: 'd', name: 'Ash', ownerId: 'user_a' }, { id: 't2', draftId: 'd', name: 'Brock', ownerId: 'user_b' }],
    picks: ['garchomp', 'incineroar', 'milotic'].map((name, i) => ({ id: `p${i}`, draft_id: 'd', team_id: 't1', pokemon_id: String(i + 1), pokemon_name: name, cost: 10 + i, tier_name: null, round: i + 1, pick_order: i + 1 })),
    matches: [[2, 'scheduled'], [1, 'completed']].map(([week_number, status]) => ({ id: `m${week_number}`, week_number, status, home_team_id: 't1', away_team_id: 't2', winner_team_id: null, notes: null })),
  }
  const query = (rows: Record<string, unknown>[]): object => ({
    eq: () => query(rows), or: () => query(rows), in: () => query(rows), order: () => query(rows),
    single: async () => (read.error ? { data: null, error: read.error } : { data: rows[0], error: null }),
    then: (done: (r: object) => void) => Promise.resolve({ data: rows, error: null }).then(done),
  })
  return { supabase: { from: (table: string) => ({ select: () => query(tables[table] ?? []) }) } }
})
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeague: async () => null, addGameWins: async (rows: unknown) => rows }, mapTeamRowFull: (row: unknown) => row }))
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: {
  getAdvancedTeamStats: async () => ({ wins: 1, losses: 0, draws: 0, activePokemon: 3, faintedPokemon: 0, deadPokemon: 0,
    ...Object.fromEntries(['matchesPlayed', 'totalPointsFor', 'avgPointsFor', 'totalKOsGiven', 'avgKOsGiven', 'offensiveRating', 'totalPointsAgainst', 'avgPointsAgainst', 'totalKOsTaken', 'avgKOsTaken',
      'defensiveRating', 'pointDifferential', 'avgPointDifferential', 'pythagoreanExpectation', 'healthyRosterPercentage'].map(key => [key, 0])) }), getTeamForm: async () => null,
} }))
vi.mock('@/lib/match-ko-service', () => ({ MatchKOService: { getTeamPokemonStatuses: async () => [{ pickId: 'p0', totalKos: 3, matchesPlayed: 1 }], getDeathCounts: async () => new Map([['p0', 1]]) } }))
vi.mock('@/lib/ai-access-control', () => ({ AIAccessControl: { getLeagueAccessInfo: async () => ({ canAnalyzeTeams: false }) } }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: undefined }) }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => true }))
vi.mock('@/components/league/TeraCaptainsCard', () => ({ TeraCaptainsCard: () => null }))
vi.mock('@/components/league/TeamBrings', () => ({ TeamBrings: () => null }))
vi.mock('@/components/league/TeamIdentityModal', () => ({ TeamIdentityModal: () => null }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

import TeamDetailPage from '@/app/league/[id]/team/[teamId]/page'
import { matchupNotesKey } from '@/lib/prep/matchup-doc'

const store = 'prep:L:user_a'
const show = async () => {
  render(<TeamDetailPage />)
  return within(await screen.findByRole('list', { name: 'Ash roster' })).getAllByRole('listitem')
}
beforeEach(() => {
  viewer.id = 'user_a'
  localStorage.setItem(`${store}:build:t1:t2`, JSON.stringify({ v: 2, statSystem: 'sp', chosen: ['p0'], bring4: [], sets: { p0: { item: 'Choice Scarf', ability: '', nature: '', moves: [], invest: {} } } }))
  localStorage.setItem(`${store}:sets:t1`, JSON.stringify([
    { name: 'Garchomp', item: 'Life Orb', evs: {}, ivs: {}, moves: [] }, { name: 'Incineroar', item: 'Sitrus Berry', evs: {}, ivs: {}, moves: [] }]))
  localStorage.setItem(matchupNotesKey(store, 't1', 't2')!, JSON.stringify({ mons: { p2: 'bring into Brock' }, general: '' }))
})
afterEach(() => { cleanup(); localStorage.clear(); read.error = null })

it('shows my roster with points, results, the item of my next build or paste, and a mark for a private note', async () => {
  const panels = await show()
  await screen.findByText('Choice Scarf')
  expect(panels.map(li => li.querySelector('[data-item]')?.textContent ?? null)).toEqual(['Item: Choice Scarf', 'Item: Sitrus Berry', null])
  expect(panels.map(li => !!li.querySelector('[data-private-note]'))).toEqual([false, false, true])
  expect(panels[0]).toHaveTextContent('Garchomp10 pts')
  expect(panels[0]).toHaveTextContent('3 KOs · 1 faint')
  // The note's text stays in Prep.
  expect(document.body).not.toHaveTextContent('bring into Brock')
})

it('has one Build link for the next match and one paste entry', async () => {
  await show()
  expect(await screen.findByRole('link', { name: 'Build my team' })).toHaveAttribute('href', '/league/L/prep?tab=build&team=t1&opponent=t2')
  expect(screen.getAllByRole('button', { name: /paste/i }).map(b => b.textContent)).toEqual(['Import / copy Pokepaste'])
  fireEvent.click(screen.getByRole('button', { name: 'Import / copy Pokepaste' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText('Imported Sets (2)')).toBeVisible()
  expect(within(dialog).getAllByRole('button', { name: /copy/i }).length).toBeGreaterThan(0)
  expect(within(dialog).getAllByRole('textbox').length).toBeGreaterThan(0)
})

it('shows another coach the roster without items, notes, Build or import, even in the same browser', async () => {
  viewer.id = 'user_b'
  const panels = await show()
  expect(panels[0]).toHaveTextContent('Garchomp10 pts')
  expect(document.querySelector('[data-item], [data-private-note]')).toBeNull()
  expect(screen.queryByRole('link', { name: 'Build my team' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Import / copy Pokepaste' })).toBeNull()
})

it('offers a retry when the team cannot be read, and none when it does not exist', async () => {
  read.error = { code: '', message: 'down' }
  render(<TeamDetailPage />)
  const retry = await screen.findByRole('button', { name: 'Try again' })
  read.error = null
  fireEvent.click(retry)
  expect(await screen.findByRole('list', { name: 'Ash roster' })).toBeVisible()
  cleanup()
  read.error = { code: 'PGRST116', message: 'no rows' }
  render(<TeamDetailPage />)
  expect(await screen.findByText('Team not found')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})
