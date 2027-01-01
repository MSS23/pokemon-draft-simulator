import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/** PUT /api/draft/[id]/rules and /api/draft/[id]/tera-captains: who may write, and what. */

let userId: string | null = 'user_host'
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId }) }))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const DRAFT = '11111111-1111-4111-8111-111111111111'
const TEAM_A = '22222222-2222-4222-8222-222222222222'
const TEAM_B = '33333333-3333-4333-8333-333333333333'
const PICK = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`

let settings: Record<string, unknown>
let merges: Array<{ patch: Record<string, unknown>; deep: boolean }>
/** Settings saved by compare-and-set; `version` stands in for drafts.updated_at. */
let saves: Record<string, unknown>[]
let version: number
let tradedAway: string[]
let picksFail: boolean
let onPicksRead: (() => void) | null
const tables = (): Record<string, unknown[]> => ({
  drafts: [{ id: DRAFT, host_id: 'user_host', status: 'completed', settings, updated_at: `v${version}` }],
  leagues: [{ draft_id: DRAFT, settings: { commissionerId: 'user_commish' } }],
  teams: [
    { id: TEAM_A, owner_id: 'user_coach', draft_id: DRAFT },
    { id: TEAM_B, owner_id: 'user_rival', draft_id: DRAFT },
  ],
  picks: [
    { id: PICK(1), team_id: TEAM_A, draft_id: DRAFT, pokemon_name: 'Garchomp', cost: 15 },
    { id: PICK(2), team_id: TEAM_A, draft_id: DRAFT, pokemon_name: 'Rotom-Wash', cost: 8 },
    { id: PICK(3), team_id: TEAM_A, draft_id: DRAFT, pokemon_name: 'Incineroar', cost: 12 },
    { id: PICK(4), team_id: TEAM_B, draft_id: DRAFT, pokemon_name: 'Amoonguss', cost: 6 },
    { id: PICK(5), team_id: TEAM_A, draft_id: DRAFT, pokemon_name: 'Sinistcha', cost: 7 },
  ].map(p => (tradedAway.includes(p.id) ? { ...p, team_id: TEAM_B } : p)),
})

vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      let rows = tables()[table] ?? []
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = (col: string, val: unknown) => { rows = rows.filter(r => (r as Record<string, unknown>)[col] === val); return q }
      let patch: { settings: Record<string, unknown> } | null = null
      q.update = (p: { settings: Record<string, unknown> }) => { patch = p; return q }
      q.maybeSingle = async () => ({ data: structuredClone(rows[0] ?? null), error: null })
      q.then = (resolve: (v: unknown) => void) => {
        if (table === 'picks') {
          if (picksFail) return resolve({ data: null, error: { message: 'timeout' } })
          onPicksRead?.()
        }
        if (patch && rows.length) { settings = patch.settings; version++; saves.push(patch.settings) }
        resolve({ data: rows, error: null })
      }
      return q
    },
    rpc: async (_fn: string, args: { p_patch: Record<string, unknown>; p_deep: boolean }) => {
      merges.push({ patch: args.p_patch, deep: args.p_deep })
      settings = { ...settings, ...args.p_patch }
      return { data: settings, error: null }
    },
  }),
}))

import { PUT as putRules } from '@/app/api/draft/[id]/rules/route'
import { PUT as putCaptains } from '@/app/api/draft/[id]/tera-captains/route'

const call = (handler: typeof putRules, body: unknown) =>
  handler(new NextRequest(`http://localhost/api/draft/${DRAFT}/x`, { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id: DRAFT }) })

beforeEach(() => {
  userId = 'user_host'
  settings = { formatId: 'vgc-reg-md', timeLimit: 3600, teamSheets: { [TEAM_B]: [] }, teraCaptains: { enabled: true, ineligiblePokemon: ['Terapagos'] } }
  merges = []
  saves = []
  version = 1
  tradedAway = []
  picksFail = false
  onPicksRead = null
})

describe('PUT /api/draft/[id]/rules', () => {
  const bans = [{ id: 'b1', scope: { kind: 'all' }, target: 'move', values: ['Last Respects'] }]

  it('lets the host save complex bans and only merges the rule keys', async () => {
    const res = await call(putRules, { complexBans: bans })
    expect(res.status).toBe(200)
    expect(merges).toEqual([{ patch: { complexBans: bans }, deep: false }])
    expect((await res.json()).rules.complexBans).toHaveLength(1)
  })

  it('lets the league commissioner save night pause', async () => {
    userId = 'user_commish'
    const quietHours = { start: '22:00', end: '07:00', timeZone: 'Europe/London' }
    const res = await call(putRules, { quietHours })
    expect(res.status).toBe(200)
    expect((await res.json()).rules.quietHours).toEqual(quietHours)
  })

  it('rejects a coach who is neither host nor commissioner', async () => {
    userId = 'user_coach'
    expect((await call(putRules, { complexBans: bans })).status).toBe(403)
    expect(merges).toEqual([])
  })

  it('rejects a signed-out caller', async () => {
    userId = null
    expect((await call(putRules, { complexBans: bans })).status).toBe(401)
  })

  it('rejects an invalid body with 400 and writes nothing', async () => {
    for (const body of [
      { complexBans: [{ id: 'b', scope: { kind: 'all' }, target: 'weather', values: ['Rain'] }] },
      { teraCaptains: { enabled: true, captainsPerTeam: 9 } },
      { quietHours: { start: '25:00', end: '07:00', timeZone: 'Europe/London' } },
      { formePricing: { mode: 'separate' } },
      { teamSheets: {} },
      {},
    ]) {
      expect((await call(putRules, body)).status).toBe(400)
    }
    expect(merges).toEqual([])
  })
})

