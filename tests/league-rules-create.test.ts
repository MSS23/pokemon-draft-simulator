import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/** POST /api/draft/create stores power-rules only when turned on, and builds the forme pool. */

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'user_host' }) }))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('bcryptjs', () => ({ default: { hash: async () => 'hash' } }))

const entries = Array.from({ length: 60 }, (_, i) => ({ id: String(i + 1), name: `mon${i + 1}`, cost: 5 }))
vi.mock('@/lib/server-format-pool', () => ({
  getServerFormatPool: async () => ({ ids: entries.map((e) => e.id), entries }),
  getServerSpeciesResolver: async () => new Map(),
}))
// One Mega for mon1, priced by the commissioner.
vi.mock('@/lib/league-rules/server-formes', () => ({
  applyServerFormePricing: async (_f: string, pool: { ids: string[]; entries: typeof entries }, pricing: { prices: Record<string, number> }) => ({
    pool: { ids: [...pool.ids, '10001'], entries: [...pool.entries, { id: '10001', name: 'mon1-mega', cost: pricing.prices['mon1-mega'] ?? 9 }] },
    groups: { 1: 'mon1', 10001: 'mon1' },
  }),
}))

let inserts: Record<string, unknown[]>
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {}
      builder.insert = (row: unknown) => { (inserts[table] ??= []).push(row); return builder }
      builder.select = () => builder
      builder.delete = () => builder
      builder.eq = () => builder
      builder.is = () => builder
      builder.gte = () => builder
      builder.limit = () => builder
      builder.order = () => builder
      builder.single = async () => ({ data: { id: `${table}-1` }, error: null })
      builder.then = (resolve: (v: unknown) => void) => resolve({ error: null })
      return builder
    },
  }),
}))

import { POST } from '@/app/api/draft/create/route'

const payload = (settings: Record<string, unknown> = {}) => ({
  name: "Ash's Draft",
  hostName: 'Ash',
  teamName: 'Team Ash',
  settings: { maxTeams: 8, draftType: 'points', timeLimit: 3600, pokemonPerTeam: 6, budgetPerTeam: 100, formatId: 'vgc-reg-md', ...settings },
})
const create = (body: unknown) => POST(new NextRequest('http://localhost/api/draft/create', { method: 'POST', body: JSON.stringify(body) }))
const draftSettings = () => (inserts.drafts[0] as { settings: Record<string, unknown> }).settings

beforeEach(() => { inserts = {} })

describe('create draft', () => {
  it('returns the draft UUID and stores where the league battles', async () => {
    const res = await create(payload({ matchPlatform: 'switch' }))
    expect(await res.json()).toMatchObject({ draftUuid: 'drafts-1' })
    expect(draftSettings().matchPlatform).toBe('switch')
    expect((await create(payload({ matchPlatform: 'gameboy' }))).status).toBe(400)
  })
})

describe('create draft with power-rules', () => {
  it('stores no power-rule keys when none is turned on', async () => {
    expect((await create(payload())).status).toBe(200)
    const s = draftSettings()
    expect(s.teraCaptains).toBeUndefined()
    expect(s.formePricing).toBeUndefined()
    expect(s.complexBans).toBeUndefined()
    expect((inserts.pokemon_tiers[0] as unknown[]).length).toBe(60)
  })

  it('stores Tera Captains and complex bans when set', async () => {
    const bans = [{ id: 'b1', scope: { kind: 'all' }, target: 'move', values: ['Last Respects'] }]
    expect((await create(payload({ teraCaptains: { enabled: true, captainsPerTeam: 2, maxCombinedPoints: 25 }, complexBans: bans }))).status).toBe(200)
    expect(draftSettings().teraCaptains).toMatchObject({ enabled: true, captainsPerTeam: 2, maxCombinedPoints: 25 })
    expect(draftSettings().complexBans).toEqual(bans)
  })

  it('drops Tera Captains that are switched off', async () => {
    expect((await create(payload({ teraCaptains: { enabled: false } }))).status).toBe(200)
    expect(draftSettings().teraCaptains).toBeUndefined()
  })

  it('separate forme pricing adds the formes to the pool, prices and exclusivity groups', async () => {
    const res = await create(payload({ formePricing: { mode: 'separate', exclusive: true, prices: { 'mon1-mega': 20 } } }))
    expect(res.status).toBe(200)
    const s = draftSettings()
    expect(s.allowedPokemonIds).toContain('10001')
    expect(s.formePricing).toEqual({ mode: 'separate', exclusive: true, prices: { 'mon1-mega': 20 }, groups: { 1: 'mon1', 10001: 'mon1' } })
    const tiers = inserts.pokemon_tiers[0] as Array<{ pokemon_id: string; cost: number }>
    expect(tiers.find((t) => t.pokemon_id === '10001')?.cost).toBe(20)
  })

  it('rejects separate forme pricing for auctions and custom pools', async () => {
    expect((await create(payload({ draftType: 'auction', formePricing: { mode: 'separate' } }))).status).toBe(400)
    expect((await create({ ...payload({ formePricing: { mode: 'separate' } }), customFormat: { name: 'c', description: '', pokemonPricing: { mon1: 5 } } })).status).toBe(400)
  })

  it('rejects malformed power-rules', async () => {
    expect((await create(payload({ complexBans: [{ id: 'b', scope: { kind: 'all' }, target: 'move', values: [] }] }))).status).toBe(400)
    expect((await create(payload({ teraCaptains: { enabled: true, teraBannedTypes: ['Plasma'] } }))).status).toBe(400)
  })
})
