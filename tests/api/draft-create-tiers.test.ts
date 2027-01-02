import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { DEFAULT_TIER_CONFIG } from '@/lib/tier-utils'

/** POST /api/draft/create: per-tier shortages block custom pools, warn for built-ins. */

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_host' }),
}))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('bcryptjs', () => ({ default: { hash: async () => 'hash' } }))

// 60 species at 5 points: every one lands in DEFAULT_TIER_CONFIG's C Tier.
vi.mock('@/lib/server-format-pool', () => {
  const entries = Array.from({ length: 60 }, (_, i) => ({ id: String(i + 1), name: `mon${i + 1}`, cost: 5 }))
  return {
    getServerFormatPool: async () => ({ ids: entries.map((e) => e.id), entries }),
    getServerSpeciesResolver: async () => new Map(entries.map((e) => [e.name, { id: e.id, name: e.name }])),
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
      builder.is = () => builder
      builder.gte = () => builder
      builder.limit = () => builder
      builder.order = () => builder
      builder.update = () => builder
      builder.single = async () => ({ data: { id: `${table}-1` }, error: null })
      builder.then = (resolve: (v: unknown) => void) => resolve({ error: null })
      return builder
    },
  }),
}))

import { POST } from '@/app/api/draft/create/route'

function tieredPayload(customFormat?: { name: string; description: string; pokemonPricing: Record<string, number> }) {
  return {
    name: "Ash's Draft",
    hostName: 'Ash',
    teamName: 'Team Ash',
    settings: {
      maxTeams: 8,
      draftType: 'tiered',
      timeLimit: 3600,
      pokemonPerTeam: 6,
      budgetPerTeam: 100,
      formatId: customFormat ? 'custom' : 'vgc-reg-h',
      scoringSystem: 'tiered',
      tierConfig: { tiers: DEFAULT_TIER_CONFIG },
      createLeague: false,
      splitIntoConferences: false,
      leagueWeeks: null,
    },
    isPublic: true,
    description: null,
    tags: null,
    password: null,
    customFormat,
  }
}

function create(body: unknown) {
  return POST(new NextRequest('http://localhost/api/draft/create', {
    method: 'POST',
    body: JSON.stringify(body),
  }))
}

describe('/api/draft/create tier capacity', () => {
  it('rejects a custom pool with every Pokemon in one tier (tier caps allow 1 pick per team)', async () => {
    const pricing = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`mon${i + 1}`, 5]))
    const draftsBefore = inserts.drafts?.length ?? 0
    const res = await create(tieredPayload({ name: 'Custom', description: 'x', pokemonPricing: pricing }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('S Tier has 0 Pokemon but 8 teams x 1 slot need 8; rosters cannot fill.')
    expect(inserts.drafts?.length ?? 0).toBe(draftsBefore)
  })

  it('still allows the same tier shortage on a built-in format (warning only)', async () => {
    expect((await create(tieredPayload())).status).toBe(200)
  })
})