describe('PUT /api/draft/[id]/tera-captains', () => {
  it('saves the owner’s valid declaration for their own team only', async () => {
    userId = 'user_coach'
    const res = await call(putCaptains, { teamId: TEAM_A, pickIds: [PICK(1), PICK(2)] })
    expect(res.status).toBe(200)
    expect(Object.keys(settings.teraCaptainDeclarations as object)).toEqual([TEAM_A])
    expect(settings).toMatchObject({ timeLimit: 3600, teamSheets: { [TEAM_B]: [] } })
  })

  it('stops a coach declaring for another team', async () => {
    userId = 'user_coach'
    expect((await call(putCaptains, { teamId: TEAM_B, pickIds: [PICK(4), PICK(1)] })).status).toBe(403)
    expect(saves).toEqual([])
  })

  it('rejects captains that are not on the team', async () => {
    userId = 'user_coach'
    const res = await call(putCaptains, { teamId: TEAM_A, pickIds: [PICK(1), PICK(4)] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Choose captains from your own roster.')
  })

  it('rejects a pair over the 25-point cap', async () => {
    userId = 'user_coach'
    const res = await call(putCaptains, { teamId: TEAM_A, pickIds: [PICK(1), PICK(3)] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Your captains cost 27 pts together; the cap is 25.')
  })

  it('refuses when the rule is off or declarations are closed', async () => {
    userId = 'user_coach'
    settings = { ...settings, teraCaptains: null }
    expect((await call(putCaptains, { teamId: TEAM_A, pickIds: [PICK(1), PICK(2)] })).status).toBe(409)
    settings = { ...settings, teraCaptains: { enabled: true, declarationDeadline: '2020-01-01T00:00:00Z' } }
    expect((await call(putCaptains, { teamId: TEAM_A, pickIds: [PICK(1), PICK(2)] })).status).toBe(409)
    expect(saves).toEqual([])
  })

  it('rejects a malformed body with 400', async () => {
    userId = 'user_coach'
    expect((await call(putCaptains, { teamId: 'nope', pickIds: [] })).status).toBe(400)
  })
})

describe('Tera Captains after the deadline', () => {
  const declared = () => (settings.teraCaptainDeclarations as Record<string, { pickIds: string[] }>)[TEAM_A].pickIds
  const put = (...pickIds: string[]) => call(putCaptains, { teamId: TEAM_A, pickIds })
  beforeEach(() => {
    userId = 'user_coach'
    settings = {
      ...settings,
      teraCaptains: { enabled: true, declarationDeadline: '2020-01-01T00:00:00Z' },
      teraCaptainDeclarations: { [TEAM_A]: { pickIds: [PICK(1), PICK(2)], declaredAt: '2019-12-01T00:00:00Z' } },
    }
  })

  it('lets the coach replace a captain that left the team, and then closes again', async () => {
    tradedAway = [PICK(1)]
    expect((await put(PICK(2), PICK(3))).status).toBe(200)
    expect(declared()).toEqual([PICK(2), PICK(3)])
    expect((await put(PICK(2), PICK(5))).status).toBe(409)
    expect(declared()).toEqual([PICK(2), PICK(3)])
  })

  it('keeps the captain that is still on the team, and the caps', async () => {
    tradedAway = [PICK(2)]
    expect((await put(PICK(3), PICK(5))).status).toBe(400)
    const over = await put(PICK(1), PICK(3))
    expect(over.status).toBe(400)
    expect((await over.json()).error).toBe('Your captains cost 27 pts together; the cap is 25.')
    expect(saves).toEqual([])
  })

  it('stays closed while every captain is on the team', async () => {
    expect((await put(PICK(1), PICK(5))).status).toBe(409)
  })

  it('fills one open slot once when two saves cross', async () => {
    tradedAway = [PICK(1)]
    onPicksRead = () => {
      onPicksRead = null
      settings = { ...settings, teraCaptainDeclarations: { [TEAM_A]: { pickIds: [PICK(2), PICK(5)], declaredAt: '2026-12-31T00:00:00Z' } } }
      version++
    }
    expect((await put(PICK(2), PICK(3))).status).toBe(409)
    expect(declared()).toEqual([PICK(2), PICK(5)])
  })

  it('does not take a failed roster read for captains that left', async () => {
    picksFail = true
    expect((await put(PICK(3), PICK(5))).status).toBe(500)
    expect(saves).toEqual([])
  })
})
