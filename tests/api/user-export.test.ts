import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

let userId: string | null = 'user_1'
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId }),
  clerkClient: async () => ({
    users: { getUser: async () => ({ emailAddresses: [{ emailAddress: 'a@b.c' }] }) },
  }),
}))

interface Call { table: string; ops: Array<[string, ...unknown[]]> }
type Res = { data?: unknown; error?: { message: string; code?: string } | null }

let resolveFn: (c: Call) => Res
let calls: Call[] = []

// Like Supabase: at most 1,000 rows a request, whatever was asked for, and no order unless one is given.
const ROW_CAP = 1000
function serve(call: Call): Res {
  const res = resolveFn(call)
  if (!Array.isArray(res.data)) return res
  const op = (name: string) => call.ops.find(o => o[0] === name)
  const key = op('order')?.[1] as string | undefined
  let rows = res.data as Record<string, string>[]
  if (key) rows = [...rows].sort((a, b) => (a[key] < b[key] ? -1 : 1))
  const after = op('gt')
  if (after) rows = rows.filter(row => row[after[1] as string] > (after[2] as string))
  return { ...res, data: rows.slice(0, Math.min(ROW_CAP, (op('limit')?.[1] as number) ?? ROW_CAP)) }
}

/** Chainable Supabase stub that records each call chain and resolves via resolveFn. */
const db = {
  from: (table: string) => {
    const call: Call = { table, ops: [] }
    calls.push(call)
    const builder: Record<string, unknown> = {}
    for (const op of ['select', 'eq', 'in', 'or', 'order', 'gt', 'limit']) {
      builder[op] = (...args: unknown[]) => { call.ops.push([op, ...args]); return builder }
    }
    builder.then = (ok: (r: Res) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null, ...serve(call) }).then(ok, bad)
    return builder
  },
}
vi.mock('@/lib/supabase-server', () => ({ createServiceRoleClient: () => db }))

import { GET } from '@/app/api/user/export/route'

function base(c: Call): Res {
  const eq = c.ops.find(o => o[0] === 'eq')
  if (c.table === 'participants') return { data: [{ id: 'p1', team_id: 't1', draft_id: 'd1', user_id: 'user_1' }] }
  if (c.table === 'teams' && eq?.[1] === 'owner_id') return { data: [{ id: 't2', draft_id: 'd2' }] }
  // t1 is only co-owned (linked through participants), t2 is owned.
  if (c.table === 'discord_settings') return { data: [{ draft_id: 'd2', coach_discord_ids: { t2: 'mine', t1: 'the-owner', t9: 'someone-else' } }] }
  if (c.table === 'drafts') return { data: [{ id: 'd2', settings: { timeLimit: 60, teamSheets: { t2: 'mine', t1: 'the-owner', t9: 'someone-else' } } }, { id: 'd3', settings: null }] }
  if (c.table === 'private_game_notes') return { data: [{ notebook_key: 'n1' }] }
  return { data: [{ id: 'r1', table: c.table }] }
}

beforeEach(() => {
  userId = 'user_1'
  calls = []
  resolveFn = base
})

const find = (table: string, pred: (c: Call) => boolean = () => true) =>
  calls.find(c => c.table === table && pred(c))

