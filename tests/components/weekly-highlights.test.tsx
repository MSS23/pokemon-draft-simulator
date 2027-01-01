/** Weekly highlights on the Results page: one week's leaders from the same accepted reports as the MVP table. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
const service = vi.hoisted(() => ({ reports: vi.fn(), sibling: vi.fn() }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeagueScoutingData: service.reports, getSiblingConference: service.sibling } }))

import { WeeklyHighlights } from '@/components/league/WeeklyHighlights'
import type { MvpSource } from '@/lib/league-mvp'
import { highlightWeeks, weekHighlights } from '@/lib/weekly-highlights'
import type { League, Team } from '@/types'

const teams = [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Bravo' }, { id: 'C', name: 'Cargo' }, { id: 'D', name: 'Delta' }]
const picks: MvpSource['picks'] = new Map([
  ['a', { name: 'mr-mime', pokemonId: '122' }], ['b', { name: 'tyranitar', pokemonId: '248' }],
  ['c', { name: 'garchomp', pokemonId: '445' }], ['d', { name: 'charizard-mega-y', pokemonId: '10035' }],
])
const match = (id: string, week: number, home: string, away: string, kos: [number, number], winner: string | null, over = {}) => ({
  id, week_number: week, status: 'completed', home_team_id: home, away_team_id: away, home_score: kos[0], away_score: kos[1], winner_team_id: winner, notes: null, ...over,
})
const legacy: MvpSource['legacy'] = new Map<string, Record<string, Record<string, { k: number; d: number }>>>([
  ['m1', { A: { a: { k: 2, d: 1 } }, B: { b: { k: 1, d: 3 } } }],
  ['m2', { C: { c: { k: 5, d: 0 } }, D: { d: { k: 5, d: 2 } } }],
  ['m3', { A: { a: { k: 9, d: 0 } } }],
])
const matches = [
  match('m1', 1, 'A', 'B', [1, 8], 'B'), match('m2', 1, 'C', 'D', [5, 6], 'D'),
  match('m3', 2, 'A', 'C', [0, 0], 'A', { notes: JSON.stringify({ koRowsRejected: true }) }),
  match('m4', 3, 'A', 'D', [9, 0], 'A', { status: 'scheduled' }),
]
const source: MvpSource = { matches, legacy, picks }
const league = (leagueType: League['leagueType'] = 'single', own = teams) => ({ id: 'L', leagueType, teams: own as Team[] }) as League & { teams: Team[] }
const show = (value = league(), played: typeof teams = [], client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => render(
  <QueryClientProvider client={client}><WeeklyHighlights league={value} played={played} /></QueryClientProvider>)
const tile = (label: string) => document.querySelector(`[data-highlight="${label}"]`)

beforeEach(() => { service.reports.mockReset().mockResolvedValue(source); service.sibling.mockReset() })
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/') })

it('takes leaders, the biggest and the closest win from one week, and names ties', () => {
  const week = weekHighlights(source, teams, 1)
  expect([week.koLeader?.mon.name, week.koLeader?.count, week.koLeader?.tied.map(t => t.name)]).toEqual(['garchomp', 5, ['charizard-mega-y']])
  expect([week.mostFaints?.mon.name, week.mostFaints?.count]).toEqual(['tyranitar', 3])
  // The winner is the recorded one and its KOs come first, home or away.
  expect(week.biggestWin).toMatchObject({ matchId: 'm1', winner: 'Bravo', loser: 'Alpha', winnerKos: 8, loserKos: 1, tied: [] })
  expect(week.closestMatch).toMatchObject({ matchId: 'm2', winner: 'Delta', winnerKos: 6, loserKos: 5 })
  expect(highlightWeeks(matches)).toEqual([2, 1])
})

it('says nothing it cannot know: draws, no KOs, one faint, one margin', () => {
  const only = (rows: typeof matches, old: MvpSource['legacy'] = new Map()) => weekHighlights({ matches: rows, legacy: old, picks }, teams, 1)
  const none = { koLeader: null, mostFaints: null, biggestWin: null, closestMatch: null }
  expect(only([match('x', 1, 'A', 'B', [4, 4], null), match('y', 1, 'C', 'D', [0, 0], 'C')])).toEqual(none)
  expect(only([match('x', 1, 'A', 'B', [0, 0], 'A')], new Map([['x', { A: { a: { k: 0, d: 1 } } }]]))).toEqual(none)
  const level = only([match('x', 1, 'A', 'B', [8, 4], 'A'), match('y', 1, 'C', 'D', [8, 4], 'C')])
  expect([level.biggestWin?.winner, level.biggestWin?.tied.map(t => t.winner), level.closestMatch]).toEqual(['Alpha', ['Cargo'], null])
  // An early win can come with fewer KOs: never the biggest win.
  const early = only([match('x', 1, 'A', 'B', [3, 4], 'A')])
  expect([early.biggestWin, early.closestMatch?.winnerKos]).toEqual([null, 3])
  // KO rows of a report the commissioner turned down do not count, as in the MVP table.
  expect(weekHighlights(source, teams, 2)).toEqual(none)
})

it('opens on the latest week with a result and shows an earlier one on request', async () => {
  show()
  expect(await screen.findByRole('heading', { level: 3, name: 'Week 2 highlights' })).toBeInTheDocument()
  expect(screen.getByText(/^No highlights for Week 2/)).toBeInTheDocument()
  fireEvent.change(screen.getByRole('combobox', { name: 'Highlights week' }), { target: { value: '1' } })
  expect(tile('KO leader')).toHaveTextContent('KO leaderGarchompCargo · 5 KOsTied with Mega Charizard Y (Delta)')
  expect(tile('Fainted most')).toHaveTextContent('TyranitarBravo · 3 faints')
  expect(screen.getByRole('link', { name: 'Bravo beat Alpha' })).toHaveAttribute('href', '/league/L/matchup/m1')
  expect(tile('Biggest win')).toHaveTextContent('KOs 8-1')
  expect(service.sibling).not.toHaveBeenCalled()
  expect(window.location.search).toBe('?week=1')
  cleanup()
  show()
  expect(await screen.findByRole('heading', { level: 3, name: 'Week 1 highlights' })).toBeInTheDocument()
})

it('names the team of the other conference', async () => {
  service.reports.mockResolvedValue({ ...source, matches: matches.slice(0, 1) })
  service.sibling.mockResolvedValue({ teams: [teams[1]] })
  show(league('split_conference_b', [teams[0]]))
  expect(await screen.findByRole('link', { name: 'Bravo beat Alpha' })).toBeInTheDocument()
})

it('still names a team whose conference was deleted', async () => {
  service.reports.mockResolvedValue({ ...source, matches: matches.slice(0, 1) })
  service.sibling.mockResolvedValue(null)
  show(league('split_conference_a', [teams[0]]), [teams[0], teams[1]])
  expect(await screen.findByRole('link', { name: 'Bravo beat Alpha' })).toBeInTheDocument()
  expect(tile('Fainted most')).toHaveTextContent('Tyranitar')
})

it('a tournament without rosters has no card: its scores are games, not KOs', async () => {
  service.reports.mockResolvedValue({ matches: [match('x', 1, 'A', 'B', [2, 0], 'A')], legacy: new Map(), picks: new Map() })
  const { container } = show()
  await vi.waitFor(() => expect(container).toBeEmptyDOMElement())
})

it('a knockout made from a draft shows no match facts: its scores can be games won', async () => {
  service.reports.mockResolvedValue({ ...source, matches: matches.slice(0, 1) })
  show({ ...league(), leagueType: 'knockout' })
  expect(await screen.findByText(/Fainted most/)).toBeInTheDocument()
  expect(screen.queryByText('Biggest win')).toBeNull()
  expect(screen.queryByText('Closest match')).toBeNull()
})

it('never shows cached reports while they are read again', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['league-mvp', 'L'], { ...source, matches: [match('m1', 1, 'A', 'B', [8, 1], 'A')] })
  service.reports.mockResolvedValue({ ...source, matches: matches.slice(0, 1) })
  show(league(), [], client)
  expect(screen.getByText('Loading highlights…')).toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'Bravo beat Alpha' })).toBeInTheDocument()
})

it('a failed read says so and can be tried again; no results means no card', async () => {
  service.reports.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ matches: [], legacy: new Map(), picks: new Map() })
  const { container } = show()
  expect(await screen.findByRole('alert')).toHaveTextContent('could not load')
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await vi.waitFor(() => expect(container).toBeEmptyDOMElement())
})
