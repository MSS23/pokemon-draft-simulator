// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/draft/[id]/import-rosters/route'

type Row = Record<string, unknown>

/** In-memory service-role client: select/eq/order/maybeSingle, insert (with UNIQUE (draft_id, pokemon_id) on picks) and update. */
function fakeDb(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: [string, unknown][] = []
      let op: { kind: 'select' } | { kind: 'insert'; rows: Row[] } | { kind: 'update'; patch: Row } = { kind: 'select' }
      const run = (): { data?: Row[]; error: { code: string; message: string } | null } => {
        const rows = (tables[table] ??= [])
        const match = (r: Row) => filters.every(([c, v]) => r[c] === v)
        if (op.kind === 'insert') {
          const incoming = op.rows
          if (table === 'picks' && incoming.some(n => rows.some(r => r.draft_id === n.draft_id && r.pokemon_id === n.pokemon_id))) {
            return { error: { code: '23505', message: 'duplicate key' } }
          }
          rows.push(...incoming.map(r => ({ ...r })))
          return { error: null }
        }
        if (op.kind === 'update') {
          const patch = op.patch
          rows.filter(match).forEach(r => Object.assign(r, patch))
          return { error: null }
        }
        return { data: rows.filter(match).map(r => ({ ...r })), error: null }
      }
      const q = {
        select: () => q,
        order: () => q,
        range: () => q,
        eq: (c: string, v: unknown) => { filters.push([c, v]); return q },
        insert: (rows: Row[]) => { op = { kind: 'insert', rows }; return q },
        update: (patch: Row) => { op = { kind: 'update', patch }; return q },
        maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } },
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
      }
      return q
    },
  }
}

const DRAFT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const T1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const T2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

let userId: string | null
let tables: Record<string, Row[]>
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId }) }))
vi.mock('@/lib/supabase-server', () => ({ createServiceRoleClient: () => fakeDb(tables) }))

const ctx = { params: Promise.resolve({ id: DRAFT }) }
const post = (body: unknown) => POST(new NextRequest(`http://localhost/api/draft/${DRAFT}/import-rosters`, { method: 'POST', body: JSON.stringify(body) }), ctx)

const rosters = [
  { teamId: T1, pokemon: [{ id: '445', name: 'Garchomp', cost: 20 }, { id: '10009', name: 'Rotom-Wash', cost: 15 }] },
  // Garchomp is Ash's; Gholdengo has no sheet price, so the pool price (25) is used.
  { teamId: T2, pokemon: [{ id: '445', name: 'Garchomp', cost: 18 }, { id: '1000', name: 'Gholdengo' }] },
]

beforeEach(() => {
  userId = 'user_host'
  tables = {
    drafts: [{ id: DRAFT, host_id: 'user_host', status: 'completed', budget_per_team: 100 }],
    leagues: [{ id: 'league-1', draft_id: DRAFT, settings: { commissionerId: 'user_comm' } }],
    teams: [
      { id: T1, draft_id: DRAFT, name: 'Ash', budget_remaining: 80, abbreviation: 'ASH', coach_display_name: 'Ash K', draft_order: 1 },
      { id: T2, draft_id: DRAFT, name: 'Misty', budget_remaining: 81, abbreviation: null, coach_display_name: null, draft_order: 2 },
    ],
    picks: [
      { draft_id: DRAFT, team_id: T1, pokemon_id: '445', pokemon_name: 'Garchomp', cost: 20, pick_order: 1 },
      { draft_id: DRAFT, team_id: T2, pokemon_id: '983', pokemon_name: 'Kingambit', cost: 19, pick_order: 2 },
    ],
    pokemon_tiers: [{ draft_id: DRAFT, pokemon_id: '1000', cost: 25 }],
  }
})

const snapshot = () => JSON.parse(JSON.stringify({ picks: tables.picks, teams: tables.teams }))