describe('GET /api/user/export', () => {
  it('401 when signed out', async () => {
    userId = null
    expect((await GET()).status).toBe(401)
  })

  it('filters bids by team ids and wishlist by participant ids; covers every linked table', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(find('bid_history')?.ops).toContainEqual(['in', 'team_id', ['t1', 't2']])
    expect(find('wishlist_items')?.ops).toContainEqual(['in', 'participant_id', ['p1']])
    expect(find('teams', c => c.ops.some(o => o[0] === 'in'))?.ops).toContainEqual(['in', 'id', ['t1', 't2']])
    expect(find('drafts')?.ops).toContainEqual(['eq', 'host_id', 'user_1'])
    expect(find('custom_formats')?.ops).toContainEqual(['eq', 'created_by_user_id', 'user_1'])
    expect(find('push_subscriptions')?.ops[0][1]).not.toMatch(/p256dh|auth/)
    expect(find('trades')?.ops).toContainEqual(['or', 'team_a_id.in.(t1,t2),team_b_id.in.(t1,t2)'])
    expect(find('matches')?.ops).toContainEqual(['or', 'home_team_id.in.(t1,t2),away_team_id.in.(t1,t2)'])

    for (const key of ['profile', 'participants', 'teams', 'picks', 'bidHistory', 'wishlistItems', 'autoDraftOptIns',
      'hostedDrafts', 'customFormats', 'pushSubscriptions', 'leagueTeams', 'matches', 'trades',
      'tradeApprovals', 'waiverClaims', 'chatMessages', 'privateNotes', 'discordIds']) {
      expect(body).toHaveProperty(key)
    }
    expect(body.bidHistory).toEqual([{ id: 'r1', table: 'bid_history' }])
    expect(find('private_game_notes')?.ops).toContainEqual(['eq', 'user_id', 'user_1'])
    expect(find('chat_messages')?.ops).toContainEqual(['eq', 'sender_id', 'user_1'])
    expect(find('discord_settings')?.ops).toContainEqual(['in', 'draft_id', ['d2']])
    expect(body.discordIds).toEqual([{ draft_id: 'd2', team_id: 't2', discord_id: 'mine' }])
    expect(body.hostedDrafts).toEqual([{ id: 'd2', settings: { timeLimit: 60, teamSheets: { t2: 'mine' } } }, { id: 'd3', settings: null }])
    expect(body.email).toBe('a@b.c')
  })

  it('500 instead of a silent partial export when any query errors', async () => {
    resolveFn = c => (c.table === 'bid_history' ? { error: { message: 'column does not exist' } } : base(c))
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to export data' })
  })

  // 2,500 rows, newest first, so neither one page nor an unordered read is complete.
  const many = (key: string) => Array.from({ length: 2500 }, (_, i) => ({ [key]: `k${String(2499 - i).padStart(4, '0')}` }))
  const sections: [section: string, table: string, key: string][] = [
    ['picks', 'picks', 'id'], ['bidHistory', 'bid_history', 'id'], ['wishlistItems', 'wishlist_items', 'id'],
    ['hostedDrafts', 'drafts', 'id'], ['customFormats', 'custom_formats', 'id'], ['pushSubscriptions', 'push_subscriptions', 'id'],
    ['leagueTeams', 'league_teams', 'id'], ['matches', 'matches', 'id'], ['trades', 'trades', 'id'],
    ['tradeApprovals', 'trade_approvals', 'id'], ['waiverClaims', 'waiver_claims', 'id'], ['chatMessages', 'chat_messages', 'id'],
    ['privateNotes', 'private_game_notes', 'notebook_key'], ['autoDraftOptIns', 'auto_draft_opt_ins', 'participant_id'],
  ]
  it.each(sections)('returns every row of %s past the 1,000 row cap', async (section, table, key) => {
    resolveFn = c => (c.table === table ? { data: many(key) } : base(c))
    const rows: Record<string, string>[] = (await (await GET()).json())[section]
    expect(rows).toHaveLength(2500)
    expect(new Set(rows.map(row => row[key])).size).toBe(2500)
  })

  it('follows more than 1,000 teams without building a request address that is too long', async () => {
    const teams = many('id')
    resolveFn = c => {
      if (c.table === 'participants') return { data: teams.map(t => ({ id: `p-${t.id}`, team_id: t.id })) }
      const ids = c.ops.find(o => o[0] === 'in')?.[2] as string[] | undefined
      if (c.table === 'teams') return { data: ids ? ids.map(id => ({ id })) : teams.map(t => ({ ...t, draft_id: t.id })) }
      // One match between the first and the last team: found through both, exported once.
      if (c.table === 'matches') return { data: [{ id: 'm1' }] }
      if (c.table === 'discord_settings') return { data: ids!.map(id => ({ draft_id: id, coach_discord_ids: { [id]: 'mine' } })) }
      return base(c)
    }
    const body = await (await GET()).json()
    for (const key of ['participants', 'teams', 'discordIds']) expect(body[key]).toHaveLength(2500)
    expect(body.matches).toEqual([{ id: 'm1' }])
    for (const c of calls) for (const o of c.ops) if (o[0] === 'in') expect((o[2] as string[]).length).toBeLessThanOrEqual(100)
  })

  it('500 when a later page fails, never the rows read so far', async () => {
    resolveFn = c => {
      if (c.table !== 'chat_messages') return base(c)
      return c.ops.some(o => o[0] === 'gt') ? { data: null, error: { message: 'timeout' } } : { data: many('id') }
    }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to export data' })
  })

  it('exports auto-draft opt-ins by participant; only a missing table (before migration 069) counts as none', async () => {
    resolveFn = c => (c.table === 'auto_draft_opt_ins' ? { data: [{ participant_id: 'p1', draft_id: 'd1' }] } : base(c))
    expect((await (await GET()).json()).autoDraftOptIns).toEqual([{ participant_id: 'p1', draft_id: 'd1' }])
    expect(find('auto_draft_opt_ins')?.ops).toContainEqual(['in', 'participant_id', ['p1']])

    const failing = (table: string, code: string) => async () => {
      resolveFn = c => (c.table === table ? { data: null, error: { code, message: 'no' } } : base(c))
      return GET()
    }
    const missing = await failing('auto_draft_opt_ins', 'PGRST205')()
    expect(missing.status).toBe(200)
    expect((await missing.json()).autoDraftOptIns).toEqual([])
    expect((await failing('auto_draft_opt_ins', '42501')()).status).toBe(500)
    expect((await failing('wishlist_items', 'PGRST205')()).status).toBe(500)
  })

  it('skips IN queries when the user has no teams or participants', async () => {
    resolveFn = c => (c.table === 'participants' || c.table === 'teams' ? { data: [] } : base(c))
    const res = await GET()
    expect(res.status).toBe(200)
    expect(find('bid_history')).toBeUndefined()
    expect(find('wishlist_items')).toBeUndefined()
  })
})
