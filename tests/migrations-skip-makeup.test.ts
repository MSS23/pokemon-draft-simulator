import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { remainingTurnSeconds } from '@/lib/draft-clock'

/**
 * Runs 055 then 056 (skip / make-up round / price caps / auto-draft) in an
 * in-memory Postgres (PGlite, nothing persisted) and plays snake drafts
 * through the RPCs.
 */
const migrations = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (f: string) => readFileSync(path.join(migrations, f), 'utf8')
const sql055 = read('20261130220000_timeout_autopick_and_roster_completion.sql')
const sql056 = read('20261201120000_skip_makeup_price_caps_auto_draft.sql')
const resolveRule = (() => {
  const src = read('20261029120000_server_costs_untiered_picks_and_auction_floor.sql')
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.resolve_draft_pick_rule')
  return src.slice(start, src.indexOf('$$;', start) + 3)
})()

const DRAFT = '00000000-0000-0000-0000-0000000000d1'
const team = (n: number) => `00000000-0000-0000-0000-00000000000${n}`

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE FUNCTION public.clerk_user_id() RETURNS text LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub' $$;
  CREATE TABLE _migrations (name text, description text, rollback_sql text);
  CREATE TABLE custom_formats (id uuid PRIMARY KEY, pokemon_pricing jsonb);
  CREATE TABLE drafts (id uuid PRIMARY KEY, status text, current_turn int, current_round int,
    turn_started_at timestamptz, settings jsonb, custom_format_id uuid, updated_at timestamptz);
  CREATE TABLE teams (id uuid PRIMARY KEY, draft_id uuid, draft_order int, budget_remaining int,
    updated_at timestamptz, CHECK (budget_remaining >= 0));
  CREATE TABLE participants (draft_id uuid, team_id uuid, user_id text);
  CREATE TABLE pokemon_tiers (draft_id uuid, pokemon_id text, pokemon_name text, cost int, is_legal boolean);
  CREATE TABLE picks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), draft_id uuid, team_id uuid,
    pokemon_id text, pokemon_name text, cost int, tier_name text, pick_order int, round int,
    UNIQUE (draft_id, pokemon_id));
  CREATE OR REPLACE FUNCTION public.get_current_team_id(p_draft_id uuid, p_turn integer, p_total_teams integer)
  RETURNS uuid LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN NULL; END; $$;
