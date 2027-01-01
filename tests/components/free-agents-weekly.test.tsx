/** Free agency in a weekly league: the order, queueing, the pending list and cancelling. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { act, cleanup, fireEvent, render as mount, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const { pool, waiver, league, auth, draft } = vi.hoisted(() => ({
  pool: [['1', 'garchomp', 14], ['2', 'arcanine', 12], ['3', 'incineroar', 30]].map(([id, name, cost]) => ({ id, name, cost, types: [{ name: 'fire' }], stats: { total: 500 }, abilities: [] })),
  waiver: {} as Record<string, ReturnType<typeof vi.fn>>,
  league: {} as Record<string, ReturnType<typeof vi.fn>>,
  auth: { user: { id: 'user_me' } },
  draft: { settings: {} as Record<string, unknown>, customFormatId: null as string | null },
}))
const router = { push: vi.fn(), replace: vi.fn() }
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L' }), useRouter: () => router, usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))
const realtime = vi.hoisted(() => ({ nudge: () => {} }))
vi.mock('@/lib/supabase', () => ({ prepareRealtimeAuth: async () => ({ token: 't', signedIn: true }), supabase: { removeChannel: async () => {}, channel: () => { const c = { state: 'closed', on: (_: string, __: unknown, cb: () => void) => { realtime.nudge = cb; return c }, subscribe: () => c }; return c }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settings: draft.settings, ruleset: 'vgc-reg-md', custom_format_id: draft.customFormatId }, error: null }) }) }) }) } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
// As the real hook: without a format there is nothing to read.
const list = vi.hoisted(() => ({ failed: false, refetch: vi.fn() }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonListByFormat: (formatId?: string, customId?: string) => ({ data: list.failed || !(formatId || customId) ? undefined : pool, isLoading: false, refetch: list.refetch }) }))
vi.mock('@/lib/pokemon-api', async importOriginal => {
  const { readFileSync } = await import('node:fs')
  const json = (f: string) => JSON.parse(readFileSync(`${process.cwd()}/public/data/${f}.json`, 'utf8'))
  return { ...(await importOriginal<object>()), loadPokemonForms: async () => json(`pokemon_forms_${json('format-manifest').pokemonFormsHash}`) }
})
vi.mock('@/hooks/usePrepData', () => ({ usePrepData: () => ({ data: null, isLoading: false, error: null }) }))
vi.mock('@/lib/league-service', () => ({ LeagueService: league }))
vi.mock('@/lib/waiver-service', () => ({ WaiverService: waiver }))
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import FreeAgentsPage from '@/app/league/[id]/free-agents/page'

const render = (ui: ReactElement) => mount(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)
const claim = (id: string, teamId: string, mon: string, name: string, drop: string, day: number) => ({
  id, leagueId: 'L', teamId, claimedPokemonId: mon, claimedPokemonName: name, droppedPickId: drop, status: 'pending', waiverPriority: null,
  claimedAt: `2026-12-0${day}T00:00:00Z`, processedAt: null, notes: null, createdAt: `2026-12-0${day}T00:00:00Z`,
})
let claims: ReturnType<typeof claim>[]
beforeEach(() => {
  vi.clearAllMocks()
  list.failed = false
  draft.settings = {}
  draft.customFormatId = null
  claims = [claim('c2', 'me', '2', 'arcanine', 'p2', 2), claim('c1', 'me', '1', 'garchomp', 'p1', 1), claim('x', 'rival', '1', 'garchomp', 'r1', 1)]
  league.getLeague = vi.fn(async () => ({ id: 'L', name: 'Rage', draftId: 'D', settings: {}, teams: [
    { id: 'me', name: 'Mine', ownerId: 'user_me', budgetRemaining: 5, draftOrder: 1 }, { id: 'rival', name: 'Rivals', ownerId: 'r', budgetRemaining: 5, draftOrder: 2 }] }))
  league.getLeagueSettings = vi.fn(async () => ({}))
  league.getStandings = vi.fn(async () => [
    { teamId: 'rival', wins: 2, losses: 0, draws: 0, pointsFor: 8, pointsAgainst: 1 }, { teamId: 'me', wins: 0, losses: 2, draws: 0, pointsFor: 1, pointsAgainst: 8 }])
  waiver.getDraftedPokemonIds = vi.fn(async () => new Set())
  waiver.getDraftPrices = vi.fn(async () => ({ prices: Object.fromEntries(pool.map(p => [p.id, p.cost])) }))
  waiver.getTeamPicks = vi.fn(async () => [{ id: 'p1', pokemonId: '8', pokemonName: 'pikachu', cost: 10 }, { id: 'p2', pokemonId: '9', pokemonName: 'eevee', cost: 10 }])
  waiver.getTeamClaimsThisSeason = vi.fn(async () => 0)
  waiver.getWaiverSettings = vi.fn(async () => ({ allowInSeasonWaivers: true, run: { weekly: true, day: 3, time: '09:00' } }))
  waiver.getWaiverHistory = vi.fn(async () => claims)
  waiver.getClaimOrder = vi.fn(async () => ['me', 'rival'])
  waiver.queueClaim = vi.fn(async () => undefined)
  waiver.claimPokemon = vi.fn(async () => undefined)
  waiver.cancelClaim = vi.fn(async (id: string) => { claims = claims.filter(c => c.id !== id) })
})
afterEach(cleanup)

const section = (name: RegExp) => screen.findByRole('region', { name })

it('shows the reverse-standings order, the run time and my place', async () => {
  render(<FreeAgentsPage />)
  const order = await section(/Claim order/)
  expect(within(order).getAllByRole('listitem').map(li => li.textContent)).toEqual(['1Mine (you)0-2', '2Rivals2-0'])
  expect(order).toHaveTextContent('You are number 1 of 2')
  expect(order).toHaveTextContent('Wednesday')
  expect(order).toHaveTextContent("Fewest league points picks first. Ties go to the lower KO difference, then fewer wins, then reverse standings order. Every team's first claim runs before any second claim.")
})

it('follows the order the database gives and names the tiebreak in use', async () => {
  waiver.getClaimOrder.mockResolvedValue(['rival', 'me'])
  league.getLeagueSettings.mockResolvedValue({ standingsTiebreak: 'record_game_diff_h2h' })
  render(<FreeAgentsPage />)
  const order = await section(/Claim order/)
  expect(within(order).getAllByRole('listitem').map(li => li.textContent)).toEqual(['1Rivals2-0', '2Mine (you)0-2'])
  expect(order).toHaveTextContent('head-to-head')
})

it('says when the order did not load', async () => {
  waiver.getClaimOrder.mockRejectedValue(new Error('down'))
  render(<FreeAgentsPage />)
  expect(within(await section(/Claim order/)).getByRole('alert')).toHaveTextContent('The order did not load')
})

it('lists only my claims, oldest first, with the drop, the running budget and cancel', async () => {
  render(<FreeAgentsPage />)
  const pending = await section(/Pending claims \(2\)/)
  const rows = within(pending).getAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('Garchomp for PikachuCosts 4 pts · 1 pt remaining')
  expect(rows[1]).toHaveTextContent('Arcanine for EeveeCosts 2 pts · 1 pt over budget')
  fireEvent.click(within(rows[0]).getByRole('button', { name: 'Cancel claim on Garchomp' }))
  await section(/Pending claims \(1\)/)
  expect(waiver.cancelClaim).toHaveBeenCalledWith('c1')
})

it('reads again when the weekly run sends a nudge', async () => {
  render(<FreeAgentsPage />)
  await section(/Pending claims \(2\)/)
  claims = []
  act(() => realtime.nudge())
  await section(/Pending claims \(0\)/)
})

it('shows a second claim on the same drop as a backup, and counts the refund once', async () => {
  claims = [claim('c1', 'me', '1', 'garchomp', 'p1', 1), claim('c2', 'me', '2', 'arcanine', 'p1', 2)]
  render(<FreeAgentsPage />)
  const rows = within(await section(/Pending claims \(2\)/)).getAllByRole('listitem')
  expect(rows[0]).not.toHaveTextContent('Backup')
  expect(rows[1]).toHaveTextContent('Backup if Garchomp claim fails')
  expect(rows[1]).toHaveTextContent('Costs 2 pts · 3 pts remaining')
  expect(within(rows[1]).getByText(/Both claims drop Pikachu/).closest('details')).not.toHaveAttribute('open')
  expect(screen.getAllByText(/count every claim above as successful/)).toHaveLength(1)
})

it('queues instead of claiming, and only what the budget allows', async () => {
  claims = []
  render(<FreeAgentsPage />)
  await section(/Pending claims \(0\)/)
  fireEvent.click(screen.getByText('Incineroar'))
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeDisabled()
  expect(screen.getByText(/Can't afford: need 20 pts/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Garchomp'))
  expect(screen.getByText('1 pts left after this swap')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Queue claim' }))
  await waitFor(() => expect(waiver.queueClaim).toHaveBeenCalledWith('L', 'me', pool[0], { pickId: 'p1', pokemonId: '8', name: 'pikachu' }))
  expect(waiver.claimPokemon).not.toHaveBeenCalled()
})

it('a first come, first served league claims at once and shows no order', async () => {
  claims = []
  waiver.getWaiverSettings.mockResolvedValue({ allowInSeasonWaivers: true, run: { weekly: false, day: 3, time: '09:00' } })
  render(<FreeAgentsPage />)
  fireEvent.click(await screen.findByText('Garchomp'))
  expect(screen.queryByText('Claim order')).toBeNull()
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  fireEvent.click(screen.getByRole('button', { name: /Swap for Garchomp/ }))
  await waitFor(() => expect(waiver.claimPokemon).toHaveBeenCalled())
})

it('claims switched off: says so, shows no order and claims nothing', async () => {
  claims = []
  waiver.getWaiverSettings.mockResolvedValue({ enableWaivers: false, allowInSeasonWaivers: true, run: { weekly: true, day: 3, time: '09:00' } })
  render(<FreeAgentsPage />)
  expect(await screen.findByRole('status')).toHaveTextContent('The commissioner has turned off free agent claims.')
  expect(screen.queryByText('Claim order')).toBeNull()
  expect(screen.queryByText(/^Claims:/)).toBeNull()
  fireEvent.click(screen.getByText('Garchomp'))
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  expect(screen.getByText('Free agent claims are off in this league.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeDisabled()
})

it.each([true, false])('a draft whose prices cannot be worked out takes no claims and says why (weekly: %s)', async weekly => {
  claims = []
  waiver.getDraftPrices.mockResolvedValue({ unavailable: 'its format has no price list' })
  waiver.getWaiverSettings.mockResolvedValue({ allowInSeasonWaivers: true, run: { weekly, day: 3, time: '09:00' } })
  render(<FreeAgentsPage />)
  expect(await screen.findByRole('status')).toHaveTextContent('Free agent claims are unavailable: its format has no price list.')
  expect(waiver.getDraftPrices).toHaveBeenCalledWith('D')
  expect(screen.queryByText('Claim order')).toBeNull()
  fireEvent.click(screen.getByText('Garchomp'))
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  expect(screen.getByText('Free agents cannot be claimed: its format has no price list.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: weekly ? 'Queue claim' : /Swap for Garchomp/ })).toBeDisabled()
})

it('shows the price the draft charges, and disables only the Pokemon without one', async () => {
  claims = []
  waiver.getDraftPrices.mockResolvedValue({ prices: { 1: 11, 3: 30 } })
  render(<FreeAgentsPage />)
  fireEvent.click(await screen.findByText('Garchomp'))
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByText(/Costs 1 extra pts from budget \(drop 10 → pick up 11\)/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeEnabled()
  fireEvent.click(screen.getByText('Arcanine'))
  expect(screen.getByRole('alert')).toHaveTextContent('This Pokémon has no price in this draft')
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeDisabled()
})

it.each(['custom pool', 'failed check'])('claims stay open: %s', async why => {
  claims = []
  if (why === 'custom pool') draft.customFormatId = 'custom-1'
  else waiver.getDraftPrices.mockRejectedValue(new Error('offline'))
  render(<FreeAgentsPage />)
  fireEvent.click(await screen.findByText('Garchomp'))
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  expect(waiver.getDraftPrices).toHaveBeenCalledTimes(why === 'custom pool' ? 0 : 1)
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeEnabled()
})

it('lists only the Pokemon the draft allows', async () => {
  draft.settings = { allowedPokemonIds: ['1', '3'] }
  render(<FreeAgentsPage />)
  expect(await screen.findByText('2 available Pokemon')).toBeInTheDocument()
})

it('coming back after the weekly run shows the new roster, points and claims, and blocks a taken Pokemon', async () => {
  render(<FreeAgentsPage />)
  await section(/Pending claims \(2\)/)
  fireEvent.click(screen.getByText('Incineroar'))
  claims = []
  waiver.getDraftedPokemonIds.mockResolvedValue(new Set(['1', '3']))
  waiver.getTeamPicks.mockResolvedValue([{ id: 'p9', pokemonId: '1', pokemonName: 'garchomp', cost: 14 }])
  league.getLeague.mockResolvedValue({ id: 'L', name: 'Rage', draftId: 'D', settings: {}, teams: [{ id: 'me', name: 'Mine', ownerId: 'user_me', budgetRemaining: 1, draftOrder: 1 }] })
  act(() => { window.dispatchEvent(new Event('focus')) })
  await section(/Pending claims \(0\)/)
  expect(screen.getByText(/1 available Pokemon/)).toBeInTheDocument()
  expect(screen.getByText(/Budget: 1 pts remaining/)).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Garchomp (14 pts)' })).toBeInTheDocument()
  expect(screen.getByText('Incineroar was just taken. Choose another Pokémon.')).toBeInTheDocument()
})

it('a failed refresh keeps the page', async () => {
  render(<FreeAgentsPage />)
  await section(/Pending claims \(2\)/)
  league.getLeague.mockRejectedValue(new Error('offline'))
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(screen.getByText(/Pending claims \(2\)/)).toBeInTheDocument()
})

it('a tiered league checks tier slots and shows no points', async () => {
  claims = []
  draft.settings = { scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'S', minCost: 20, slotsPerTeam: 1 }, { name: 'A', minCost: 0, slotsPerTeam: 5 }] } }
  waiver.getTeamPicks.mockResolvedValue([{ id: 'p1', pokemonId: '8', pokemonName: 'pikachu', cost: 25 }, { id: 'p2', pokemonId: '9', pokemonName: 'eevee', cost: 10 }])
  render(<FreeAgentsPage />)
  fireEvent.click(await screen.findByText('Incineroar'))
  const drop = screen.getByLabelText(/Drop a Pokemon/)
  fireEvent.change(drop, { target: { value: 'p2' } })
  expect(screen.getByText('You would have 2 Pokémon in tier S. The limit is 1.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeDisabled()
  fireEvent.change(drop, { target: { value: 'p1' } })
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeEnabled()
  expect(document.body.textContent).not.toMatch(/\d+ pts?\b/)
})

it.each([
  [{ maxWaiverClaimsPerSeason: 5 }, 'Claims: 3/5', true],
  [{ maxWaiverClaimsPerSeason: 2 }, 'Claims: 3/2', false],
  [{ freeAgentPicksAllowed: 4, maxWaiverClaimsPerSeason: 2 }, 'Claims: 3/4', true],
  [{}, 'Claims: 3/3', false],
])('the allowance comes from the saved settings %j', async (saved, label, open) => {
  claims = []
  // As the real service: this one always fills in 3.
  league.getLeagueSettings.mockResolvedValue({ ...saved, freeAgentPicksAllowed: (saved as { freeAgentPicksAllowed?: number }).freeAgentPicksAllowed ?? 3 })
  waiver.getWaiverSettings.mockResolvedValue({ maxWaiverClaimsPerSeason: 3, ...saved, allowInSeasonWaivers: true, run: { weekly: true, day: 3, time: '09:00' } })
  waiver.getTeamClaimsThisSeason.mockResolvedValue(3)
  render(<FreeAgentsPage />)
  expect(await screen.findByText(label)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Garchomp'))
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  expect((screen.getByRole('button', { name: 'Queue claim' }) as HTMLButtonElement).disabled).toBe(!open)
})

it('a claim that breaks a price cap says so and cannot be sent', async () => {
  claims = []
  draft.settings = { priceCaps: [{ minCost: 12, maxCount: 1 }] }
  waiver.getTeamPicks.mockResolvedValue([{ id: 'p1', pokemonId: '8', pokemonName: 'pikachu', cost: 13 }, { id: 'p2', pokemonId: '9', pokemonName: 'eevee', cost: 11 }])
  render(<FreeAgentsPage />)
  fireEvent.click(await screen.findByText('Garchomp'))
  const drop = screen.getByLabelText(/Drop a Pokemon/)
  fireEvent.change(drop, { target: { value: 'p2' } })
  expect(screen.getByText('You would have 2 Pokémon at 12+ pts. The limit is 1.')).toBeInTheDocument()
  expect(screen.queryByText(/Can't afford/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeDisabled()
  fireEvent.change(drop, { target: { value: 'p1' } })
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeEnabled()
})

it('never offers the claimed Pokemon as the drop', async () => {
  claims = []
  render(<FreeAgentsPage />)
  fireEvent.click(await screen.findByText('Garchomp'))
  // A trade gives me Garchomp while the card is open.
  waiver.getDraftedPokemonIds.mockResolvedValue(new Set(['1']))
  waiver.getTeamPicks.mockResolvedValue([{ id: 'p1', pokemonId: '1', pokemonName: 'garchomp', cost: 40 }, { id: 'p2', pokemonId: '9', pokemonName: 'eevee', cost: 10 }])
  fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
  act(() => { window.dispatchEvent(new Event('focus')) })
  await screen.findByText('Garchomp was just taken. Choose another Pokémon.')
  expect(screen.queryByRole('option', { name: /Garchomp/ })).toBeNull()
  expect(screen.queryByText(/pts refund/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Queue claim' })).toBeDisabled()
})

describe('separately priced formes', () => {
  const formes = (exclusive = true) => ({ formePricing: { mode: 'separate', exclusive, prices: { 'charizard-mega-x': 13 }, groups: { 6: 'charizard', 10034: 'charizard', 10035: 'charizard' } } })
  beforeEach(() => {
    claims = []
    draft.settings = formes()
    pool.push({ ...pool[0], id: '6', name: 'charizard', cost: 9 })
    waiver.getDraftPrices.mockResolvedValue({ prices: { 1: 14, 2: 12, 3: 30, 6: 9, 10034: 13, 10035: 20 } })
  })
  afterEach(() => { pool.pop() })

  it('lists them at their own price and claims them by their own id', async () => {
    render(<FreeAgentsPage />)
    fireEvent.click(await screen.findByText('Mega Charizard X'))
    expect(screen.getByText('Mega Charizard Y')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
    expect(screen.getByText(/Costs 3 extra pts from budget \(drop 10 → pick up 13\)/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Queue claim' }))
    await waitFor(() => expect(waiver.queueClaim).toHaveBeenCalledWith('L', 'me', expect.objectContaining({ id: '10034', cost: 13 }), expect.anything()))
  })

  it('does not offer the other formes of a drafted Pokemon', async () => {
    waiver.getDraftedPokemonIds.mockResolvedValue(new Set(['10034']))
    render(<FreeAgentsPage />)
    expect(await screen.findByText('Garchomp')).toBeInTheDocument()
    expect(screen.getByText('3 available Pokemon')).toBeInTheDocument()
    expect(screen.queryByText(/Charizard/)).toBeNull()
  })

  it('nor in an older draft that stored no forme groups yet', async () => {
    draft.settings = { formePricing: { ...(formes(true) as { formePricing: object }).formePricing, groups: {} } }
    waiver.getDraftedPokemonIds.mockResolvedValue(new Set(['10034']))
    render(<FreeAgentsPage />)
    expect(await screen.findByText('Garchomp')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/Charizard/)).toBeNull())
  })

  it('offers them when the league allows several formes of a species', async () => {
    draft.settings = formes(false)
    waiver.getDraftedPokemonIds.mockResolvedValue(new Set(['10034']))
    render(<FreeAgentsPage />)
    expect(await screen.findByText('Mega Charizard Y')).toBeInTheDocument()
    expect(screen.getByText('Charizard')).toBeInTheDocument()
    expect(screen.queryByText('Mega Charizard X')).toBeNull()
  })

  it('blocks an open claim when another forme is taken, and names it', async () => {
    render(<FreeAgentsPage />)
    fireEvent.click(await screen.findByText('Mega Charizard Y'))
    fireEvent.change(screen.getByLabelText(/Drop a Pokemon/), { target: { value: 'p1' } })
    waiver.getDraftedPokemonIds.mockResolvedValue(new Set(['10034']))
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(await screen.findByText('Mega Charizard X was just taken. Choose another Pokémon.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Queue claim/ })).toBeDisabled()
  })
})

it('reads a pool that did not load again on "Try again"', async () => {
  list.failed = true
  const { rerender } = render(<FreeAgentsPage />)
  const again = await screen.findByRole('button', { name: 'Try again' })
  expect(again.closest('[role=alert]')).toHaveTextContent('The Pokemon list could not be loaded')
  list.refetch.mockImplementation(() => { list.failed = false })
  fireEvent.click(again)
  expect(list.refetch).toHaveBeenCalledOnce()
  rerender(<QueryClientProvider client={new QueryClient()}><FreeAgentsPage /></QueryClientProvider>)
  expect((await screen.findAllByText('Arcanine')).length).toBeGreaterThan(0)
  expect(screen.queryByText(/could not be loaded/)).toBeNull()
})
