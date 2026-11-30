import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'

/** POST /api/draft/create validates its body with createDraftRequestSchema. */

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_host' }),
}))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('bcryptjs', () => ({ default: { hash: async () => 'hash' } }))
// Like the real resolver: keyed by normalised name and by id.
const defaultResolver = async () => new Map(Array.from({ length: 60 }, (_, i) => {
  const entry = { id: String(i + 1), name: `mon${i + 1}` }
  return [[entry.name, entry], [entry.id, entry]] as const
}).flat())
let resolverImpl: () => Promise<Map<string, { id: string; name: string }>> = defaultResolver

// 60 species at 5 points: enough for 8 teams x 6 picks on a 100-point budget.
vi.mock('@/lib/server-format-pool', () => {
  const entries = Array.from({ length: 60 }, (_, i) => ({ id: String(i + 1), name: `mon${i + 1}`, cost: 5 }))
  return {
    getServerFormatPool: async () => ({ ids: entries.map((e) => e.id), entries }),
    getServerSpeciesResolver: () => resolverImpl(),
  }
})

const inserts: Record<string, unknown[]> = {}
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {}
      builder.insert = (row: unknown) => { (inserts[table] ??= []).push(row); return builder }
      builder.select = () => builder
      builder.delete = () => builder
      builder.eq = () => builder
      builder.single = async () => ({ data: { id: `${table}-1` }, error: null })
      builder.then = (resolve: (v: unknown) => void) => resolve({ error: null })
      return builder
    },
  }),
}))

import { POST } from '@/app/api/draft/create/route'

// Exactly what src/app/create-draft/page.tsx sends for a default points draft.
function pagePayload() {
  return {
    name: "Ash's Draft",
    hostName: 'Ash',
    teamName: 'Team Ash',
    settings: {
      maxTeams: 8,
      draftType: 'points',
      timeLimit: 3600,
      pokemonPerTeam: 6,
      budgetPerTeam: 100,
      formatId: 'vgc-reg-h',
      scoringSystem: 'budget',
      tierConfig: undefined,
      createLeague: false,
      splitIntoConferences: false,
      leagueWeeks: null,
    },
    isPublic: true,
    description: null,
    tags: null,
    password: null,
    customFormat: undefined,
  }
}

function create(body: unknown) {
  return POST(new NextRequest('http://localhost/api/draft/create', {
    method: 'POST',
    body: JSON.stringify(body),
  }))
}

