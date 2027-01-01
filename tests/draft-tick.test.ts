import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Unit tests for the server-authoritative draft tick orchestration
 * (src/lib/draft-tick.ts). These cover the TypeScript decision logic — which
 * RPC gets called, and how its result maps to a TickResult — using a mocked
 * service-role Supabase client.
 *
 * The atomicity / concurrency guarantees themselves live in Postgres
 * (resolve_auction, system_make_pick, system_advance_turn) and are exercised by
 * the DB integration tests documented in tests/db/README.md — they need a real
 * database and are out of scope for this unit suite.
 */

const mockLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLog,
}))

// The mock service-role client is configured per-test via `dbConfig`.
let dbConfig: MockDbConfig
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => makeMockDb(dbConfig),
}))

import { processDraftTick, logTickError, resolveCustomPoolCandidates } from '@/lib/draft-tick'

interface MockResult { data?: unknown; count?: number; error?: { message: string } | null }
interface MockDbConfig {
  tables: Record<string, MockResult[]>
  rpc: Record<string, MockResult>
  rpcCalls?: string[]
  rpcArgs?: Record<string, unknown>
  upserts?: { table: string; rows: unknown; options: unknown }[]
}

/**
 * Minimal chainable Supabase stub. `from(table)` shifts the next queued result
 * for that table; the returned builder resolves that result from single(),
 * maybeSingle(), order(), or when awaited directly (thenable). `rpc(name)`
 * returns the configured result for that function.
 */
