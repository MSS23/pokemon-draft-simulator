/** My team: my own roster shows items and note marks from my private prep; nobody else sees either. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render as mount, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'

const viewer = vi.hoisted(() => ({ id: 'user_a' }))
const read = vi.hoisted(() => ({ error: null as null | { code: string; message: string }, down: '' }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L', teamId: 't1' }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => viewerAuth() }))
const viewerAuth = vi.hoisted(() => {
  const users = new Map<string, { user: { id: string } }>()
  // One object per user, as the real context gives: a new one each render would reload the page for ever.
  return () => users.get(viewer.id) ?? users.set(viewer.id, { user: { id: viewer.id } }).get(viewer.id)!
})
vi.mock('@/hooks/useViewerId', () => ({ useViewerId: () => viewer.id }))
vi.mock('@/lib/supabase', () => {
  const answer = Promise.resolve({ data: null, error: { code: '', message: 'down' } })
  const down: object = { eq: () => down, or: () => down, in: () => down, order: () => down, then: answer.then.bind(answer) }
  const tables: Record<string, Record<string, unknown>[]> = {
    teams: [{ id: 't1', draftId: 'd', name: 'Ash', ownerId: 'user_a' }, { id: 't2', draftId: 'd', name: 'Brock', ownerId: 'user_b' }],
    picks: ['garchomp', 'incineroar', 'milotic'].map((name, i) => ({ id: `p${i}`, draft_id: 'd', team_id: 't1', pokemon_id: String(i + 1), pokemon_name: name, cost: 10 + i, tier_name: null, round: i + 1, pick_order: i + 1 })),
    standings: [{ wins: 1, losses: 0, draws: 0 }],
    matches: [[2, 'scheduled'], [1, 'completed']].map(([week_number, status]) => ({ id: `m${week_number}`, week_number, status, home_team_id: 't1', away_team_id: 't2', winner_team_id: null, notes: null })),
  }
  const query = (rows: Record<string, unknown>[], failed = false): object => (failed ? down : {
    eq: () => query(rows), or: () => query(rows), in: () => query(rows), order: () => query(rows), limit: () => query(rows),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    single: async () => (read.error ? { data: null, error: read.error } : { data: rows[0], error: null }),
    then: (done: (r: object) => void) => Promise.resolve({ data: rows, error: null }).then(done),
  })
  return { supabase: { from: (table: string) => ({ select: () => query(tables[table] ?? [], read.down === table) }) } }
})
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeague: async () => null, addGameWins: async (rows: unknown) => rows }, mapTeamRowFull: (row: unknown) => row }))
const getAdvancedTeamStats = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-stats-service', async importOriginal => ({
  teamForm: (await importOriginal<typeof import('@/lib/league-stats-service')>()).teamForm, LeagueStatsService: { getAdvancedTeamStats },
}))
const pickStatuses = vi.hoisted(() => vi.fn())
vi.mock('@/lib/match-ko-service', () => ({ MatchKOService: { getPickStatuses: pickStatuses, getDeathCounts: async () => new Map([['p0', 1]]) } }))
vi.mock('@/lib/ai-access-control', () => ({ AIAccessControl: { getLeagueAccessInfo: async () => ({ canAnalyzeTeams: false }) } }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: undefined }) }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => true }))
vi.mock('@/components/league/TeraCaptainsCard', () => ({ TeraCaptainsCard: () => null }))
vi.mock('@/components/league/TeamBrings', () => ({ TeamBrings: () => null }))
vi.mock('@/components/league/TeamIdentityModal', () => ({ TeamIdentityModal: () => null }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

import TeamDetailPage from '@/app/league/[id]/team/[teamId]/page'
import { matchupNotesKey } from '@/lib/prep/matchup-doc'

const render = (page: ReactElement) => mount(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>)
const store = 'prep:L:user_a'
const show = async () => {
  render(<TeamDetailPage />)
  return within(await screen.findByRole('list', { name: 'Ash roster' })).getAllByRole('listitem')
}
beforeEach(() => {
  viewer.id = 'user_a'
  pickStatuses.mockReset().mockResolvedValue([{ pickId: 'p0', totalKos: 3, matchesPlayed: 1, status: 'fainted' }])
  getAdvancedTeamStats.mockReset().mockResolvedValue({ wins: 1, matchesPlayed: 1, totalKOsGiven: 42, ...Object.fromEntries(
    ['losses', 'draws', 'totalPointsFor', 'avgPointsFor', 'avgKOsGiven', 'totalPointsAgainst', 'avgPointsAgainst', 'pointDifferential', 'avgPointDifferential', 'pythagoreanExpectation'].map(key => [key, 0])) })
  localStorage.setItem(`${store}:build:t1:t2`, JSON.stringify({ v: 2, statSystem: 'sp', chosen: ['p0'], bring4: [], sets: { p0: { item: 'Choice Scarf', ability: '', nature: '', moves: [], invest: {} } } }))
  localStorage.setItem(`${store}:sets:t1`, JSON.stringify([
    { name: 'Garchomp', item: 'Life Orb', evs: {}, ivs: {}, moves: [] }, { name: 'Incineroar', item: 'Sitrus Berry', evs: {}, ivs: {}, moves: [] }]))
  localStorage.setItem(matchupNotesKey(store, 't1', 't2')!, JSON.stringify({ mons: { p2: 'bring into Brock' }, general: '' }))
})
afterEach(() => { cleanup(); localStorage.clear(); read.error = null; read.down = '' })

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

it('reads the advanced stats when their tab opens, and the header does not need them', async () => {
  getAdvancedTeamStats.mockRejectedValueOnce(new Error('offline'))
  await show()
  expect(screen.getByText(/1-0-0/)).toBeVisible()
  // A claimed Pokemon has no status row yet: it counts as active.
  expect(screen.getByText('2 active • 1 fainted • 0 dead')).toBeVisible()
  expect(getAdvancedTeamStats).not.toHaveBeenCalled()
  const open = (name: RegExp) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })
  open(/Stats/)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('42')).toBeVisible()
  open(/History/)
  expect(await screen.findByText('Current Form')).toBeVisible() // from the matches the page already has
})

it('says the team did not load when its statuses cannot be read, never that everyone is active', async () => {
  pickStatuses.mockRejectedValueOnce(new Error('down'))
  render(<TeamDetailPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('2 active • 1 fainted • 0 dead')).toBeVisible()
})

it.each(['picks', 'matches'])('says so with a retry when the %s cannot be read, never an empty page', async table => {
  read.down = table
  render(<TeamDetailPage />)
  const retry = await screen.findByRole('button', { name: 'Try again' })
  expect(screen.queryByText(/No Pok.mon/i)).toBeNull()
  read.down = ''
  fireEvent.click(retry)
  expect(await screen.findByRole('list', { name: 'Ash roster' })).toBeVisible()
})