describe('/api/draft/create body validation', () => {
  it('accepts the create-draft page payload', async () => {
    const res = await create(pagePayload())
    expect(res.status).toBe(200)
    expect(inserts.drafts?.length).toBeGreaterThan(0)
  })

  it('rejects a fractional timeLimit', async () => {
    const body = pagePayload()
    body.settings.timeLimit = 0.2
    expect((await create(body)).status).toBe(400)
  })

  it('rejects a non-numeric budget', async () => {
    const body = { ...pagePayload(), settings: { ...pagePayload().settings, budgetPerTeam: 'abc' } }
    expect((await create(body)).status).toBe(400)
  })

  it('rejects a password longer than bcrypt hashes', async () => {
    expect((await create({ ...pagePayload(), isPublic: false, password: 'x'.repeat(100) })).status).toBe(400)
  })

  it('rejects an oversized or offensive public name', async () => {
    expect((await create({ ...pagePayload(), name: 'x'.repeat(10_000) })).status).toBe(400)
    expect((await create({ ...pagePayload(), name: "Hitler's Draft" })).status).toBe(400)
  })

  it('rejects more than 10 tags', async () => {
    expect((await create({ ...pagePayload(), tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })).status).toBe(400)
  })

  it('rejects a built-in pool smaller than teams x picks', async () => {
    const body = pagePayload()
    body.settings.maxTeams = 11 // 11 x 6 = 66 > 60
    const res = await create(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(
      'This pool has 60 Pokemon, but 11 teams x 6 picks needs 66+. Add Pokemon to the pool, or lower the number of teams or picks per team.',
    )
  })

  it('rejects a custom pool whose cheapest roster exceeds the budget (prod case)', async () => {
    const pricing = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`mon${i + 1}`, 15]))
    const body = {
      ...pagePayload(),
      settings: { ...pagePayload().settings, maxTeams: 4, pokemonPerTeam: 11, formatId: 'custom' },
      customFormat: { name: 'Custom', description: 'x', pokemonPricing: pricing },
    }
    const res = await create(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('Each team needs at least 165 points to draft 11 Pokemon')
  })

  it('drops custom names missing from the dex before counting the pool', async () => {
    const pricing: Record<string, number> = Object.fromEntries(Array.from({ length: 47 }, (_, i) => [`mon${i + 1}`, 1]))
    pricing.Urshifu = 1 // not in the dex index: 47 recognised < 8 x 6
    const body = {
      ...pagePayload(),
      settings: { ...pagePayload().settings, formatId: 'custom' },
      customFormat: { name: 'Custom', description: 'x', pokemonPricing: pricing },
    }
    const res = await create(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/^This pool has 47 Pokemon, but 8 teams x 6 picks needs 48\+/)
  })

  it('stores only dex-resolvable custom keys as settings.customPoolKeys', async () => {
    const pricing: Record<string, number> = Object.fromEntries(Array.from({ length: 48 }, (_, i) => [`Mon${i + 1}`, 1]))
    pricing.Urshifu = 1 // unknown to the dex: kept in pricing, left out of the pool
    const res = await create({
      ...pagePayload(),
      settings: { ...pagePayload().settings, formatId: 'custom' },
      customFormat: { name: 'Custom', description: 'x', pokemonPricing: pricing },
    })
    expect(res.status).toBe(200)
    const settings = (inserts.drafts!.at(-1) as { settings: { customPoolKeys?: string[] } }).settings
    expect(settings.customPoolKeys).toHaveLength(48)
    expect(settings.customPoolKeys).toContain('Mon1')
    expect(settings.customPoolKeys).not.toContain('Urshifu')
  })

  it('does not count numeric keys or duplicates toward the pool (feasibility or customPoolKeys)', async () => {
    const pricing: Record<string, number> = Object.fromEntries(Array.from({ length: 47 }, (_, i) => [`mon${i + 1}`, 1]))
    pricing.Mon1 = 1 // duplicate of mon1 after normalising
    pricing['48'] = 1 // dex id 48 resolves, but no pick name can match "48"
    const res = await create({
      ...pagePayload(),
      settings: { ...pagePayload().settings, formatId: 'custom' },
      customFormat: { name: 'Custom', description: 'x', pokemonPricing: pricing },
    })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/^This pool has 47 Pokemon/)
  })

  it('does not set customPoolKeys for a built-in format', async () => {
    expect((await create(pagePayload())).status).toBe(200)
    const settings = (inserts.drafts!.at(-1) as { settings: Record<string, unknown> }).settings
    expect(settings.customPoolKeys).toBeUndefined()
  })

  it('does not block a tiered built-in draft whose default tiers are partly empty', async () => {
    const { DEFAULT_TIER_CONFIG } = await import('@/lib/tier-utils')
    const body = {
      ...pagePayload(),
      settings: { ...pagePayload().settings, draftType: 'tiered', scoringSystem: 'tiered', tierConfig: { tiers: DEFAULT_TIER_CONFIG } },
    }
    // Every mock Pokemon costs 5 (C Tier), so S/A/B/D/E are empty: warning only.
    expect((await create(body)).status).toBe(200)
  })

  it('fails closed (503, nothing inserted) when the dex cannot be loaded for a custom pool', async () => {
    resolverImpl = async () => { throw new Error('catalogue missing') }
    try {
      const before = inserts.custom_formats?.length ?? 0
      const draftsBefore = inserts.drafts?.length ?? 0
      const pricing = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`mon${i + 1}`, 1]))
      const res = await create({
        ...pagePayload(),
        settings: { ...pagePayload().settings, formatId: 'custom' },
        customFormat: { name: 'Custom', description: 'x', pokemonPricing: pricing },
      })
      expect(res.status).toBe(503)
      expect((await res.json()).error).toBe("Couldn't verify the custom Pokemon pool right now. Please try again.")
      expect(inserts.custom_formats?.length ?? 0).toBe(before)
      expect(inserts.drafts?.length ?? 0).toBe(draftsBefore)
    } finally {
      resolverImpl = defaultResolver
    }
  })
})
