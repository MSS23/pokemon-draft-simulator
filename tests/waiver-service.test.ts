/** What WaiverService checks before a claim leaves the browser. The RPC and RLS (066) check the same again. */
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown>, inserts: [] as unknown[], rpc: vi.fn(), error: null as { message: string } | null, server: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: db.rpc,
    from: (table: string) => {
      const answer = async () => ({ data: db.tables[table] ?? null, count: 0, error: db.error })
      const q: Row = { single: answer, maybeSingle: answer, then: (done: (v: unknown) => unknown) => answer().then(done) }
      for (const m of ['select', 'eq', 'in', 'order', 'range']) q[m] = () => q
      q.insert = (row: unknown) => { db.inserts.push(row); return q }
      return q
    },
  },
}))
vi.mock('@/lib/league-broadcast', () => ({ broadcastLeagueUpdate: vi.fn(async () => {}) }))
vi.mock('@/lib/discord-notify', () => ({ notifyDiscord: vi.fn() }))

import { WaiverService } from '@/lib/waiver-service'

const PRICES = [{ pokemon_id: '3', cost: 30 }]
/** What /api/draft/D/prices answers; `then` = the rows it saved. */
const server = (body: object, then: unknown[] = [], status = 200) => db.server.mockImplementation(async () => {
  db.tables.pokemon_tiers = then
  return new Response(JSON.stringify(body), { status })
})
const claim = () => WaiverService.claimPokemon('L', 'me', '3', 'incineroar', 30, 'p1')
const queue = () => WaiverService.queueClaim('L', 'me', { id: '3', name: 'incineroar', cost: 30 }, { pickId: 'p1', pokemonId: '25', name: 'pikachu' })
const league = (settings: Row) => { db.tables.leagues = { draft_id: 'D', settings: { allowInSeasonWaivers: true, ...settings } } }

beforeEach(() => {
  vi.clearAllMocks()
  db.inserts = []
  db.error = null
  db.rpc.mockResolvedValue({ data: 'c1', error: null })
  db.tables = { teams: { budget_remaining: 5, draft_id: 'D' }, picks: { cost: 10, pokemon_id: '25' }, drafts: { id: 'D', settings: {} }, waiver_claims: [], pokemon_tiers: PRICES }
  vi.stubGlobal('fetch', db.server)
  league({})
})

it.each([['immediate', claim], ['queued', queue]])('refuses an %s claim while claims are off or rosters are locked', async (_, send) => {
  league({ enableWaivers: false })
  await expect(send()).rejects.toThrow('Free agent claims are off in this league')
  league({ rosterLocked: true })
  await expect(send()).rejects.toThrow('Rosters are currently locked')
  expect(db.rpc).not.toHaveBeenCalled()
  expect(db.inserts).toEqual([])
})

it('queues when claims are on', async () => {
  await queue()
  expect(db.inserts).toEqual([expect.objectContaining({ league_id: 'L', team_id: 'me', claimed_pokemon_id: '3', status: 'pending' })])
})

it('checks points in a points league and skips them in a tiered one', async () => {
  await expect(claim()).rejects.toThrow('Insufficient budget')
  expect(db.rpc).not.toHaveBeenCalled()
  db.tables.drafts = { id: 'D', settings: { scoringSystem: 'tiered' } }
  await claim().catch(() => {}) // the fake cannot reload the claim
  expect(db.rpc).toHaveBeenCalledWith('process_waiver_claim', expect.objectContaining({ p_pokemon_id: '3', p_drop_pick_id: 'p1' }))
})

it('refuses a claim on the Pokemon it drops', async () => {
  db.tables.picks = { cost: 40, pokemon_id: '3' }
  await expect(claim()).rejects.toThrow('You cannot claim the Pokemon you are dropping')
  await expect(WaiverService.queueClaim('L', 'me', { id: '3', name: 'incineroar', cost: 30 }, { pickId: 'p1', pokemonId: '3', name: 'incineroar' }))
    .rejects.toThrow('You cannot claim the Pokemon you are dropping')
  expect(db.rpc).not.toHaveBeenCalled()
  expect(db.inserts).toEqual([])
})

it.each([['immediate', claim], ['queued', queue]])('an %s claim in an older draft gets its price from the server first', async (_, send) => {
  db.tables.pokemon_tiers = []
  db.tables.teams = { budget_remaining: 50, draft_id: 'D' }
  server({ ready: true }, [{ pokemon_id: '3', cost: 42 }])
  await send().catch(() => {}) // the fake cannot reload the claim
  expect(db.server.mock.calls).toEqual([['/api/draft/D/prices', { method: 'POST' }]]) // no price goes with it
  if (send === claim) expect(db.rpc).toHaveBeenCalledWith('process_waiver_claim', expect.objectContaining({ p_pokemon_cost: 42 }))
  else expect(db.inserts).toEqual([expect.objectContaining({ notes: expect.stringContaining('Cost 42') })])
})

it.each([['immediate', claim], ['queued', queue]])('an %s claim is not sent when the server has no price for it', async (_, send) => {
  db.tables.pokemon_tiers = []
  server({ ready: false, reason: 'its format has no price list' })
  await expect(send()).rejects.toThrow('Free agents cannot be claimed: its format has no price list.')
  server({ error: 'Try again.' }, [], 500)
  await expect(send()).rejects.toThrow('Try again.')
  db.tables.pokemon_tiers = [{ pokemon_id: '99', cost: 1 }]
  await expect(send()).rejects.toThrow('This Pokémon has no price in this draft')
  expect(db.rpc).not.toHaveBeenCalled()
  expect(db.inserts).toEqual([])
})

it('ignores the price the page passes in', async () => {
  db.tables.teams = { budget_remaining: 19, draft_id: 'D' }
  await expect(WaiverService.claimPokemon('L', 'me', '3', 'incineroar', 0, 'p1')).rejects.toThrow('Insufficient budget. Need 20 pts')
  expect(db.rpc).not.toHaveBeenCalled()
})

it('a custom pool is priced by the database', async () => {
  db.tables.drafts = { id: 'D', settings: {}, custom_format_id: 'c' }
  db.tables.pokemon_tiers = []
  await queue()
  expect(db.inserts).toHaveLength(1)
  expect(db.server).not.toHaveBeenCalled()
})

it('running waivers prepares the prices first, and leaves the claims waiting when there are none', async () => {
  db.tables.pokemon_tiers = []
  db.rpc.mockResolvedValue({ data: ['c1'], error: null })
  server({ ready: false, reason: 'its format has no price list' })
  await expect(WaiverService.runClaims('L')).rejects.toThrow('Waivers cannot run: its format has no price list.')
  expect(db.rpc).not.toHaveBeenCalled()
  server({ ready: true }, PRICES)
  expect(await WaiverService.runClaims('L')).toBe(1)
})

it('returns the claim order by priority', async () => {
  db.rpc.mockResolvedValue({ data: [{ team_id: 'b', priority: 2 }, { team_id: 'a', priority: 1 }], error: null })
  expect(await WaiverService.getClaimOrder('L')).toEqual(['a', 'b'])
  db.rpc.mockResolvedValue({ data: null, error: { message: 'down' } })
  await expect(WaiverService.getClaimOrder('L')).rejects.toThrow('Failed to load the waiver order')
})
