/** Hiding a format from new drafts must not touch the drafts that already use it. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ rpc: vi.fn(async () => ({ data: 'c', error: null })), saved: [] as { pokemon_id: string; cost: number }[] }))
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: db.rpc, from: (table: string) => {
  const one: Record<string, object> = {
    teams: { budget_remaining: 50, draft_id: 'd' }, picks: { cost: 10, pokemon_id: '25' }, drafts: { settings: { formatId: 'vgc-reg-h' }, custom_format_id: null }, leagues: { settings: { allowInSeasonWaivers: true } },
    waiver_claims: { id: 'c', league_id: 'l', team_id: 't', claimed_pokemon_id: '445', claimed_pokemon_name: 'Garchomp', status: 'completed' },
  }
  const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: table === 'pokemon_tiers' ? db.saved : [], count: 0, error: null }).then(done) }
  for (const m of ['select', 'eq', 'in', 'order', 'limit', 'neq', 'range']) q[m] = () => q
  q.single = q.maybeSingle = async () => ({ data: one[table] ?? null, error: null })
  return q
} } }))
vi.mock('@/lib/discord-notify', () => ({ notifyDiscord: vi.fn() }))
vi.mock('@/lib/league-broadcast', () => ({ broadcastLeagueUpdate: async () => {} }))

import { getFormatById, isFormatOffered, OFFERED_FORMATS, POKEMON_FORMATS } from '@/lib/formats'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { WaiverService } from '@/lib/waiver-service'

/** Pool size and a hash of every "id:cost", taken from main at d5b7610. A change here reprices running drafts. */
const MAIN: [string, number, string][] = [
  ['vgc-reg-a', 81, 'c131d7c5e3398035'],
  ['vgc-reg-h', 630, '7eb2c23f7550340b'],
  ['vgc-reg-i', 1001, '61e02c13ea5a3a3a'],
  ['vgc-reg-ma', 186, '90af3bd493b8a168'],
  ['vgc-reg-mb', 208, 'dd0656823f2831d4'],
  ['vgc-reg-mc', 231, '6e9dca6f39672d72'],
  ['vgc-reg-md', 254, 'bb818f291a1243fd'],
  ['vgc-reg-c', 104, '0cf5d76f1af65ffe'],
  ['vgc-reg-e', 976, '3ba092569a105bd3'],
  ['vgc-reg-f', 976, '3be13dd8b774a0d1'],
  ['vgc-reg-g', 976, '7f7f5f5bf37b4556'],
  ['gen9-ou', 1025, 'd6d238f56ecddd43'],
  ['gen6-ou', 721, '7a1188903586c559'],
  ['gen6-ru', 721, '984042763178cd6e'],
  ['budget-balanced', 904, 'b593730dbeeaa200'],
  ['unrestricted', 1025, '976b623addc91efe'],
]
const hash = (pool: { id: string; cost: number }[]) =>
  createHash('sha256').update(pool.map((p) => `${p.id}:${p.cost}`).sort().join()).digest('hex').slice(0, 16)

afterEach(() => vi.unstubAllGlobals())

it.each(MAIN)('%s: server and browser give the pool and prices main gives', async (id, size, expected) => {
  vi.stubGlobal('fetch', async (url: string) => new Response(await readFile(join(process.cwd(), 'public', String(url)), 'utf8')))
  const [server, browser] = [(await getServerFormatPool(id)).entries, await fetchPokemonForFormat(id)]
  expect([server.length, hash(server), hash(browser)]).toEqual([size, expected, expected])
})

it('hides only the four flat-priced formats, and every one of them still resolves', () => {
  const hidden = POKEMON_FORMATS.filter((f) => !isFormatOffered(f.id)).map((f) => f.id)
  expect(hidden.sort()).toEqual(['gen6-ou', 'gen6-ru', 'gen9-ou', 'vgc-reg-h'])
  for (const id of hidden) expect(getFormatById(id)?.id).toBe(id)
  expect(MAIN.map(([id]) => id).sort()).toEqual(POKEMON_FORMATS.map((f) => f.id).sort())
})

it('no offered format charges nearly everyone the same', async () => {
  for (const { id } of OFFERED_FORMATS) {
    const costs = (await getServerFormatPool(id)).entries.map((e) => e.cost)
    const most = Math.max(...[...new Set(costs)].map((c) => costs.filter((x) => x === c).length))
    expect(most / costs.length, id).toBeLessThan(0.5)
  }
})

it('a free-agent claim in a hidden format goes through at the price shown', async () => {
  const garchomp = (await getServerFormatPool('vgc-reg-h')).entries.find((e) => e.id === '445')!
  db.saved = [{ pokemon_id: '445', cost: garchomp.cost }]
  await WaiverService.claimPokemon('l', 't', '445', 'Garchomp', garchomp.cost, 'pick')
  expect(db.rpc).toHaveBeenCalledWith('process_waiver_claim', expect.objectContaining({ p_pokemon_id: '445', p_pokemon_cost: garchomp.cost }))
})