describe('import-rosters route', () => {
  it('refuses signed-out users and anyone who is not the host or commissioner, writing nothing', async () => {
    const before = snapshot()
    userId = null
    expect((await post({ dryRun: false, rosters })).status).toBe(401)
    userId = 'user_coach'
    const res = await post({ dryRun: false, rosters })
    expect(res.status).toBe(403)
    expect((await GET(new NextRequest(`http://localhost/api/draft/${DRAFT}/import-rosters`), ctx)).status).toBe(403)
    expect(snapshot()).toEqual(before)
  })

  it('lets the league commissioner list the teams and budget', async () => {
    userId = 'user_comm'
    const res = await GET(new NextRequest(`http://localhost/api/draft/${DRAFT}/import-rosters`), ctx)
    expect(await res.json()).toEqual({
      status: 'completed',
      budgetPerTeam: 100,
      teams: [
        { id: T1, name: 'Ash', abbreviation: 'ASH', coachDisplayName: 'Ash K' },
        { id: T2, name: 'Misty', abbreviation: null, coachDisplayName: null },
      ],
    })
  })

  it('dry run returns exactly what Apply would do and writes nothing', async () => {
    const before = snapshot()
    const res = await post({ dryRun: true, rosters })
    expect(res.status).toBe(200)
    const { plan } = await res.json()
    expect(plan).toEqual({
      inserts: [
        { team_id: T1, pokemon_id: '10009', pokemon_name: 'Rotom-Wash', cost: 15, tier_name: null, pick_order: 3, round: 0 },
        { team_id: T2, pokemon_id: '1000', pokemon_name: 'Gholdengo', cost: 25, tier_name: null, pick_order: 4, round: 0 },
      ],
      alreadyOnTeam: [{ teamId: T1, pokemonId: '445', pokemonName: 'Garchomp' }],
      conflicts: [{ teamId: T2, pokemonId: '445', pokemonName: 'Garchomp', ownerTeamId: T1, ownerTeamName: 'Ash' }],
      budgets: [
        { teamId: T1, teamName: 'Ash', before: 80, after: 65 },
        { teamId: T2, teamName: 'Misty', before: 81, after: 56 },
      ],
    })
    expect(snapshot()).toEqual(before)
  })

  it('applies additively, never moves a conflict, and a second Apply changes nothing', async () => {
    userId = 'user_comm'
    const first = await (await post({ dryRun: false, rosters })).json()
    expect(first.plan.inserts).toHaveLength(2)
    const afterFirst = snapshot()
    expect(afterFirst.picks.map((p: Row) => [p.team_id, p.pokemon_name])).toEqual([
      [T1, 'Garchomp'], [T2, 'Kingambit'], [T1, 'Rotom-Wash'], [T2, 'Gholdengo'],
    ])
    expect(afterFirst.teams.map((t: Row) => t.budget_remaining)).toEqual([65, 56])

    const second = await (await post({ dryRun: false, rosters })).json()
    expect(second.plan.inserts).toEqual([])
    expect(second.plan.budgets).toEqual([])
    expect(second.plan.conflicts).toHaveLength(1)
    expect(snapshot()).toEqual(afterFirst)
  })

  it('finishes the budgets of an earlier Apply that stopped after inserting the picks', async () => {
    await post({ dryRun: false, rosters })
    tables.teams.forEach(t => { t.budget_remaining = 100 })
    const { plan } = await (await post({ dryRun: false, rosters })).json()
    expect(plan.inserts).toEqual([])
    expect(tables.teams.map(t => t.budget_remaining)).toEqual([65, 56])
  })

  it('refuses a live draft, an unknown team and a malformed body', async () => {
    expect((await post({ dryRun: true, rosters: [{ teamId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', pokemon: [{ id: '1', name: 'Bulbasaur' }] }] })).status).toBe(400)
    expect((await post({ dryRun: true, rosters: [{ teamId: T1, pokemon: [{ id: 'abc', name: 'x' }] }] })).status).toBe(400)
    tables.drafts[0].status = 'active'
    expect((await post({ dryRun: true, rosters })).status).toBe(409)
  })
})
