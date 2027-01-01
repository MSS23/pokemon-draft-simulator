/** League Teams: every full roster on the page, three orders, and who has a Pokemon. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const db = vi.hoisted(() => ({ picks: [] as object[] }))
const service = vi.hoisted(() => ({} as Record<string, unknown>))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'A' }) }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ in: () => ({ order: async () => ({ data: db.picks, error: null }) }) }) }) } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: service }))
vi.mock('@/hooks/useViewerId', () => ({ useViewerId: () => 'user_1' }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: undefined }) }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => true }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))

import LeagueTeamsPage from '@/app/league/[id]/teams/page'

const teams = ['Ash', 'Brock', 'Misty'].map((name, i) => ({ id: `t${i}`, name, ownerId: `user_${i}`, draftOrder: 3 - i }))
const pick = (team: number, name: string, cost: number, tier: string | null = null) =>
  ({ id: `${team}-${name}`, team_id: `t${team}`, pokemon_id: '1', pokemon_name: name, cost, tier_name: tier })
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-team-card]')]
const order = () => cards().map(card => within(card).getByRole('heading').textContent!.replace(' (you)', ''))
const show = async () => {
  render(<QueryClientProvider client={new QueryClient()}><LeagueTeamsPage /></QueryClientProvider>)
  await screen.findByRole('heading', { name: 'Teams' })
}

beforeEach(() => {
  db.picks = [pick(0, 'garchomp', 5), pick(0, 'charizard-mega-y', 9), pick(1, 'mr-mime', 30), pick(2, 'garchomp-mega', 20)]
  Object.assign(service, {
    getLeague: async () => ({ id: 'A', name: 'Cup', settings: {}, currentWeek: 1, totalWeeks: 3, teams }),
    getStandings: async () => [[1, 3], [2, 2], [0, 1]].map(([i, wins]) => ({ id: `s${i}`, teamId: `t${i}`, wins, losses: 0, draws: 0, pointsFor: 0, pointsAgainst: 0, pointDifferential: wins, rank: 4 - wins, team: teams[i] })),
    getStandingsMatchData: async () => ({ matches: [], games: [] }),
  })
})
afterEach(cleanup)

it('shows every roster with points, and one clear link per team', async () => {
  await show()
  expect(order()).toEqual(['Brock', 'Misty', 'Ash'])
  expect(within(screen.getByRole('list', { name: 'Ash roster' })).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Garchomp5 pts', 'Mega Charizard Y9 pts'])
  expect(cards()[2]).toHaveTextContent('#3 · 1-0 · 14 pts spent')
  expect(screen.getByRole('link', { name: 'Open my team' })).toHaveAttribute('href', '/league/A/team/t1')
  expect(screen.getByRole('link', { name: 'Scout Ash' })).toHaveAttribute('href', '/league/A/team/t0')
})

it('sorts by standings, draft order and points spent', async () => {
  await show()
  const sort = screen.getByLabelText('Sort by')
  fireEvent.change(sort, { target: { value: 'draft' } })
  expect(order()).toEqual(['Misty', 'Brock', 'Ash'])
  fireEvent.change(sort, { target: { value: 'points' } })
  expect(order()).toEqual(['Brock', 'Misty', 'Ash'])
  fireEvent.change(sort, { target: { value: 'standings' } })
  expect(order()).toEqual(['Brock', 'Misty', 'Ash'])
})

it('has no points order in a tiered draft', async () => {
  db.picks = [pick(0, 'garchomp', 0, 'S')]
  await show()
  expect(within(screen.getByLabelText('Sort by')).getAllByRole('option').map(o => o.textContent)).toEqual(['Standings', 'Draft order'])
  expect(cards().find(c => c.textContent!.includes('Ash'))).toHaveTextContent('Tier S')
})

it('finds the teams that have a Pokemon, under its slug or its shown name', async () => {
  await show()
  const find = screen.getByLabelText('Find a Pokémon')
  fireEvent.change(find, { target: { value: 'garch' } })
  expect(order()).toEqual(['Misty', 'Ash'])
  expect(screen.getByRole('status')).toHaveTextContent('2 of 3 teams have a match.')
  expect(cards()[1]).toHaveTextContent('Has Garchomp')
  // The rest of the roster stays, without its colour.
  expect(within(cards()[1]).getAllByRole('listitem').map(li => !!li.dataset.faded)).toEqual([false, true])
  fireEvent.change(find, { target: { value: 'Mega Charizard' } })
  expect(order()).toEqual(['Ash'])
  fireEvent.change(find, { target: { value: 'pikachu' } })
  expect(cards()).toHaveLength(0)
  expect(screen.getByRole('status')).toHaveTextContent('No team has a Pokémon called “pikachu”.')
  fireEvent.change(find, { target: { value: '' } })
  expect(cards()).toHaveLength(3)
})

it('reads rosters and standings again on every visit: a trade moved a Pokemon meanwhile', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000 } } }) // as the app's
  const visit = async () => {
    render(<QueryClientProvider client={client}><LeagueTeamsPage /></QueryClientProvider>)
    return within(await screen.findByRole('list', { name: 'Ash roster' }))
  }
  expect((await visit()).getByText('Garchomp')).toBeVisible()
  cleanup()
  db.picks = [pick(0, 'mr-mime', 30), pick(1, 'garchomp', 5)]
  expect(await (await visit()).findByText('Mr. Mime')).toBeVisible()
})