`

interface Opts { teams?: number; maxPicks?: number; budget?: number; settings?: Record<string, unknown> }

async function setup(o: Opts = {}) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(resolveRule)
  await db.exec(sql055)
  await db.exec(sql056)
  const settings = { maxPokemonPerTeam: o.maxPicks ?? 2, timeLimit: 60, timeoutAction: 'wishlist_then_skip', ...o.settings }
  await db.query(`INSERT INTO drafts VALUES ($1, 'active', 1, 1, now(), $2, NULL, now())`, [DRAFT, JSON.stringify(settings)])
  for (let i = 1; i <= (o.teams ?? 2); i++) {
    await db.query('INSERT INTO teams VALUES ($1, $2, $3, $4, now())', [team(i), DRAFT, i, o.budget ?? 10])
    await db.query('INSERT INTO participants VALUES ($1, $2, $3)', [DRAFT, team(i), `user_${i}`])
  }
  return db
}

const pool = (db: PGlite, rows: Array<[string, string, number]>) =>
  Promise.all(rows.map(([id, name, cost]) =>
    db.query('INSERT INTO pokemon_tiers VALUES ($1, $2, $3, $4, true)', [DRAFT, id, name, cost])))
const POOL: Array<[string, string, number]> = [['1', 'A', 1], ['2', 'B', 1], ['3', 'C', 1], ['4', 'D', 1], ['5', 'E', 1], ['6', 'F', 1], ['7', 'G', 1]]

type Json = Record<string, unknown>
const rpc = async (db: PGlite, call: string, params: unknown[]) =>
  (await db.query<{ r: Json }>(`SELECT ${call} AS r`, params)).rows[0].r
const timeoutSkip = (db: PGlite, turn: number) => rpc(db, 'public.system_timeout_skip($1, $2)', [DRAFT, turn])
const autopick = (db: PGlite, turn: number) => rpc(db, 'public.system_autopick_cheapest($1, $2, NULL)', [DRAFT, turn])
const sysPick = (db: PGlite, t: number, id: string, turn: number) =>
  rpc(db, 'public.system_make_pick($1, $2, $3, $4, $5, $6)', [DRAFT, team(t), id, id, 0, turn])
const draft = async (db: PGlite) =>
  (await db.query<{ status: string; current_turn: number }>('SELECT status, current_turn FROM drafts WHERE id = $1', [DRAFT])).rows[0]
const teamOnClock = async (db: PGlite) => {
  const d = await draft(db)
  return (await db.query<{ t: string | null }>('SELECT public.get_current_team_id($1, $2, 2) AS t', [DRAFT, d.current_turn])).rows[0].t
}
const owed = async (db: PGlite) =>
  (await db.query<{ team_id: string; attempt: number }>('SELECT team_id, attempt FROM draft_owed_picks ORDER BY id')).rows
const penalty = async (db: PGlite, t: number) =>
  (await db.query<{ p: boolean }>('SELECT timeout_penalty_pending AS p FROM teams WHERE id = $1', [team(t)])).rows[0].p
const picksOf = async (db: PGlite, t: number) =>
  (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM picks WHERE team_id = $1', [team(t)])).rows[0].n

describe('056 timeout skip + make-up round', () => {
  it('records the owed pick and penalty, makes it up after the regular snake, then completes', async () => {
    // 2 teams x 2 picks = 4 regular turns: 1:T1 2:T2 3:T2 4:T1.
    const db = await setup()
    await pool(db, POOL)
    expect(await timeoutSkip(db, 1)).toMatchObject({ skipped: true, owed: 'queued', teamId: team(1), newTurn: 2 })
    expect(await penalty(db, 1)).toBe(true)
    expect(await owed(db)).toEqual([{ team_id: team(1), attempt: 1 }])

    await autopick(db, 2) // T2
    await autopick(db, 3) // T2 (full)
    expect(await teamOnClock(db)).toBe(team(1))
    await autopick(db, 4) // T1 regular pick clears the penalty
    expect(await penalty(db, 1)).toBe(false)

    // Turn 5 = make-up entry 1 (T1), not the snake (which would be T1 anyway); then queue ends.
    expect(await draft(db)).toMatchObject({ status: 'active', current_turn: 5 })
    const last = await autopick(db, 5)
    expect(last).toMatchObject({ picked: true, teamId: team(1), isComplete: true })
    expect(await picksOf(db, 1)).toBe(2)
    expect(await picksOf(db, 2)).toBe(2)
  })

  it('make-up order follows skip order, not the snake', async () => {
    const db = await setup()
    await pool(db, POOL)
    await autopick(db, 1) // T1
    await timeoutSkip(db, 2) // T2 owes first
    await timeoutSkip(db, 3) // T2 owes again (turn 3 is T2 in snake round 2)
    await autopick(db, 4) // T1 full
    expect(await owed(db)).toEqual([{ team_id: team(2), attempt: 1 }, { team_id: team(2), attempt: 1 }])
    expect(await draft(db)).toMatchObject({ current_turn: 5 })
    expect(await teamOnClock(db)).toBe(team(2))
    await autopick(db, 5)
    expect(await teamOnClock(db)).toBe(team(2))
    expect(await autopick(db, 6)).toMatchObject({ isComplete: true })
  })

  it('a make-up skip re-queues once, then forfeits the slot', async () => {
    const db = await setup()
    await pool(db, POOL)
    await timeoutSkip(db, 1) // T1 owes (attempt 1)
    await autopick(db, 2)
    await autopick(db, 3)
    await autopick(db, 4) // T1 1/2
    expect(await timeoutSkip(db, 5)).toMatchObject({ owed: 'requeued', newTurn: 6 })
    expect(await owed(db)).toEqual([{ team_id: team(1), attempt: 1 }, { team_id: team(1), attempt: 2 }])
    expect(await timeoutSkip(db, 6)).toMatchObject({ owed: 'forfeited', isComplete: true })
    expect(await picksOf(db, 1)).toBe(1)
    expect((await draft(db)).status).toBe('completed')
  })

  it('a team that cannot pick owes nothing', async () => {
    const db = await setup({ budget: 0 })
    await pool(db, [['1', 'A', 1]])
    expect(await timeoutSkip(db, 1)).toMatchObject({ owed: 'none', isComplete: true })
    expect(await owed(db)).toEqual([])
  })

  it('guards on the expected turn', async () => {
    const db = await setup()
    await pool(db, POOL)
    expect(await timeoutSkip(db, 9)).toMatchObject({ skipped: false, reason: 'Turn already advanced' })
  })

  it('default timeoutAction keeps the 055 snake continuation (no owed rows)', async () => {
    const db = await setup({ settings: { timeoutAction: undefined } })
    await pool(db, POOL)
    expect(await timeoutSkip(db, 1)).toMatchObject({ owed: 'none', newTurn: 2 })
    expect(await penalty(db, 1)).toBe(false)
    await autopick(db, 2)
    await autopick(db, 3)
    await autopick(db, 4)
    // Turn 5: snake continues (T1) as in 055.
    expect(await teamOnClock(db)).toBe(team(1))
  })
})

describe('056 price caps', () => {
  const caps = { priceCaps: [{ minCost: 5, maxCount: 1 }, { minCost: 3, maxCost: 4, maxCount: 1 }] }

  it('system_make_pick refuses a second Pokemon in a capped range', async () => {
    const db = await setup({ maxPicks: 3, budget: 30, settings: caps })
    await pool(db, [['1', 'Big1', 6], ['2', 'Big2', 7], ['3', 'Mid', 3], ['4', 'Cheap', 1], ['5', 'Mid2', 4], ['6', 'Big3', 5]])
    expect(await sysPick(db, 1, '1', 1)).toMatchObject({ success: true })
    await sysPick(db, 2, '6', 2) // T2 Big3
    // T2 again (snake): Big2 would be its 2nd 5+ mon.
    expect(await sysPick(db, 2, '2', 3)).toMatchObject({ success: false, error: 'Price cap reached: max 1 Pokemon at 5+ pts (you have 1)' })
    expect(await sysPick(db, 2, '3', 3)).toMatchObject({ success: true })
    // T1 on turn 4: 3-4 range open, 5+ full; cheapest legal under caps is Cheap (1).
    const opts = await db.query<{ pokemon_id: string }>('SELECT pokemon_id FROM public.draft_team_pick_options($1, $2) ORDER BY 1', [DRAFT, team(1)])
    expect(opts.rows.map((r: { pokemon_id: string }) => r.pokemon_id)).toEqual(['4', '5'])
  })

  it('draft_price_cap_error handles no caps and exact-price caps', async () => {
    const db = await setup()
    const err = async (settings: unknown, costs: number[], cost: number) =>
      (await db.query<{ e: string | null }>('SELECT public.draft_price_cap_error($1::jsonb, $2::int[], $3) AS e', [JSON.stringify(settings), costs, cost])).rows[0].e
    expect(await err({}, [5, 5], 5)).toBeNull()
    expect(await err({ priceCaps: [{ minCost: 20, maxCost: 20, maxCount: 2 }] }, [20, 20], 20)).toContain('at 20 pts')
    expect(await err({ priceCaps: [{ minCost: 20, maxCost: 20, maxCount: 2 }] }, [20, 19], 20)).toBeNull()
  })
})

describe('056 set_auto_draft', () => {
  it('only updates the caller\'s own participant row', async () => {
    const db = await setup()
    const set = async (sub: string | null, enabled: boolean) => {
      await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [sub ? JSON.stringify({ sub }) : ''])
      return (await db.query<{ r: boolean }>('SELECT public.set_auto_draft($1, $2) AS r', [DRAFT, enabled])).rows[0].r
    }
    expect(await set('user_1', true)).toBe(true)
    expect(await set('stranger', true)).toBe(false)
    expect(await set(null, true)).toBe(false)
    const rows = (await db.query<{ user_id: string; auto_draft: boolean }>('SELECT user_id, auto_draft FROM participants ORDER BY user_id')).rows
    expect(rows).toEqual([{ user_id: 'user_1', auto_draft: true }, { user_id: 'user_2', auto_draft: false }])
  })
})

describe('056 pause/resume keeps the quiet-hours clock (real drafts_server_turn_clock trigger)', () => {
  const LONDON = { start: '00:00', end: '08:00', timeZone: 'Europe/London' }
  const base = { maxPokemonPerTeam: 2, timeLimit: 14400, quietHours: LONDON }
  type Settings = Record<string, unknown>
  const settingsOf = async (db: PGlite) =>
    (await db.query<{ settings: Settings; turn_started_at: string }>('SELECT settings, turn_started_at FROM drafts WHERE id = $1', [DRAFT])).rows[0]
  // Writes that bypass the trigger, to place the turn at fixed times.
  const raw = async (db: PGlite, sql: string, params: unknown[] = []) => {
    await db.exec('ALTER TABLE drafts DISABLE TRIGGER drafts_server_turn_clock')
    await db.query(sql, params)
    await db.exec('ALTER TABLE drafts ENABLE TRIGGER drafts_server_turn_clock')
  }
  // Same shape as pauseDraft / unpauseDraft in src/lib/draft-lifecycle-service.ts (full settings object).
  const pause = (db: PGlite, settings: Settings) =>
    db.query(`UPDATE drafts SET status = 'paused', settings = $2 WHERE id = $1`, [DRAFT, JSON.stringify(settings)])
  const resume = (db: PGlite, settings: Settings) =>
    db.query(`UPDATE drafts SET status = 'active', turn_started_at = now(), settings = $2 WHERE id = $1`, [DRAFT, JSON.stringify(settings)])

  it('4 h turn from 22:00, paused at 08:00 with 2 h left, resumed at noon: 2 h left, not 4 h', async () => {
    const db = await setup({ settings: base })
    await raw(db, `UPDATE drafts SET turn_started_at = '2026-12-05T22:00:00Z', settings = $2 WHERE id = $1`, [DRAFT, JSON.stringify(base)])
    await pause(db, { ...base, pausedRemainingSeconds: 1 })
    const paused = await settingsOf(db)
    expect(typeof paused.settings.turnPausedAt).toBe('string')
    // Place the pause at 08:00 (the trigger stamped real now()).
    await raw(db, `UPDATE drafts SET settings = jsonb_set(settings, '{turnPausedAt}', '"2026-12-06T08:00:00Z"') WHERE id = $1`, [DRAFT])

    await resume(db, base) // client sends settings without the clock keys
    const live = await settingsOf(db)
    expect(live.settings.turnPausedAt).toBeUndefined()
    expect(live.settings.pausedRemainingSeconds).toBeUndefined()
    expect(live.settings.turnClockSegments).toEqual([{ start: expect.stringMatching(/^2026-12-05T22:00:00/), end: '2026-12-06T08:00:00Z' }])
    const resumedAt = live.settings.turnResumedAt as string
    expect(Date.now() - new Date(resumedAt).getTime()).toBeLessThan(60_000)

    // Simulate "resume happened at noon": move the live segment start.
    const atNoon = { ...live.settings, turnResumedAt: '2026-12-06T12:00:00Z' }
    expect(remainingTurnSeconds(live.turn_started_at, 14400, '2026-12-06T12:00:00Z', LONDON, atNoon)).toBe(7200)
    // Right after the real resume, the clock still has 2 h minus quiet-aware time since.
    const left = remainingTurnSeconds(live.turn_started_at, 14400, Date.now(), LONDON, live.settings)
    expect(left).toBeGreaterThan(7200 - 60)
    expect(left).toBeLessThanOrEqual(7200)
  })

  it('a second pause appends a segment that starts at the last resume', async () => {
    const db = await setup({ settings: base })
    await pause(db, base)
    await resume(db, base)
    const first = (await settingsOf(db)).settings
    await pause(db, base)
    await resume(db, base)
    const segs = (await settingsOf(db)).settings.turnClockSegments as Array<{ start: string; end: string }>
    expect(segs).toHaveLength(2)
    expect(segs[1].start).toBe(first.turnResumedAt)
  })

  it('clients cannot drop or forge the clock keys; a new turn clears them', async () => {
    const db = await setup({ settings: base })
    await pause(db, base)
    await resume(db, base)
    const before = (await settingsOf(db)).settings
    // Unrelated settings write that omits / forges the keys.
    await db.query(`UPDATE drafts SET settings = $2 WHERE id = $1`, [DRAFT, JSON.stringify({ ...base, turnClockSegments: [], turnResumedAt: '2000-01-01T00:00:00Z', note: 1 })])
    const after = (await settingsOf(db)).settings
    expect(after.turnClockSegments).toEqual(before.turnClockSegments)
    expect(after.turnResumedAt).toBe(before.turnResumedAt)
    expect(after.note).toBe(1)

    await pool(db, POOL)
    await autopick(db, 1) // advances current_turn
    const next = (await settingsOf(db)).settings
    expect(next.turnClockSegments).toBeUndefined()
    expect(next.turnResumedAt).toBeUndefined()
    expect(next.turnPausedAt).toBeUndefined()
  })

  it('keeps the 053 behaviour for drafts without quiet hours (back-dated start, same remaining)', async () => {
    const plain = { maxPokemonPerTeam: 2, timeLimit: 120 }
    const db = await setup({ settings: plain })
    await raw(db, `UPDATE drafts SET turn_started_at = now() - interval '30 seconds', settings = $2 WHERE id = $1`, [DRAFT, JSON.stringify(plain)])
    await pause(db, plain)
    expect((await settingsOf(db)).settings.pausedRemainingSeconds).toBe(90)
    await resume(db, plain)
    const live = await settingsOf(db)
    const elapsed = (Date.now() - new Date(live.turn_started_at).getTime()) / 1000
    expect(elapsed).toBeGreaterThan(29)
    expect(elapsed).toBeLessThan(40)
    expect(remainingTurnSeconds(live.turn_started_at, 120, Date.now(), null, live.settings)).toBeGreaterThanOrEqual(85)
  })
})