function makeMockDb(config: MockDbConfig) {
  const queues: Record<string, MockResult[]> = {}
  for (const [t, rs] of Object.entries(config.tables)) queues[t] = [...rs]

  return {
    from(table: string) {
      const result = queues[table]?.shift() ?? { data: null }
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.eq = chain
      builder.in = chain
      builder.order = () => Promise.resolve(result)
      builder.single = () => Promise.resolve(result)
      builder.maybeSingle = () => Promise.resolve(result)
      builder.limit = chain
      builder.upsert = (rows: unknown, options: unknown) => { config.upserts?.push({ table, rows, options }); return builder }
      // Thenable so `await db.from(t).select().eq()` resolves to `result`.
      builder.then = (onF: (v: MockResult) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.resolve(result).then(onF, onR)
      return builder
    },
    rpc(name: string, args?: unknown) {
      config.rpcCalls?.push(name)
      if (config.rpcArgs) config.rpcArgs[name] = args
      const r = config.rpc[name] ?? { data: null }
      return Promise.resolve(r)
    },
  }
}

const activeSnake = (overrides: Record<string, unknown> = {}) => ({
  id: 'draft-1',
  status: 'active',
  format: 'snake',
  current_turn: 3,
  current_round: 1,
  turn_started_at: new Date(Date.now() - 100_000).toISOString(), // ~100s ago
  settings: { timeLimit: 60, maxPokemonPerTeam: 6 },
  ...overrides,
})

describe('processDraftTick', () => {
  beforeEach(() => {
    dbConfig = { tables: {}, rpc: {}, rpcCalls: [], rpcArgs: {} }
  })

  it('does nothing when the draft is not active', async () => {
    dbConfig.tables.drafts = [{ data: { ...activeSnake(), status: 'completed' } }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_active')
  })

  it('throws when the draft cannot be read, so the cron and the client know the tick failed', async () => {
    dbConfig.tables.drafts = [{ data: null, error: { message: 'connection refused' } }]
    await expect(processDraftTick('draft-1')).rejects.toThrow('connection refused')
  })

  it('a draft that is gone is simply not active', async () => {
    dbConfig.tables.drafts = [{ data: null, error: { message: 'no rows', code: 'PGRST116' } as { message: string } }]
    expect((await processDraftTick('draft-1')).action).toBe('not_active')
  })

  it('never skips a nomination when the live lot could not be read', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ format: 'auction' }) }]
    dbConfig.tables.auctions = [{ data: null, error: { message: 'connection refused' } }]
    await expect(processDraftTick('draft-1')).rejects.toThrow('connection refused')
    expect(dbConfig.rpcCalls).toEqual([])
  })

  it('throws when the teams cannot be counted', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ error: { message: 'connection refused' } }]
    await expect(processDraftTick('draft-1')).rejects.toThrow('connection refused')
  })

  it('never auto-skips a paused draft even when its clock has run out (L3)', async () => {
    dbConfig.tables.drafts = [{ data: { ...activeSnake(), status: 'paused', settings: { timeLimit: 60, pausedRemainingSeconds: 12 } } }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_active')
    expect(dbConfig.rpcCalls).toEqual([])
  })

  it('resolves an expired auction (auction format)', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ format: 'auction' }) }]
    dbConfig.tables.auctions = [{ data: { id: 'auc-1', status: 'active', auction_end: new Date(Date.now() - 5000).toISOString() } }]
    dbConfig.rpc.resolve_auction = { data: { resolved: true, winner: 'team-1' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('auction_resolved')
  })

  it('reports not_expired when the auction has not yet ended', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ format: 'auction' }) }]
    dbConfig.tables.auctions = [{ data: { id: 'auc-1', status: 'active', auction_end: new Date(Date.now() + 30_000).toISOString() } }]
    dbConfig.rpc.resolve_auction = { data: { resolved: false, reason: 'Auction not yet expired' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_expired')
  })

  it('skips an expired nomination turn when no auction is active', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ format: 'auction' }) }]
    dbConfig.tables.auctions = [{ data: null }]
    dbConfig.rpc.system_skip_nomination = { data: { skipped: true, newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('nomination_skipped')
  })

  it('waits out a nomination window that has not expired', async () => {
    dbConfig.tables.drafts = [
      { data: activeSnake({ format: 'auction', turn_started_at: new Date().toISOString() }) },
    ]
    dbConfig.tables.auctions = [{ data: null }]

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_expired')
  })

  it('does not skip a nomination when the draft has no time limit', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ format: 'auction', settings: {} }) }]
    dbConfig.tables.auctions = [{ data: null }]

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('none')
  })

  it('does not act on a snake turn whose timer has not expired', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ turn_started_at: new Date().toISOString() }) }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_expired')
  })

  it('auto-picks the top affordable wishlist mon on snake timeout', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [
      { count: 4 },                       // team count
      { data: { budget_remaining: 100 } }, // budget lookup
    ]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [
      { pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 },
    ] }]
    dbConfig.tables.picks = [{ data: [] }] // nothing drafted yet
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true, pickId: 'pick-1' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('auto_picked')
    expect(res.detail).toBe('Pikachu')
  })

  it('auto-picks for a team with two participants (co-owners)', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }, { id: 'part-2' }] }]
    dbConfig.tables.wishlist_items = [{ data: [
      { pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 },
    ] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true, pickId: 'pick-1' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('auto_picked')
    expect(res.detail).toBe('Pikachu')
  })

  it('skips the turn when there is no affordable/undrafted wishlist mon', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [
      { count: 4 },
      { data: { budget_remaining: 5 } }, // can't afford the 10-cost wishlist mon
    ]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [
      { pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 },
    ] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_advance_turn = { data: { success: true, skipped: true, newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('skipped')
  })

  it('skips (not auto-picks) when the only wishlist mon is already drafted', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [
      { pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 },
    ] }]
    dbConfig.tables.picks = [{ data: [{ pokemon_id: '25' }] }] // already taken
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_advance_turn = { data: { success: true, skipped: true, newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('skipped')
  })

  it('does nothing for a soft-deleted draft that still has status active', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ deleted_at: new Date().toISOString() }) }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_active')
    expect(dbConfig.rpcCalls).toEqual([])
  })

  const expiredWithWishlist = () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }] // 100s elapsed, 60s limit: inside grace
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [
      { pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 },
    ] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_advance_turn = { data: { success: true, skipped: true, newTurn: 4 } }
  }

  it('does not skip the turn when system_make_pick errors transiently', async () => {
    expiredWithWishlist()
    dbConfig.rpc.system_make_pick = { error: { message: 'timeout' } }
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('none')
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('does not skip the turn when the wishlist query errors', async () => {
    expiredWithWishlist()
    dbConfig.tables.wishlist_items = [{ data: null, error: { message: 'pool exhausted' } }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('none')
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('does not skip the turn when the budget lookup errors', async () => {
    expiredWithWishlist()
    dbConfig.tables.teams = [{ count: 4 }, { data: null, error: { message: '503' } }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('none')
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('skips anyway once an auto-pick error persists past the grace window', async () => {
    expiredWithWishlist()
    dbConfig.tables.drafts = [{ data: activeSnake({ turn_started_at: new Date(Date.now() - 200_000).toISOString() }) }]
    dbConfig.rpc.system_make_pick = { error: { message: 'function does not exist' } }
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('skipped')
  })

  it('auto-picks the best affordable mon when the wishlist is empty (no skip)', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { data: { success: true, picked: true, pokemonName: 'Magikarp', newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res).toEqual({ draftId: 'draft-1', action: 'auto_picked', reason: 'timeout', detail: 'Magikarp', source: 'best_available', turn: 3, teamId: 'team-1' })
    expect(dbConfig.rpcArgs?.system_autopick_best).toEqual({ p_draft_id: 'draft-1', p_expected_turn: 3, p_candidates: null })
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('uses the cheapest pick while the database has no system_autopick_best', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { error: { message: 'not found', code: 'PGRST202' } as { message: string } }
    dbConfig.rpc.system_autopick_cheapest = { data: { success: true, picked: true, pokemonName: 'Sunkern' } }

    const res = await processDraftTick('draft-1')
    expect(res).toMatchObject({ action: 'auto_picked', detail: 'Sunkern', source: 'cheapest' })
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('falls back to the best affordable pick when no wishlist mon is affordable', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 5 } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [{ pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 }] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { data: { success: true, picked: true, pokemonName: 'Sunkern' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('auto_picked')
    expect(res.detail).toBe('Sunkern')
    expect(dbConfig.rpcCalls).not.toContain('system_make_pick')
  })

  it('skips only when the fallback auto-pick finds nothing legal', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { data: { success: true, picked: false, reason: 'No legal pick available' } }
    dbConfig.rpc.system_advance_turn = { data: { success: true, skipped: true, newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('skipped')
    expect(dbConfig.rpcCalls).toEqual(['get_current_team_id', 'system_autopick_best', 'system_advance_turn'])
  })

  it('two ticks for one timeout: one reports the committed pick, the other reports nothing', async () => {
    const tick = async (rpc: Record<string, unknown>) => {
      dbConfig.tables.drafts = [{ data: activeSnake() }]
      dbConfig.tables.teams = [{ count: 4 }]
      dbConfig.tables.participants = [{ data: [] }]
      Object.assign(dbConfig.rpc, { get_current_team_id: { data: 'team-1' }, ...rpc })
      return processDraftTick('draft-1')
    }
    expect(await tick({ system_autopick_best: { data: { success: true, picked: true, pickId: 'pick-9', teamId: 'team-1', pokemonId: '129', pokemonName: 'Magikarp' } } }))
      .toEqual({ draftId: 'draft-1', action: 'auto_picked', detail: 'Magikarp', source: 'best_available', reason: 'timeout', turn: 3, pickId: 'pick-9', teamId: 'team-1', pokemonId: '129' })
    expect(await tick({
      system_autopick_best: { data: { success: false, error: 'Turn has changed' } },
      system_advance_turn: { data: { success: true, skipped: false, reason: 'Turn already advanced' } },
    })).toEqual({ draftId: 'draft-1', action: 'none', detail: 'Turn already advanced' })
    // The other tick made the last pick and finished the draft: nothing to report as an error either.
    expect(await tick({
      system_autopick_best: { data: { success: false, error: 'Draft is not active' } },
      system_advance_turn: { data: { success: true, skipped: false, reason: 'Draft is not active' } },
    })).toEqual({ draftId: 'draft-1', action: 'none', detail: 'Draft is not active' })
  })

  it.each([
    ['auto-draft in a timed draft', { timeLimit: 60 }, 0, true, 'not_expired', 'auto_draft'],
    ['auto-draft in an untimed draft', {}, 0, true, 'none', 'auto_draft'],
    ['a queued pick where a timeout otherwise skips', { timeLimit: 60, timeoutAction: 'wishlist_then_skip' }, 100_000, false, 'none', 'timeout'],
    ['a queued pick where a timeout always picks', { timeLimit: 60 }, 100_000, false, undefined, 'timeout'],
  ])('%s: only the queue\'s owner can read that it came from a queue', async (_name, settings, elapsedMs, auto_draft, publicAction, reason) => {
    dbConfig.upserts = []
    dbConfig.tables.drafts = [{ data: activeSnake({ settings, turn_started_at: new Date(Date.now() - elapsedMs).toISOString() }) }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [
      { data: [{ id: 'part-1', team_id: 'team-1', auto_draft }] },
      { data: [{ id: 'part-1', user_id: 'user_a' }, { id: 'part-2', user_id: 'user_coowner' }, { id: 'part-3', user_id: 'guest-1' }, { id: 'part-4', user_id: null }] },
    ]
    dbConfig.tables.wishlist_items = [{ data: [{ participant_id: 'part-1', pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 }] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true, pickId: 'pick-9' } }
    const res = await processDraftTick('draft-1')
    expect(res).toMatchObject({ action: 'auto_picked', source: 'queue', reason })
    expect(res.publicAction).toBe(publicAction)
    const row = { notebook_key: 'auto-pick:draft-1:pick-9', version: 1 }
    expect(dbConfig.upserts).toEqual([{
      table: 'private_game_notes',
      // A co-owner hears of a timeout pick without its source, and nothing when only a queue can have made it.
      rows: [{ ...row, user_id: 'user_a', book: { reason, source: 'queue' } }, ...(publicAction ? [] : [{ ...row, user_id: 'user_coowner', book: { reason } }])],
      options: { onConflict: 'user_id,notebook_key', ignoreDuplicates: true },
    }])
    // Nothing in the draft row, which the whole room (and the public, for a public draft) can read.
    expect(dbConfig.rpcCalls).not.toContain('merge_draft_settings')
  })

  it('keeps the pick when recording it as automatic fails', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { data: { success: true, picked: true, pickId: 'pick-9', pokemonName: 'Magikarp' } }
    dbConfig.tables.participants.push({ data: [{ user_id: 'user_a' }] })
    dbConfig.tables.private_game_notes = [{ error: { message: 'timeout' } }]
    expect(await processDraftTick('draft-1')).toMatchObject({ action: 'auto_picked', pickId: 'pick-9', reason: 'timeout' })
  })

  it('does not skip when the fallback auto-pick errors inside the grace window', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { error: { message: 'timeout' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('none')
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('does not skip when the fallback auto-pick reports a non-turn failure inside the grace window', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake() }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { data: { success: false, error: 'Custom pool auto-pick needs resolved candidates' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('none')
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('skips once the fallback auto-pick error persists past the grace window', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ turn_started_at: new Date(Date.now() - 200_000).toISOString() }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { error: { message: 'function does not exist' } }
    dbConfig.rpc.system_advance_turn = { data: { success: true, skipped: true, newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('skipped')
  })

  it('backfills settings.customPoolKeys once for a legacy custom draft, then reuses the pool', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ custom_format_id: 'cf-1', turn_started_at: new Date().toISOString() }) }]
    dbConfig.tables.custom_formats = [{ data: { pokemon_pricing: { scizor: 5, notamon: 1 } } }]
    dbConfig.rpc.system_set_custom_pool_keys = { data: true }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_expired') // backfill happens before the timer check
    expect(dbConfig.rpcArgs?.system_set_custom_pool_keys).toEqual({ p_draft_id: 'draft-1', p_keys: ['scizor'] })
  })

  it('does not backfill when the draft already has customPoolKeys', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({
      custom_format_id: 'cf-1',
      turn_started_at: new Date().toISOString(),
      settings: { timeLimit: 60, maxPokemonPerTeam: 6, customPoolKeys: ['scizor'] },
    }) }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_expired')
    expect(dbConfig.rpcCalls).toEqual([])
  })

  it('passes dex-resolved candidates for a custom pool draft', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ custom_format_id: 'cf-1' }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.tables.custom_formats = [{ data: { pokemon_pricing: { scizor: 5, 'Chi-Yu': 20, notamon: 1 } } }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_autopick_best = { data: { success: true, picked: true, pokemonName: 'Scizor' } }

    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('auto_picked')
    const args = dbConfig.rpcArgs?.system_autopick_best as { p_candidates: unknown }
    // jsonb key order: by length, then bytes ('C' < 's').
    expect(args.p_candidates).toEqual([
      { key: 'Chi-Yu', id: '1004', name: 'Chi-Yu' },
      { key: 'scizor', id: '212', name: 'Scizor' },
    ])
  })

  /** An expired turn whose queue holds `queue`; every system_make_pick call is recorded and answered by `answer`. */
  const queueTick = async (draft: Record<string, unknown>, queue: [string, string, number][], budget = 100, more: Record<string, MockResult[]> = {}) => {
    dbConfig.tables = {
      drafts: [{ data: activeSnake(draft) }], teams: [{ count: 4 }, { data: { budget_remaining: budget } }], participants: [{ data: [{ id: 'part-1' }] }],
      wishlist_items: [{ data: queue.map(([pokemon_id, pokemon_name, cost], priority) => ({ pokemon_id, pokemon_name, cost, priority })) }], picks: [{ data: [] }], ...more,
    }
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true } }
    const result = await processDraftTick('draft-1')
    return { result, args: dbConfig.rpcArgs?.system_make_pick as { p_pokemon_id: string; p_pokemon_name: string } | undefined }
  }
  const custom = { custom_format_id: 'cf-1', settings: { timeLimit: 60, maxPokemonPerTeam: 6, customPoolKeys: ['magikarp', 'mewtwo'] } }

  it('custom pool: the queued id decides the name, so a cheap name cannot price it', async () => {
    const { result, args } = await queueTick(custom, [['150', 'Magikarp', 1]])
    expect(args).toMatchObject({ p_pokemon_id: '150', p_pokemon_name: 'Mewtwo' })
    expect(result.detail).toBe('Mewtwo')
  })

  it('custom pool: passes over ids the catalogue does not have', async () => {
    const { args } = await queueTick(custom, [['made-up', 'Magikarp', 1], ['mewtwo', 'Magikarp', 1], ['129', 'Magikarp', 1]])
    expect(args).toMatchObject({ p_pokemon_id: '129' })
    expect(dbConfig.rpcCalls!.filter(c => c === 'system_make_pick')).toHaveLength(1)
  })

  describe('exclusive formes in the queue', () => {
    const formes = (exclusive: boolean) => ({ settings: { timeLimit: 60, maxPokemonPerTeam: 2, formePricing: { mode: 'separate', exclusive, prices: {}, groups: { base: 'mon', mega: 'mon' } } } })
    const pool = { pokemon_tiers: [{ data: [{ pokemon_id: 'base', cost: 1 }, { pokemon_id: 'other', cost: 3 }, { pokemon_id: 'mega', cost: 9 }] }] }

    it('passes over one that leaves the roster unfillable and takes the next', async () => {
      // 10 points, 2 slots: after the 9-point forme only 1 point is left, and its 1-point sibling is gone. The queue lies about the price.
      const { args } = await queueTick(formes(true), [['mega', 'Mega', 2], ['other', 'Other', 3]], 10, pool)
      expect(args).toMatchObject({ p_pokemon_id: 'other' })
      expect(dbConfig.rpcCalls!.filter(c => c === 'system_make_pick')).toHaveLength(1)
    })

    it('takes it when the points or the rules allow it', async () => {
      expect((await queueTick(formes(true), [['mega', 'Mega', 9]], 12, pool)).args).toMatchObject({ p_pokemon_id: 'mega' })
      expect((await queueTick(formes(false), [['mega', 'Mega', 9]], 10, pool)).args).toMatchObject({ p_pokemon_id: 'mega' })
    })

    it('waits for the next tick when the pool cannot be read', async () => {
      const { result, args } = await queueTick(formes(true), [['mega', 'Mega', 9]], 10, { pokemon_tiers: [{ data: null, error: { message: 'down' } }] })
      expect(result).toMatchObject({ action: 'none', detail: 'down' })
      expect(args).toBeUndefined()
    })
  })

  it('offers only canonical pool keys (no numeric ids, aliases, legacy keys or duplicates)', async () => {
    const out = await resolveCustomPoolCandidates({
      '25': 2, flabb: 1, 'Flabébé': 1, flabebe: 1, Pikachu: 3, pikachu: 4, 'Mr. Mime': 3, 'Nidoran♀': 2, unknownmon: 4,
    })
    expect(out).toEqual([
      { key: 'Pikachu', id: '25', name: 'Pikachu' },
      { key: 'flabebe', id: '669', name: 'Flabebe' },
      { key: 'Mr. Mime', id: '122', name: 'Mr-Mime' },
      { key: 'Nidoran♀', id: '29', name: 'Nidoran-F' },
    ])
  })

  it('logs a repeated identical tick error at warn, a new one at error', () => {
    mockLog.error.mockClear()
    mockLog.warn.mockClear()
    logTickError('system_advance_turn', 'draft-log', 'boom')
    logTickError('system_advance_turn', 'draft-log', 'boom')
    logTickError('system_advance_turn', 'draft-log', 'other')
    expect(mockLog.error).toHaveBeenCalledTimes(2)
    expect(mockLog.warn).toHaveBeenCalledTimes(1)
  })
})

describe('processDraftTick: league rules (quiet hours, penalty, skip + make-up, auto-draft)', () => {
  beforeEach(() => {
    dbConfig = { tables: {}, rpc: {}, rpcCalls: [], rpcArgs: {} }
  })

  const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16)

  it('wishlist_then_skip: no wishlist pick calls system_timeout_skip, never the fallback auto-pick', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: { timeLimit: 60, timeoutAction: 'wishlist_then_skip' } }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_timeout_skip = { data: { success: true, skipped: true, owed: 'queued', newTurn: 4 } }

    const res = await processDraftTick('draft-1')
    expect(res).toEqual({ draftId: 'draft-1', action: 'skipped', detail: 'queued' })
    expect(dbConfig.rpcArgs?.system_timeout_skip).toEqual({ p_draft_id: 'draft-1', p_expected_turn: 3 })
    expect(dbConfig.rpcCalls).not.toContain('system_autopick_best')
    expect(dbConfig.rpcCalls).not.toContain('system_advance_turn')
  })

  it('wishlist_then_skip still takes a wishlist pick first', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: { timeLimit: 60, timeoutAction: 'wishlist_then_skip' } }) }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [{ participant_id: 'part-1', pokemon_id: '25', pokemon_name: 'Pikachu', cost: 10, priority: 1 }] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true } }
    const res = await processDraftTick('draft-1')
    expect(res).toMatchObject({ action: 'auto_picked', detail: 'Pikachu', source: 'queue', participantId: 'part-1', publicAction: 'none' })
    expect(dbConfig.rpcCalls).not.toContain('system_timeout_skip')
  })

  it('uses the skip penalty as the limit for a team whose last turn was skipped', async () => {
    // 100 s into a 4 h turn: expired only because of the 60 s penalty.
    const settings = { timeLimit: 14400, skipPenaltySeconds: 60, timeoutAction: 'wishlist_then_skip' }
    dbConfig.tables.drafts = [{ data: activeSnake({ settings }) }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { timeout_penalty_pending: true } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1' }] }]
    dbConfig.tables.wishlist_items = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_timeout_skip = { data: { success: true, skipped: true, owed: 'queued' } }
    expect((await processDraftTick('draft-1')).action).toBe('skipped')

    dbConfig = { tables: {}, rpc: {}, rpcCalls: [], rpcArgs: {} }
    dbConfig.tables.drafts = [{ data: activeSnake({ settings }) }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { timeout_penalty_pending: false } }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    expect((await processDraftTick('draft-1')).action).toBe('not_expired')
  })

  it('does not time out a turn while the night pause is on', async () => {
    const now = Date.now()
    const quietHours = { start: hhmm(now - 3_600_000), end: hhmm(now + 3_600_000), timeZone: 'UTC' }
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: { timeLimit: 60, quietHours } }) }]
    const res = await processDraftTick('draft-1')
    expect(res.action).toBe('not_expired')
    expect(dbConfig.rpcCalls).not.toContain('system_autopick_best')
  })

  it('counts time from manual-pause segments (resumed turn keeps its used time)', async () => {
    // Resumed 10 s ago, but 55 s already ran before the pause: 65 s > 60 s limit.
    const now = Date.now()
    const settings = {
      timeLimit: 60, timeoutAction: 'wishlist_then_skip',
      turnClockSegments: [{ start: new Date(now - 200_000).toISOString(), end: new Date(now - 145_000).toISOString() }],
      turnResumedAt: new Date(now - 10_000).toISOString(),
    }
    dbConfig.tables.drafts = [{ data: activeSnake({ settings, turn_started_at: new Date(now - 65_000).toISOString() }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_timeout_skip = { data: { success: true, skipped: true, owed: 'queued' } }
    expect((await processDraftTick('draft-1')).action).toBe('skipped')

    dbConfig = { tables: {}, rpc: {}, rpcCalls: [], rpcArgs: {} }
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: { ...settings, turnClockSegments: [] }, turn_started_at: new Date(now - 65_000).toISOString() }) }]
    expect((await processDraftTick('draft-1')).action).toBe('not_expired')
  })

  it.each([
    ['timed', { timeLimit: 60 }, 'not_expired'],
    ['untimed', {}, 'none'],
  ])('auto-draft picks the first valid queued mon at turn start (%s) and says what outsiders may see', async (_label, settings, publicAction) => {
    dbConfig.tables.drafts = [{ data: activeSnake({ settings, turn_started_at: new Date().toISOString() }) }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [{ data: [{ id: 'part-1', team_id: 'team-1' }, { id: 'part-9', team_id: 'team-2' }] }]
    dbConfig.tables.wishlist_items = [{ data: [
      { pokemon_id: '6', pokemon_name: 'Charizard', cost: 30, priority: 1 },
      { participant_id: 'part-1', pokemon_id: '10034', pokemon_name: 'Charizard-Mega-X', cost: 40, priority: 2 },
    ] }]
    dbConfig.tables.picks = [{ data: [{ pokemon_id: '6' }] }] // first queued already drafted
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true } }
    const res = await processDraftTick('draft-1')
    expect(res).toEqual({ draftId: 'draft-1', action: 'auto_picked', reason: 'auto_draft', detail: 'Charizard-Mega-X', source: 'queue', turn: 3, teamId: 'team-1', pokemonId: '10034', participantId: 'part-1', publicAction })
    expect(dbConfig.rpcArgs?.system_make_pick).toMatchObject({ p_pokemon_id: '10034', p_expected_turn: 3 })
  })

  it('reads the private opt-in rows once the participants column is no longer used (migration 069)', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ turn_started_at: new Date().toISOString() }) }]
    dbConfig.tables.teams = [{ count: 4 }, { data: { budget_remaining: 100 } }]
    dbConfig.tables.participants = [{ data: [] }]
    dbConfig.tables.auto_draft_opt_ins = [{ data: [{ participant_id: 'part-1', participants: { team_id: 'team-1' } }] }]
    dbConfig.tables.wishlist_items = [{ data: [{ participant_id: 'part-1', pokemon_id: '6', pokemon_name: 'Charizard', cost: 30, priority: 1 }] }]
    dbConfig.tables.picks = [{ data: [] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    dbConfig.rpc.system_make_pick = { data: { success: true } }
    expect(await processDraftTick('draft-1')).toMatchObject({ action: 'auto_picked', reason: 'auto_draft', participantId: 'part-1' })
  })

  it('auto-draft also works on untimed drafts and is a no-op when nobody opted in', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: {} }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: [] }]
    expect(await processDraftTick('draft-1')).toEqual({ draftId: 'draft-1', action: 'none', detail: 'No time limit' })
    // Nobody opted in, so nobody asks whose turn it is either.
    expect(dbConfig.rpcCalls).toEqual([])
  })

  it('leaves another team\'s opt-in alone', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: {} }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.auto_draft_opt_ins = [{ data: [{ participant_id: 'part-9', participants: { team_id: 'team-2' } }] }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    expect((await processDraftTick('draft-1')).action).toBe('none')
    expect(dbConfig.rpcCalls).toEqual(['get_current_team_id'])
  })

  it('throws when the opt-ins cannot be read', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ settings: {} }) }]
    dbConfig.tables.auto_draft_opt_ins = [{ error: { message: 'connection refused' } }]
    await expect(processDraftTick('draft-1')).rejects.toThrow('connection refused')
  })

  it('ignores auto-draft before the column exists (migration not applied)', async () => {
    dbConfig.tables.drafts = [{ data: activeSnake({ turn_started_at: new Date().toISOString() }) }]
    dbConfig.tables.teams = [{ count: 4 }]
    dbConfig.tables.participants = [{ data: null, error: { message: 'column participants.auto_draft does not exist' } }]
    dbConfig.rpc.get_current_team_id = { data: 'team-1' }
    expect((await processDraftTick('draft-1')).action).toBe('not_expired')
  })
})
