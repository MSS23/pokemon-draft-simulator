import { describe, expect, it, vi } from 'vitest'
import { ensureDraftPrices } from '@/lib/draft-prices'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pokemonEntryId } from '@/lib/pokemon-aliases'
import { rankStandings, type StandingsMatch } from '@/lib/league-standings'

/**
 * Runs 066 in an in-memory Postgres (PGlite, nothing persisted) on top of the live pick functions, then trades,
 * runs a waiver week and times out draft turns through the new functions.
 */
const migrations = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (f: string) => readFileSync(path.join(migrations, f), 'utf8')
const sql066 = read('20261229120000_trade_review_waiver_run_best_autopick.sql')
const resolveRule = (() => {
  const src = read('20261029120000_server_costs_untiered_picks_and_auction_floor.sql')
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.resolve_draft_pick_rule')
  return src.slice(start, src.indexOf('$$;', start) + 3)
})()

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const DRAFT = id(900), LEAGUE = id(901), TRADE = id(902)

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE FUNCTION public.clerk_user_id() RETURNS text LANGUAGE sql STABLE
    AS $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub' $$;
  -- As on Supabase: new functions and tables are open to clients until a migration closes them.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  CREATE TABLE _migrations (name text, description text, rollback_sql text);
  CREATE TABLE custom_formats (id uuid PRIMARY KEY, pokemon_pricing jsonb);
  CREATE TABLE drafts (id uuid PRIMARY KEY, status text, current_turn int, current_round int, turn_started_at timestamptz,
    settings jsonb, custom_format_id uuid, updated_at timestamptz, budget_per_team int DEFAULT 100, host_id text DEFAULT 'host');
  CREATE TABLE teams (id uuid PRIMARY KEY, draft_id uuid, draft_order int, budget_remaining int, updated_at timestamptz,
    name text, owner_id text, CHECK (budget_remaining >= 0));
  CREATE TABLE participants (draft_id uuid, team_id uuid, user_id text);
  CREATE TABLE pokemon_tiers (draft_id uuid, pokemon_id text, pokemon_name text, cost int, is_legal boolean);
  CREATE TABLE picks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), draft_id uuid, team_id uuid,
    pokemon_id text, pokemon_name text, cost int, tier_name text, pick_order int, round int, UNIQUE (draft_id, pokemon_id));
  CREATE TABLE leagues (id uuid PRIMARY KEY, draft_id uuid, current_week int DEFAULT 1, settings jsonb, league_type text);
  CREATE TABLE league_teams (league_id uuid, team_id uuid);
  CREATE TABLE matches (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), league_id uuid, status text, home_team_id uuid, away_team_id uuid,
    winner_team_id uuid, home_score int, away_score int, notes text);
  CREATE TABLE match_games (match_id uuid, winner_team_id uuid);
  CREATE TABLE standings (league_id uuid, team_id uuid, wins int, losses int, draws int, points_for int, points_against int, rank int);
  CREATE TABLE trades (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), league_id uuid, team_a_id uuid, team_b_id uuid, team_a_gives text[], team_b_gives text[],
    status text, proposed_by text, responded_by uuid, responded_at timestamptz, completed_at timestamptz, updated_at timestamptz DEFAULT now(),
    commissioner_approved boolean, commissioner_notes text, commissioner_id text, week_number int, notes text, counter_to_id uuid);
  CREATE TABLE trade_approvals (trade_id uuid, approver_user_id text);
  ALTER TABLE trades ENABLE ROW LEVEL SECURITY;
  CREATE POLICY trades_select ON trades FOR SELECT USING (true);
  CREATE POLICY trades_delete_proposer_or_commish ON trades FOR DELETE USING (EXISTS ( -- 20260510184131, replaced by 066
    SELECT 1 FROM teams t WHERE t.id = trades.team_a_id AND t.owner_id = public.clerk_user_id()));
  ALTER TABLE trade_approvals ENABLE ROW LEVEL SECURITY;
  CREATE TABLE waiver_claims (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), league_id uuid, team_id uuid, claimed_pokemon_id text,
    claimed_pokemon_name text, dropped_pick_id uuid REFERENCES picks(id) ON DELETE SET NULL, status text DEFAULT 'pending',
    waiver_priority int, claimed_at timestamptz DEFAULT now(), processed_at timestamptz, notes text, created_at timestamptz DEFAULT now());
  ALTER TABLE waiver_claims ENABLE ROW LEVEL SECURITY;
  CREATE POLICY waiver_claims_select_in_league ON waiver_claims FOR SELECT USING (true); -- replaced by 066
  CREATE POLICY waiver_claims_delete_owner ON waiver_claims FOR DELETE USING (true);
  GRANT USAGE ON SCHEMA public TO authenticated;
  CREATE OR REPLACE FUNCTION public.get_current_team_id(p_draft_id uuid, p_turn integer, p_total_teams integer)
  RETURNS uuid LANGUAGE plpgsql STABLE AS $$
  DECLARE v_round int := (p_turn - 1) / p_total_teams; v_pos int := (p_turn - 1) % p_total_teams; v_order int; v_id uuid;
  BEGIN
    v_order := CASE WHEN v_round % 2 = 1 THEN p_total_teams - v_pos ELSE v_pos + 1 END;
    SELECT t.id INTO v_id FROM teams t WHERE draft_id = p_draft_id AND draft_order = v_order;
    RETURN v_id;
  END; $$;
`

/** The migrated database, built once per SQL text; each test works on its own copy. */
const templates = new Map<string, Promise<PGlite>>()
const template = (sql: string) => {
  if (!templates.has(sql)) templates.set(sql, (async () => {
    const db = new PGlite()
    await db.exec(SCHEMA)
    await db.exec(resolveRule)
    await db.exec(read('20261130220000_timeout_autopick_and_roster_completion.sql'))
    await db.exec(read('20261201120000_skip_makeup_price_caps_auto_draft.sql'))
    await db.exec(read('20261227140000_league_power_rules.sql'))
    await db.exec(sql)
    await db.exec(sql) // idempotent
    return db
  })())
  return templates.get(sql)!
}

async function base(settings: object = {}, draft: object = {}, sql = sql066) {
  const db = await (await template(sql)).clone() as PGlite
  await db.query(`INSERT INTO drafts VALUES ($1, 'active', 1, 1, now(), $2, NULL, now())`, [DRAFT, JSON.stringify({ maxPokemonPerTeam: 7, ...draft })])
  await db.query('INSERT INTO leagues VALUES ($1, $2, 1, $3)', [LEAGUE, DRAFT, JSON.stringify({ commissionerId: 'boss', weeklyTradeDeadline: false, ...settings })])
  return db
}

/** Teams 1..n with 6 Pokemon each: pick ids 10n+1.. at 10 points, and `budget` points left. */
async function league(settings: object = {}, budgets = [5, 5], draft: object = {}, sql = sql066) {
  const db = await base(settings, draft, sql)
  for (const [i, budget] of budgets.entries()) {
    const n = i + 1
    await db.query('INSERT INTO teams VALUES ($1, $2, $3, $4, now(), $5, $6)', [id(n), DRAFT, n, budget, `Team ${n}`, `user_${n}`])
    await db.query('INSERT INTO league_teams VALUES ($1, $2)', [LEAGUE, id(n)])
    for (let k = 1; k <= 6; k++) {
      await db.query('INSERT INTO picks VALUES ($1, $2, $3, $4, $5, 10, NULL, $6, 1)', [id(n * 10 + k), DRAFT, id(n), `p${n}${k}`, `Mon ${n}${k}`, n * 10 + k])
    }
  }
  return db
}

const as = (db: PGlite, sub: string | null, role = 'authenticated') =>
  db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify(sub ? { sub, role } : { role })])
const setCost = (db: PGlite, pick: number, cost: number) => db.query('UPDATE picks SET cost = $1 WHERE id = $2', [cost, id(pick)])
const budgets = async (db: PGlite) =>
  (await db.query<{ budget_remaining: number }>('SELECT budget_remaining FROM teams ORDER BY id')).rows.map(r => r.budget_remaining)
const ownerOf = async (db: PGlite, pick: number) =>
  (await db.query<{ team_id: string }>('SELECT team_id FROM picks WHERE id = $1', [id(pick)])).rows[0]?.team_id

/**
 * A trade accepted earlier under the league's settings, whatever became of the rosters since: the check on new offers
 * does not run. `before066`: nothing about its review was saved with it.
 */
const accepted = async (db: PGlite, a: number[], b: number[], hoursAgo = 0, before066 = false) => {
  await db.exec('ALTER TABLE trades DISABLE TRIGGER trades_check_open')
  await db.query(
    `INSERT INTO trades (id, league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by, responded_by, responded_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'accepted', $7, $4, now() - make_interval(hours => $8))`,
    [TRADE, LEAGUE, id(1), id(2), a.map(id), b.map(id), id(1), hoursAgo])
  if (!before066) await db.query(
    `UPDATE trades t SET veto_ends_at = CASE WHEN l.settings->>'requireCommissionerApproval' = 'true' THEN 'infinity'
       ELSE t.responded_at + make_interval(hours => public.trade_veto_hours(l.settings)) END
      FROM leagues l WHERE l.id = t.league_id AND t.id = $1`, [TRADE])
  await db.exec('ALTER TABLE trades ENABLE TRIGGER trades_check_open')
}
/** Time passes for an accepted trade. */
const pass = (db: PGlite, hours: number) => db.query(
  'UPDATE trades SET responded_at = responded_at - make_interval(hours => $1), veto_ends_at = veto_ends_at - make_interval(hours => $1)', [hours])
const setLeague = (db: PGlite, settings: object) => db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(settings)])
const execute = (db: PGlite) => db.query('SELECT public.execute_trade($1)', [TRADE])
const trade = async (db: PGlite) =>
  (await db.query<{ status: string; commissioner_notes: string | null }>('SELECT status, commissioner_notes FROM trades')).rows[0]

const propose = (db: PGlite, a = [11], b = [21]) => db.query(
  `INSERT INTO trades (id, league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by)
   VALUES ($1, $2, $3, $4, $5, $6, 'proposed', $7)`, [TRADE, LEAGUE, id(1), id(2), a.map(id), b.map(id), id(1)])
const respond = (db: PGlite, answer = 'accepted') => db.query('SELECT public.respond_to_trade($1, $2)', [TRADE, answer])
const approve = (db: PGlite, yes = true) => db.query('SELECT public.approve_trade($1, $2)', [TRADE, yes])
const settle = async (db: PGlite) => (await db.query<{ r: string[] }>('SELECT public.system_settle_due_trades() AS r')).rows[0].r
/** Whether the open transaction holds a row lock on this row (PGlite has one connection, so nothing can wait for it). */
const locked = async (db: PGlite, table: string, row: string) =>
  (await db.query<{ l: boolean }>(`SELECT xmax::text = pg_current_xact_id()::xid::text AS l FROM ${table} WHERE id = $1`, [row])).rows[0].l
/** Runs as a signed-in client, with RLS. */
const client = async <T,>(db: PGlite, sub: string, sql: string, params: unknown[] = []) => {
  await as(db, sub)
  await db.exec('SET ROLE authenticated')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('RESET ROLE') }
}

// Each test clones a whole database, which is slow beside the rest of the suite.
vi.setConfig({ testTimeout: 20_000 })

describe('066 deleting a trade', () => {
  const erase = async (db: PGlite, who: string) => (await client(db, who, 'DELETE FROM trades RETURNING id')).length

  it.each(['accepted', 'completed', 'rejected', 'cancelled', 'countered'])('nobody deletes a trade that is %s', async status => {
    const db = await league({ tradeVetoHours: 24 })
    await accepted(db, [11], [21])
    await db.query('UPDATE trades SET status = $1', [status])
    for (const who of ['user_1', 'user_2', 'boss', 'host']) expect(await erase(db, who)).toBe(0)
    expect((await trade(db)).status).toBe(status)
  })

  it('an open proposal can be deleted by its proposer or the commissioner only', async () => {
    const db = await league()
    await propose(db)
    expect(await erase(db, 'user_2')).toBe(0)
    expect(await erase(db, 'user_1')).toBe(1)
    await propose(db)
    expect(await erase(db, 'boss')).toBe(1)
  })
})

describe('066 trades', () => {
  it('swaps the picks and moves both budgets by the difference', async () => {
    const db = await league()
    await setCost(db, 11, 14)
    await accepted(db, [11], [21])
    await as(db, 'user_2')
    await execute(db)
    expect(await ownerOf(db, 11)).toBe(id(2))
    expect(await ownerOf(db, 21)).toBe(id(1))
    expect(await budgets(db)).toEqual([9, 1])
  })

  it('refuses a trade that puts either side over budget, and changes nothing', async () => {
    const db = await league()
    await setCost(db, 11, 16)
    await accepted(db, [11], [21])
    await as(db, 'user_2')
    await expect(execute(db)).rejects.toThrow('Team 2 would be 1 points over budget')
    expect(await budgets(db)).toEqual([5, 5])
    expect(await ownerOf(db, 11)).toBe(id(1))
  })

  it('refuses rosters under the minimum and over the limit', async () => {
    const db = await league({}, [50, 50])
    await accepted(db, [11, 12], [21])
    await as(db, 'user_2')
    await expect(execute(db)).rejects.toThrow('Team 1 would have 5 Pokemon (minimum 6)')
    await db.query(`UPDATE drafts SET settings = '{"maxPokemonPerTeam":6}'`)
    await db.query('DELETE FROM trades')
    await accepted(db, [11], [21, 22])
    await expect(execute(db)).rejects.toThrow(/Team 1 would have 7 Pokemon \(limit 6\)|Team 2 would have 5 Pokemon \(minimum 6\)/)
  })

  it.each(['user_1', 'boss'])('an open tab of %s completes a trade only when the cron would', async who => {
    const db = await league({ tradeVetoHours: 24 })
    await accepted(db, [11], [21], 23)
    const refused = async (reason: string) => {
      await as(db, who)
      await expect(execute(db)).rejects.toThrow(reason)
      await as(db, null)
      expect(await settle(db)).toEqual([])
      expect((await trade(db)).status).toBe('accepted')
    }
    await refused('still in its veto window')
    await setLeague(db, { tradeVetoHours: 0 }) // the window it was accepted under still counts
    await refused('still in its veto window')
    await pass(db, 2)
    await setLeague(db, { rosterLocked: true })
    await refused('Rosters are currently locked')
    await setLeague(db, { rosterLocked: false, enableTrades: false })
    await refused('Trades are disabled')
    await setLeague(db, { enableTrades: true })
    await as(db, who)
    await execute(db)
    expect((await trade(db)).status).toBe('completed')
  })

  it('the commissioner goes past the window and a roster lock by approving', async () => {
    const db = await league({ tradeVetoHours: 24, rosterLocked: true })
    await accepted(db, [11], [21], 1)
    await as(db, 'boss')
    await approve(db)
    expect((await trade(db)).status).toBe('completed')
  })

  it('a trade the commissioner accepted for a team completes when its window ends; one nobody accepted does not', async () => {
    const db = await league({ tradeVetoHours: 24 })
    await propose(db)
    await as(db, 'boss')
    await respond(db)
    await pass(db, 25)
    const { rows: [saved] } = await db.query<{ veto_ends_at: Date }>('SELECT veto_ends_at FROM trades')
    await db.query('UPDATE trades SET veto_ends_at = NULL') // as before 066: who accepted is unknown
    await as(db, 'user_2')
    await expect(execute(db)).rejects.toThrow('has not been accepted by the receiving team')
    expect(await settle(db)).toEqual([])
    await db.query('UPDATE trades SET veto_ends_at = $1', [saved.veto_ends_at])
    expect(await settle(db)).toEqual([TRADE])
  })

  it.each([[[], []], [[11], []], [[], [21]]])('refuses a trade of %j for %j', async (a, b) => {
    const db = await league({}, [50, 50])
    await expect(propose(db, a, b)).rejects.toThrow('Each team must give at least one Pokemon')
    // One from before the trigger existed.
    await db.exec('ALTER TABLE trades DISABLE TRIGGER trades_check_open')
    await propose(db, a, b)
    await as(db, 'user_2')
    await expect(respond(db)).rejects.toThrow('Each team must give at least one Pokemon')
    expect((await trade(db)).status).toBe('proposed')
    await db.query(`UPDATE trades SET status = 'accepted', responded_by = team_b_id, responded_at = now()`)
    expect(await settle(db)).toEqual([])
    expect(await trade(db)).toMatchObject({ status: 'cancelled', commissioner_notes: expect.stringContaining('at least one Pokemon') })
    expect(await ownerOf(db, 11)).toBe(id(1))
    expect(await ownerOf(db, 21)).toBe(id(2))
  })

  it('refuses an empty counter and keeps the original offer open', async () => {
    const db = await league()
    await propose(db)
    await expect(client(db, 'user_2', 'SELECT public.counter_trade($1, $2, $3, 1)', [TRADE, [id(21)], []])).rejects.toThrow('Each team must give at least one Pokemon')
    expect((await trade(db)).status).toBe('proposed')
  })

  it('settles trades once the window ended, and never one still open or waiting for approval', async () => {
    const open = await league({ tradeVetoHours: 24 })
    await accepted(open, [11], [21], 23)
    expect(await settle(open)).toEqual([])
    await pass(open, 2)
    expect(await settle(open)).toEqual([TRADE])
    expect(await settle(open)).toEqual([])
    const held = await league({ tradeVetoHours: 24, requireCommissionerApproval: true })
    await accepted(held, [11], [21], 48)
    expect(await settle(held)).toEqual([])
  })

  it('cancels a due trade that no longer fits, with the reason', async () => {
    const db = await league({ tradeVetoHours: 12 })
    await accepted(db, [11], [21], 13)
    await db.query('DELETE FROM picks WHERE id = $1', [id(21)])
    await db.query('SELECT public.system_settle_due_trades()')
    expect(await trade(db)).toMatchObject({ status: 'cancelled', commissioner_notes: expect.stringContaining('no longer on the team') })
    expect(await ownerOf(db, 11)).toBe(id(1))
  })
})

describe('066 vetoes', () => {
  it('refuses a veto once the window ended, also while a roster lock holds the trade', async () => {
    const db = await league({ tradeVetoHours: 24, rosterLocked: true })
    await accepted(db, [11], [21], 25)
    await as(db, 'boss')
    await expect(approve(db, false)).rejects.toThrow('The veto window for this trade has ended')
    expect((await db.query('SELECT status, commissioner_approved FROM trades')).rows).toEqual([{ status: 'accepted', commissioner_approved: null }])
    await db.query(`UPDATE leagues SET settings = settings || '{"rosterLocked": false}'`)
    await as(db, null)
    expect(await settle(db)).toEqual([TRADE])
  })

  it('takes a veto inside the window, and of an offer nobody accepted yet', async () => {
    const db = await league({ tradeVetoHours: 24 })
    await accepted(db, [11], [21], 23)
    await as(db, 'boss')
    await approve(db, false)
    expect((await trade(db)).status).toBe('rejected')
    await db.query('DELETE FROM trades')
    await propose(db)
    await as(db, 'boss')
    await approve(db, false)
    expect((await trade(db)).status).toBe('rejected')
  })

  it('has no time limit when the league requires approval, whatever window is saved', async () => {
    const db = await league({ requireCommissionerApproval: true, tradeVetoHours: 24 })
    await accepted(db, [11], [21], 500)
    await as(db, 'boss')
    await approve(db, false)
    expect((await trade(db)).status).toBe('rejected')
  })

  it.each(['nobody known accepted', 'was accepted after the deadline'])('a trade from before 066 that %s still waits for the commissioner, who can veto it', async why => {
    const db = await league({ tradeVetoHours: 24, tradeDeadlineWeek: 3 })
    await accepted(db, [11], [21], 48, true)
    await db.query(why.startsWith('nobody') ? 'UPDATE trades SET responded_by = NULL' : 'UPDATE leagues SET current_week = 4')
    expect(await settle(db)).toEqual([])
    await as(db, 'boss')
    await approve(db, false)
    expect((await trade(db)).status).toBe('rejected')
  })

  /** Accepted by the other coach under `settings`, `hours` ago. */
  const answered = async (settings: object, hours: number) => {
    const db = await league(settings)
    await propose(db)
    await as(db, 'user_2')
    await respond(db)
    await pass(db, hours)
    return db
  }

  it.each([
    ['a longer window', { tradeVetoHours: 72 }],
    ['approval', { requireCommissionerApproval: true }],
  ])('changing the league to %s does not reopen a window that ended', async (_, change) => {
    const db = await answered({ tradeVetoHours: 12 }, 13)
    await setLeague(db, change)
    await as(db, 'boss')
    await expect(approve(db, false)).rejects.toThrow('The veto window for this trade has ended')
    expect(await settle(db)).toEqual([TRADE]) // the cron
    const tab = await answered({ tradeVetoHours: 12 }, 13)
    await setLeague(tab, change)
    await as(tab, 'user_1')
    await execute(tab) // a coach's open page
    expect((await trade(tab)).status).toBe('completed')
  })

  it('a settings change does not cut short a window or an approval a trade was accepted under', async () => {
    for (const [settings, hours, reason] of [
      [{ tradeVetoHours: 24 }, 23, 'still in its veto window'],
      [{ tradeVetoHours: 24, requireCommissionerApproval: true }, 500, 'needs commissioner approval'],
    ] as const) {
      const db = await answered(settings, hours)
      await setLeague(db, { tradeVetoHours: 0, requireCommissionerApproval: false })
      expect(await settle(db)).toEqual([])
      await expect(execute(db)).rejects.toThrow(reason)
      await as(db, 'boss')
      await approve(db, false)
      expect((await trade(db)).status).toBe('rejected')
    }
  })

  it('a client cannot send an offer with its own veto deadline', async () => {
    const db = await league({ tradeVetoHours: 24 })
    await expect(client(db, 'user_1', `INSERT INTO trades (league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by, veto_ends_at)
      VALUES ($1, $2, $3, $4, $5, 'proposed', $6, now())`, [LEAGUE, id(1), id(2), [id(11)], [id(21)], id(1)])).rejects.toThrow('row-level security')
  })
})

describe('066 new offers are checked like a completed trade', () => {
  const INSERT = `INSERT INTO trades (league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by) VALUES ($1, $2, $3, $4, $5, 'proposed', $6) RETURNING id`
  const send = (db: PGlite, gives: number[], wants: number[], sub = 'user_1') => client(db, sub, INSERT, [LEAGUE, id(1), id(2), gives.map(id), wants.map(id), id(1)])
  const counter = (db: PGlite, gives: number[], wants: number[]) => client(db, 'user_2', 'SELECT * FROM public.counter_trade($1, $2, $3, 1)', [TRADE, gives.map(id), wants.map(id)])

  // [why, draft settings, pick costs, team 1 gives, team 2 gives, error]
  const bad: [string, object, [number, number][], number[], number[], string][] = [
    ['a Pokemon the giver does not own', {}, [], [31], [21], 'no longer on the team'],
    ['a Pokemon the other team does not own', {}, [], [11], [31], 'no longer on the team'],
    ['the same Pokemon twice', {}, [], [11, 11], [21, 22], 'no longer on the team'],
    ['more points than the first team has', {}, [[21, 16]], [11], [21], 'Team 1 would be 1 points over budget'],
    ['more points than the second team has', {}, [[11, 16]], [11], [21], 'Team 2 would be 1 points over budget'],
    ['a roster over the limit', { maxPokemonPerTeam: 6 }, [], [11], [21, 22], 'would have'],
    ['a roster under the minimum', {}, [[21, 20]], [11, 12], [21], 'Team 1 would have 5 Pokemon (minimum 6)'],
    ['a broken price cap', { priceCaps: [{ minCost: 12, maxCount: 0 }] }, [[11, 12]], [11], [21], 'Team 2 would have 1 Pokemon at 12+ pts (limit 0)'],
    ['an overfull tier', TIERS, [[11, 25], [21, 30]], [11], [22], 'Team 2 would have 2 Pokemon in tier S (limit 1)'],
  ]
  it.each(bad)('refuses %s, as an offer and as a counter, and keeps the original open', async (_, draft, costs, a, b, error) => {
    const db = await league({}, [5, 5, 5], draft)
    await propose(db, [13], [23])
    for (const [pick, cost] of costs) await setCost(db, pick, cost)
    await expect(send(db, a, b)).rejects.toThrow(error)
    await expect(counter(db, b, a)).rejects.toThrow(error)
    expect((await db.query('SELECT id, status FROM trades')).rows).toEqual([{ id: TRADE, status: 'proposed' }])
  })

  it('takes one that fits, moves nothing yet, and checks the rosters again when it is accepted', async () => {
    const db = await league()
    await setCost(db, 11, 15)
    const [sent] = await send(db, [11], [21]) as { id: string }[]
    expect(await budgets(db)).toEqual([5, 5])
    expect(await ownerOf(db, 11)).toBe(id(1))
    await db.query('UPDATE teams SET budget_remaining = 4 WHERE id = $1', [id(2)])
    await as(db, 'user_2')
    await expect(db.query(`SELECT public.respond_to_trade($1, 'accepted')`, [sent.id])).rejects.toThrow('Team 2 would be 1 points over budget')
    expect((await trade(db)).status).toBe('proposed')
  })

  it('tells an outsider nothing about rosters or points', async () => {
    const db = await league({}, [5, 5, 5])
    await setCost(db, 11, 16)
    await expect(send(db, [11], [21], 'user_3')).rejects.toThrow('row-level security')
  })
})

describe('066 accepting and approving are one step', () => {
  it('accepting with no review completes the trade', async () => {
    const db = await league()
    await setCost(db, 11, 14)
    await propose(db)
    await as(db, 'user_2')
    await respond(db)
    expect((await trade(db)).status).toBe('completed')
    expect(await ownerOf(db, 11)).toBe(id(2))
    expect(await budgets(db)).toEqual([9, 1])
  })

  it('an acceptance that does not fit leaves the offer open', async () => {
    const db = await league()
    await setCost(db, 11, 16)
    await propose(db)
    await as(db, 'user_2')
    await expect(respond(db)).rejects.toThrow('Team 2 would be 1 points over budget')
    expect((await trade(db)).status).toBe('proposed')
    expect(await budgets(db)).toEqual([5, 5])
  })

  it('approving completes the trade, or changes nothing', async () => {
    const db = await league({ requireCommissionerApproval: true })
    await propose(db)
    await as(db, 'user_2')
    await respond(db)
    expect((await trade(db)).status).toBe('accepted')
    await setCost(db, 11, 16)
    await as(db, 'boss')
    await expect(approve(db)).rejects.toThrow('over budget')
    expect((await db.query('SELECT status, commissioner_approved FROM trades')).rows).toEqual([{ status: 'accepted', commissioner_approved: null }])
    await setCost(db, 11, 10)
    await approve(db)
    expect((await trade(db)).status).toBe('completed')
    expect(await ownerOf(db, 11)).toBe(id(2))
  })

  it('the cron finishes trades an older version left accepted or approved', async () => {
    const plain = await league()
    await accepted(plain, [11], [21])
    expect(await settle(plain)).toEqual([TRADE])
    const approved = await league({ requireCommissionerApproval: true })
    await accepted(approved, [11], [21])
    expect(await settle(approved)).toEqual([])
    await approved.query('UPDATE trades SET commissioner_approved = true')
    expect(await settle(approved)).toEqual([TRADE])
  })
})

describe('066 Sunday lock', () => {
  it("runs on the league's clock and is on unless switched off", async () => {
    const db = await base({})
    const reason = async (settings: object, at: string, draft: object = {}, commissioner = false) => {
      await db.query('UPDATE leagues SET settings = $1', [{ weeklyTradeDeadline: true, ...settings }])
      await db.query('UPDATE drafts SET settings = $1', [draft])
      return (await db.query<{ r: string | null }>('SELECT public.trade_closed_reason($1, $2, $3) AS r', [LEAGUE, commissioner, at])).rows[0].r
    }
    // 2027-01-03 is a Sunday. 03:00 UTC is still Saturday in New York.
    expect(await reason({}, '2027-01-03T03:00:00Z')).toBe('Trades are locked on Sunday, match day (UTC). They reopen on Monday.')
    expect(await reason({ weeklyTradeDeadline: undefined }, '2027-01-03T03:00:00Z')).toContain('locked on Sunday')
    expect(await reason({ timeZone: 'America/New_York' }, '2027-01-03T03:00:00Z')).toBeNull()
    expect(await reason({ timeZone: 'America/New_York' }, '2027-01-04T03:00:00Z')).toContain('(America/New York)')
    expect(await reason({ timeZone: 'Nowhere/City' }, '2027-01-04T03:00:00Z', { quietHours: { timeZone: 'America/New_York' } })).toContain('(America/New York)')
    expect(await reason({ weeklyTradeDeadline: false }, '2027-01-03T03:00:00Z')).toBeNull()
    expect(await reason({}, '2027-01-04T00:00:00Z')).toBeNull()
    expect(await reason({}, '2027-01-03T03:00:00Z', {}, true)).toContain('locked on Sunday')
    expect(await reason({ adminOverrideTradeDeadline: true }, '2027-01-03T03:00:00Z', {}, true)).toBeNull()
    expect(await reason({ adminOverrideTradeDeadline: true }, '2027-01-03T03:00:00Z')).toContain('locked on Sunday')
  })

  /** 066 as it behaves on a Sunday: callers pass no time, so only the default changes. */
  const sunday = sql066.replace('p_now timestamptz DEFAULT NOW()', "p_now timestamptz DEFAULT '2027-01-03T12:00:00Z'")
  const INSERT = `INSERT INTO trades (id, league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by)
    VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'proposed', $6)`
  const offer = [LEAGUE, id(1), id(2), [id(11)], [id(21)], id(1)]

  it('refuses offers, acceptances and counters, whatever client sends them, and still lets a coach decline', async () => {
    expect(sunday).not.toBe(sql066)
    const db = await league({ weeklyTradeDeadline: true }, [5, 5], {}, sunday)
    await as(db, null)
    await propose(db)
    await expect(client(db, 'user_1', INSERT, offer)).rejects.toThrow('Trades are locked on Sunday')
    await as(db, 'user_2')
    await expect(respond(db)).rejects.toThrow('Trades are locked on Sunday')
    await expect(respond(db, 'countered')).rejects.toThrow('Trades are locked on Sunday')
    expect((await trade(db)).status).toBe('proposed')
    await respond(db, 'rejected')
    expect((await trade(db)).status).toBe('rejected')
  })

  it('takes offers from the giving team on other days, and only from it', async () => {
    const db = await league()
    await client(db, 'user_1', INSERT, offer)
    await expect(client(db, 'user_2', INSERT, offer)).rejects.toThrow('row-level security')
  })
})

describe('066 commissioner', () => {
  const HOSTED = { commissionerId: null }
  it.each([['host', HOSTED, true], ['host', { commissionerId: '' }, true], ['host', {}, false], ['boss', {}, true], ['user_1', HOSTED, false]])(
    '%s in a league with %j: %s', async (who, settings, expected) => {
      const db = await base(settings)
      expect((await db.query<{ r: boolean }>('SELECT public.is_league_commissioner($1, $2) AS r', [LEAGUE, who])).rows[0].r).toBe(expected)
    })

  it('the draft host can answer, approve, complete, cancel, record and run waivers when no commissioner is named', async () => {
    const review = { ...HOSTED, requireCommissionerApproval: true }
    const approved = await league(review)
    await propose(approved)
    await as(approved, 'host')
    await respond(approved)
    await approve(approved)
    expect((await trade(approved)).status).toBe('completed')
    await client(approved, 'host', 'INSERT INTO trade_approvals VALUES ($1, $2)', [TRADE, 'host'])
    await expect(client(approved, 'user_1', 'INSERT INTO trade_approvals VALUES ($1, $2)', [TRADE, 'user_1'])).rejects.toThrow('row-level security')

    const executed = await league(review)
    await accepted(executed, [11], [21])
    await as(executed, 'host')
    await expect(execute(executed)).rejects.toThrow('needs commissioner approval')
    await approve(executed)
    expect((await trade(executed)).status).toBe('completed')

    const cancelled = await league(HOSTED)
    await propose(cancelled)
    await as(cancelled, 'host')
    await cancelled.query('SELECT public.cancel_trade($1)', [TRADE])
    expect((await trade(cancelled)).status).toBe('cancelled')

    const waivers = await league({ ...WEEKLY, ...HOSTED })
    await free(waivers, 'a', 10)
    await queue(waivers, 1, 'a', 11)
    await as(waivers, 'host')
    expect(await run(waivers)).toHaveLength(1)
  })
})

describe('066 split conferences share one draft', () => {
  const OTHER = id(903)
  /** Teams 1 and 2 play in LEAGUE, team 3 in the other conference, whose rules are loose. */
  const split = async (settings: object = {}) => {
    const db = await league(settings, [50, 50, 50])
    await db.query('INSERT INTO leagues VALUES ($1, $2, 1, $3)', [OTHER, DRAFT, JSON.stringify({ commissionerId: 'boss', weeklyTradeDeadline: false, allowInSeasonWaivers: true, freeAgentPicksAllowed: 99, ...settings })])
    await db.query('UPDATE league_teams SET league_id = $1 WHERE team_id = $2', [OTHER, id(3)])
    return db
  }
  const INSERT = `INSERT INTO trades (league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by) VALUES ($1, $2, $3, $4, $5, 'proposed', $6)`

  it('takes no offer with a team of the other conference, under either league', async () => {
    const db = await split()
    for (const l of [LEAGUE, OTHER]) {
      await expect(client(db, 'user_1', INSERT, [l, id(1), id(3), [id(11)], [id(31)], id(1)])).rejects.toThrow('row-level security')
    }
    await expect(client(db, 'user_1', INSERT, [OTHER, id(1), id(2), [id(11)], [id(21)], id(1)])).rejects.toThrow('row-level security')
    await client(db, 'user_1', INSERT, [LEAGUE, id(1), id(2), [id(11)], [id(21)], id(1)])
  })

  it('completes no such trade that is already there: the cron cancels it with the reason', async () => {
    const db = await split()
    await accepted(db, [11], [21])
    await db.query('UPDATE trades SET team_b_id = $1, responded_by = $1, team_b_gives = $2', [id(3), [id(31)]])
    await as(db, 'user_3')
    await expect(execute(db)).rejects.toThrow('Both teams must belong to this league')
    await as(db, null)
    expect(await settle(db)).toEqual([])
    expect(await trade(db)).toMatchObject({ status: 'cancelled', commissioner_notes: expect.stringContaining('must belong to this league') })
    expect(await ownerOf(db, 11)).toBe(id(1))
  })

  it("refuses a claim made under the other conference's rules, at once, queued or in the run", async () => {
    const now = await split()
    await free(now, 'a', 10)
    await as(now, 'user_1')
    const claim = (l: string) => now.query('SELECT public.process_waiver_claim($1, $2, $3, $3, 10, $4)', [l, id(1), 'a', id(11)])
    await expect(claim(OTHER)).rejects.toThrow('Team does not belong to this league')
    await claim(LEAGUE)

    const weekly = await split(WEEKLY)
    await free(weekly, 'a', 10)
    const queued = 'INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id) VALUES ($1, $2, $3, $3, $4)'
    await expect(client(weekly, 'user_3', queued, [LEAGUE, id(3), 'a', id(31)])).rejects.toThrow('row-level security')
    await client(weekly, 'user_3', queued, [OTHER, id(3), 'a', id(31)])
    await weekly.query('UPDATE waiver_claims SET league_id = $1', [LEAGUE]) // one from before 066
    await as(weekly, null, 'service_role')
    expect(await run(weekly)).toEqual([])
    expect((await claims(weekly))[0]).toMatchObject({ status: 'rejected', notes: 'Team is not in this league' })
  })
})

describe('066 price caps after the draft', () => {
  const CAPS = { priceCaps: [{ minCost: 20, maxCount: 1 }, { minCost: 5, maxCost: 6, maxCount: 1 }, { minCost: 5, maxCost: 5, maxCount: 0 }, 'junk', { minCost: 1 }] }
  it('a trade may not break one on either side; like for like is fine', async () => {
    const db = await league({}, [90, 90], CAPS)
    await setCost(db, 11, 25); await setCost(db, 21, 30)
    await accepted(db, [11], [22])
    await as(db, 'user_2')
    await expect(execute(db)).rejects.toThrow('Team 2 would have 2 Pokemon at 20+ pts (limit 1)')
    await db.query('DELETE FROM trades')
    await accepted(db, [12], [21])
    await expect(execute(db)).rejects.toThrow('Team 1 would have 2 Pokemon at 20+ pts (limit 1)')
    expect(await budgets(db)).toEqual([90, 90])
    await db.query('DELETE FROM trades')
    await accepted(db, [11], [21])
    await execute(db)
    expect(await ownerOf(db, 11)).toBe(id(2))
  })

  it('checks every cap, and only refuses what makes a team worse', async () => {
    const db = await league({}, [90, 90], CAPS)
    await setCost(db, 11, 25); await setCost(db, 12, 25); await setCost(db, 21, 5)
    await as(db, 'user_2')
    await accepted(db, [13], [21])
    await expect(execute(db)).rejects.toThrow('Team 1 would have 1 Pokemon at 5 pts (limit 0)')
    await db.query('DELETE FROM trades')
    await accepted(db, [13], [22]) // team 1 already holds two at 20+
    await execute(db)
    expect((await trade(db)).status).toBe('completed')
  })

  it('a claim may not break one, at once or in the weekly run, in tiered drafts too', async () => {
    for (const draft of [CAPS, { ...CAPS, scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'S', minCost: 0, slotsPerTeam: 9 }] } }]) {
      const db = await league({ allowInSeasonWaivers: true, freeAgentPicksAllowed: 9 }, [90, 90], draft)
      await setCost(db, 11, 25)
      await free(db, 'star', 40); await free(db, 'other', 22)
      await as(db, 'user_1')
      const claim = (mon: string, cost: number, drop: number) =>
        db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, $4, $5)', [LEAGUE, id(1), mon, cost, id(drop)])
      await expect(claim('star', 40, 12)).rejects.toThrow('Price cap: Team 1 would have 2 Pokemon at 20+ pts (limit 1)')
      await claim('star', 40, 11)
      await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
      await queue(db, 1, 'other', 12)
      await as(db, 'boss')
      expect(await run(db)).toEqual([])
      expect((await db.query(`SELECT notes FROM waiver_claims WHERE claimed_pokemon_id = 'other'`)).rows).toEqual([{ notes: expect.stringContaining('Price cap') }])
    }
  })
})

describe('066 counter_trade', () => {
  const counter = (db: PGlite, sub: string, gives = [22], wants = [12]) => client<{ status: string; proposed_by: string; team_a_id: string; team_b_id: string; counter_to_id: string }>(
    db, sub, 'SELECT * FROM public.counter_trade($1, $2, $3, 3, $4)', [TRADE, gives.map(id), wants.map(id), '[Counter-offer]'])
  const all = async (db: PGlite) => (await db.query<{ status: string }>('SELECT status FROM trades ORDER BY status')).rows.map(r => r.status)

  it('closes the offer and sends the new one from the answering team', async () => {
    const db = await league()
    await propose(db)
    const [sent] = await counter(db, 'user_2')
    expect(sent).toMatchObject({ status: 'proposed', proposed_by: id(2), team_a_id: id(2), team_b_id: id(1), team_a_gives: [id(22)], team_b_gives: [id(12)], counter_to_id: TRADE, week_number: 3, notes: '[Counter-offer]' })
    expect(await all(db)).toEqual(['countered', 'proposed'])
  })

  it('leaves the offer open when the new one cannot be saved', async () => {
    const db = await league()
    await propose(db)
    await db.exec(`ALTER TABLE trades ADD CONSTRAINT refuse CHECK (counter_to_id IS NULL)`)
    await expect(counter(db, 'user_2')).rejects.toThrow('refuse')
    expect(await all(db)).toEqual(['proposed'])
    await db.exec('ALTER TABLE trades DROP CONSTRAINT refuse')
    // The deadline passes between the two steps: the insert trigger refuses.
    await db.exec(`CREATE OR REPLACE FUNCTION public.trades_check_open() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'closed'; END $$`)
    await expect(counter(db, 'user_2')).rejects.toThrow('closed')
    expect(await all(db)).toEqual(['proposed'])
  })

  it('is for the team that received the offer, once', async () => {
    const db = await league({}, [5, 5, 5])
    await propose(db)
    for (const sub of ['user_1', 'user_3']) await expect(counter(db, sub)).rejects.toThrow('Only the receiving team owner')
    await counter(db, 'user_2')
    await expect(counter(db, 'user_2')).rejects.toThrow('no longer open')
    expect(await all(db)).toEqual(['countered', 'proposed'])
  })
})

const TIERS = { scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'S', minCost: 20, slotsPerTeam: 1 }, { name: 'A', minCost: 10, slotsPerTeam: 6 }, { name: 'B', minCost: 0, slotsPerTeam: 2 }] } }

describe('066 tiered leagues', () => {
  it('a trade may not overfill a tier on either side, and moves no points', async () => {
    const db = await league({}, [0, 0], TIERS)
    await setCost(db, 11, 25); await setCost(db, 21, 30)
    await accepted(db, [11], [22])
    await as(db, 'user_2')
    await expect(execute(db)).rejects.toThrow('Team 2 would have 2 Pokemon in tier S (limit 1)')
    await db.query('DELETE FROM trades')
    await accepted(db, [12], [21])
    await expect(execute(db)).rejects.toThrow('Team 1 would have 2 Pokemon in tier S (limit 1)')
    await db.query('DELETE FROM trades')
    await accepted(db, [11], [21])
    await execute(db)
    expect(await ownerOf(db, 11)).toBe(id(2))
    expect(await budgets(db)).toEqual([0, 0])
  })

  it('uses the tier recorded with the pick before its cost', async () => {
    const db = await league({}, [0, 0], TIERS)
    await db.query(`UPDATE picks SET tier_name = 'S' WHERE id = ANY ($1)`, [[id(11), id(21)]])
    await accepted(db, [11], [22])
    await as(db, 'user_2')
    await expect(execute(db)).rejects.toThrow('tier S (limit 1)')
  })

  it('a claim needs a free slot in its tier, costs no points, and may always swap like for like', async () => {
    const claim = (db: PGlite, mon: string, cost: number, drop: number) =>
      db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, $4, $5)', [LEAGUE, id(1), mon, cost, id(drop)])
    const db = await league({ allowInSeasonWaivers: true, freeAgentPicksAllowed: 9 }, [0, 0], TIERS)
    await setCost(db, 11, 25)
    await free(db, 'star', 40); await free(db, 'other', 22)
    await as(db, 'user_1')
    await expect(claim(db, 'star', 40, 12)).rejects.toThrow('Tier S is full (1/1). Drop a Pokemon from that tier.')
    await claim(db, 'star', 40, 11)
    expect((await db.query(`SELECT cost, tier_name FROM picks WHERE pokemon_id = 'star'`)).rows).toEqual([{ cost: 40, tier_name: 'S' }])
    expect(await budgets(db)).toEqual([0, 0])
    // A queued claim meets the same check.
    await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
    await queue(db, 1, 'other', 12)
    await as(db, 'boss')
    expect(await run(db)).toEqual([])
    expect((await db.query(`SELECT notes FROM waiver_claims WHERE claimed_pokemon_id = 'other'`)).rows).toEqual([{ notes: expect.stringContaining('Tier S is full') }])
  })
})

describe('066 custom pools', () => {
  const FORMAT = id(950)
  const setup = async (settings: object) => {
    const db = await league({ freeAgentPicksAllowed: 9, allowInSeasonWaivers: true, ...settings }, [5, 5])
    await db.query('INSERT INTO custom_formats VALUES ($1, $2)', [FORMAT, JSON.stringify({ magikarp: 1, mewtwo: 40, nidoranf: 3 })])
    await db.query('UPDATE drafts SET custom_format_id = $1', [FORMAT])
    return db
  }
  const claim = (db: PGlite, mon: string, name: string, drop = 11) =>
    db.query('SELECT public.process_waiver_claim($1, $2, $3, $4, 1, $5)', [LEAGUE, id(1), mon, name, id(drop)])

  it('refuses an id sent with the name of a cheaper Pokemon', async () => {
    const db = await setup({})
    await as(db, 'user_1')
    await expect(claim(db, '150', 'magikarp')).rejects.toThrow('not in this draft pool')
    await expect(claim(db, 'made-up', 'magikarp')).rejects.toThrow('not in this draft pool')
    await expect(claim(db, '150', 'mewtwo')).rejects.toThrow('Insufficient budget: need 30 extra points')
    expect(await budgets(db)).toEqual([5, 5])
    await claim(db, '129', 'MAGIKARP!!')
    await claim(db, '29', 'Nidoran♀', 12)
    expect((await db.query(`SELECT pokemon_id, pokemon_name, cost FROM picks WHERE round = 0 ORDER BY pick_order`)).rows).toEqual([
      { pokemon_id: '129', pokemon_name: 'Magikarp', cost: 1 }, { pokemon_id: '29', pokemon_name: 'Nidoran-F', cost: 3 }])
  })

  it('refuses the same trick in a queued claim', async () => {
    const db = await setup(WEEKLY)
    await client(db, 'user_1', `INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id) VALUES ($1, $2, '150', 'magikarp', $3)`, [LEAGUE, id(1), id(11)])
    await as(db, 'boss')
    expect(await run(db)).toEqual([])
    expect((await claims(db))[0]).toMatchObject({ status: 'rejected', notes: 'Pokemon is not in this draft pool' })
  })

  it('the catalogue holds exactly the Pokemon in public/data', () => {
    const seeds = readdirSync(migrations).map(read).filter(sql => sql.includes('INSERT INTO public.pokemon_catalogue'))
    const seeded = new Map(seeds.flatMap(sql => [...sql.matchAll(/(?<=^|\s)(\d+):([a-z0-9-]+)(?=\s)/gm)].map(m => [m[1], m[2]] as const)))
    const data = path.join(__dirname, '..', 'public', 'data')
    const json = (f: string) => JSON.parse(readFileSync(path.join(data, f), 'utf8'))
    const manifest = json('format-manifest.json')
    const entries: { id?: number; nationalDex: number; name: string }[] = [`pokemon_index_${manifest.pokemonIndexHash}.json`, `pokemon_forms_${manifest.pokemonFormsHash}.json`]
      .flatMap(f => { const v = json(f); return Array.isArray(v) ? v : Object.values(v) as never[] })
    expect(seeded).toEqual(new Map(entries.map(e => [pokemonEntryId(e as never), e.name])))
  })
})

describe('066 trade deadline', () => {
  const LATE = { tradeVetoHours: 24, tradeDeadlineWeek: 3 }
  const week = (db: PGlite, n: number) => db.query('UPDATE leagues SET current_week = $1', [n])

  it('refuses an acceptance after the deadline, so nothing settles, but still lets the coach decline', async () => {
    const db = await league(LATE)
    await week(db, 4)
    await propose(db)
    await as(db, 'user_2')
    await expect(respond(db)).rejects.toThrow('The trade deadline (week 3) has passed')
    expect((await trade(db)).status).toBe('proposed')
    expect(await settle(db)).toEqual([])
    await respond(db, 'rejected')
    expect((await trade(db)).status).toBe('rejected')
  })

  it('a trade accepted in time completes after the deadline, through the cron or a coach', async () => {
    for (const finish of [settle, async (db: PGlite) => { await as(db, 'user_1'); await execute(db) }]) {
      const db = await league(LATE)
      await week(db, 3)
      await propose(db)
      await as(db, 'user_2')
      await respond(db)
      await week(db, 4)
      await pass(db, 25)
      await finish(db)
      expect((await trade(db)).status).toBe('completed')
    }
  })

  it('leaves a late acceptance from before 066 to the commissioner', async () => {
    const db = await league(LATE)
    await week(db, 4)
    await accepted(db, [11], [21], 48, true)
    expect(await settle(db)).toEqual([])
    await as(db, 'user_1')
    await expect(execute(db)).rejects.toThrow('deadline (week 3) has passed')
    await as(db, 'boss')
    await expect(execute(db)).rejects.toThrow('deadline (week 3) has passed')
    await approve(db)
    expect((await trade(db)).status).toBe('completed')
  })

  it('refuses while rosters are locked or trades are off, and the commissioner may accept late with the override on', async () => {
    const locked = await league({ rosterLocked: true })
    await propose(locked)
    await as(locked, 'user_2')
    await expect(respond(locked)).rejects.toThrow('Rosters are currently locked')
    const off = await league({ enableTrades: false })
    await propose(off)
    await as(off, 'user_2')
    await expect(respond(off)).rejects.toThrow('Trades are disabled')
    const late = await league({ ...LATE, adminOverrideTradeDeadline: true })
    await week(late, 4)
    await propose(late)
    await as(late, 'boss')
    await respond(late)
    expect((await trade(late)).status).toBe('accepted')
  })

  it('one league with malformed settings does not stop the others from settling', async () => {
    const db = await league({ tradeVetoHours: 24 })
    await accepted(db, [11], [21], 25)
    await db.query('INSERT INTO leagues VALUES ($1, $2, 1, $3)', [id(903), DRAFT, JSON.stringify({ tradeVetoHours: 24, tradeDeadlineWeek: 'soon', enableTrades: 'maybe', rosterLocked: 'x' })])
    await db.query(`INSERT INTO trades (id, league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by, responded_by, responded_at)
      VALUES ($1, $2, $3, $4, $5, $6, 'accepted', $7, $4, now() - interval '30 hours')`, [id(904), id(903), id(1), id(2), [id(12)], [id(22)], id(1)])
    expect(await settle(db)).toContain(TRADE)
  })
})

const WEEKLY = { waiverPriority: 'inverse_standings', allowInSeasonWaivers: true }
const free = (db: PGlite, mon: string, cost: number) => db.query('INSERT INTO pokemon_tiers VALUES ($1, $2, $2, $3, true)', [DRAFT, mon, cost])
const queue = async (db: PGlite, teamNo: number, mon: string, drop: number) => {
  // PGlite's clock has 1 ms steps: without a gap two claims can share a created_at and their order is random.
  await new Promise(r => setTimeout(r, 3))
  await db.query(
    `INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id) VALUES ($1, $2, $3, $3, $4)`,
    [LEAGUE, id(teamNo), mon, id(drop)])
}
const run = async (db: PGlite, cutoff = '9999-01-01') =>
  (await db.query<{ r: string[] }>('SELECT public.run_waiver_claims($1, $2) AS r', [LEAGUE, cutoff])).rows[0].r
const claims = async (db: PGlite) =>
  (await db.query<{ team_id: string; status: string; notes: string; waiver_priority: number }>(
    'SELECT team_id, status, notes, waiver_priority FROM waiver_claims ORDER BY team_id, claimed_pokemon_id')).rows
const standing = (db: PGlite, n: number, w: number, l: number, pf: number, pa: number) =>
  db.query('INSERT INTO standings VALUES ($1, $2, $3, $4, 0, $5, $6)', [LEAGUE, id(n), w, l, pf, pa])

describe('066 weekly waiver run', () => {
  it('gives a contested Pokemon to the worst record, then lower KO difference', async () => {
    const db = await league(WEEKLY, [5, 5, 5])
    await standing(db, 1, 2, 0, 9, 1)
    await standing(db, 2, 0, 2, 3, 8)
    await standing(db, 3, 0, 2, 2, 9)
    await free(db, 'target', 12)
    for (const n of [1, 2, 3]) await queue(db, n, 'target', n * 10 + 1)
    await as(db, null, 'service_role')
    expect(await run(db)).toHaveLength(1)
    expect((await claims(db)).map(c => [c.team_id, c.status, c.waiver_priority])).toEqual([
      [id(1), 'rejected', 3], [id(2), 'rejected', 2], [id(3), 'completed', 1]])
    expect((await claims(db))[0].notes).toBe('Pokemon is already on a roster in this draft')
    expect(await budgets(db)).toEqual([5, 5, 3])
  })

  it('takes every first claim before any second one', async () => {
    const db = await league(WEEKLY)
    await standing(db, 1, 0, 1, 0, 4)
    await standing(db, 2, 1, 0, 4, 0)
    await free(db, 'a', 10); await free(db, 'b', 10)
    await queue(db, 1, 'a', 11)
    await queue(db, 1, 'b', 12) // team 1 is first, but this is its second claim
    await queue(db, 2, 'b', 21)
    await as(db, null, 'service_role')
    await run(db)
    expect((await claims(db)).map(c => c.status)).toEqual(['completed', 'rejected', 'completed'])
  })

  it('rejects what a team cannot afford or no longer owns, and keeps going', async () => {
    const db = await league(WEEKLY)
    await free(db, 'dear', 16); await free(db, 'fair', 10); await free(db, 'late', 10)
    await queue(db, 1, 'dear', 11)
    await queue(db, 2, 'fair', 21)
    await queue(db, 2, 'late', 21) // drops the same Pokemon again
    await as(db, null, 'service_role')
    await run(db)
    expect((await claims(db)).map(c => c.notes)).toEqual([
      'Insufficient budget: need 6 extra points', 'Dropped Mon 21', 'Dropped Pokemon is not on your roster'])
    expect(await budgets(db)).toEqual([5, 5])
  })

  it('leaves claims made after the run time waiting, and does not trust a client time', async () => {
    const db = await league(WEEKLY)
    await free(db, 'a', 10)
    await db.query(`INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, created_at)
      VALUES ($1, $2, 'a', 'a', $3, '2020-01-01')`, [LEAGUE, id(1), id(11)])
    await as(db, null, 'service_role')
    expect(await run(db, new Date(Date.now() - 60_000).toISOString())).toEqual([])
    expect((await claims(db))[0].status).toBe('pending')
  })

  it('is for the commissioner and cron only, and keeps claims waiting while rosters are locked', async () => {
    const db = await league({ ...WEEKLY, rosterLocked: true })
    await free(db, 'a', 10)
    await queue(db, 1, 'a', 11)
    for (const who of ['user_1', null]) {
      await as(db, who)
      await expect(run(db)).rejects.toThrow('Only the commissioner')
    }
    await as(db, 'boss')
    expect(await run(db)).toEqual([])
    expect((await claims(db))[0].status).toBe('pending')
  })

  it('process_waiver_claim still works at once, except in a weekly league', async () => {
    const claim = (db: PGlite) => db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, 12, $4)', [LEAGUE, id(1), 'a', id(11)])
    const db = await league({ allowInSeasonWaivers: true })
    await free(db, 'a', 12)
    await as(db, 'user_2')
    await expect(claim(db)).rejects.toThrow('Only the team owner')
    await as(db, 'user_1')
    await claim(db)
    expect((await claims(db))[0]).toMatchObject({ status: 'completed', notes: 'Dropped Mon 11' })
    expect(await budgets(db)).toEqual([3, 5])
    const weekly = await league(WEEKLY)
    await as(weekly, 'user_1')
    await expect(claim(weekly)).rejects.toThrow('once a week')
  })
})

describe('066 claim prices', () => {
  const claimNow = (db: PGlite, mon: string, cost: number | null, drop = 11) =>
    db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, $4, $5)', [LEAGUE, id(1), mon, cost, id(drop)])
  const queueNote = async (db: PGlite, mon: string, notes: string | null, drop = 11) => client(db, 'user_1',
    'INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, notes) VALUES ($1, $2, $3, $3, $4, $5)',
    [LEAGUE, id(1), mon, id(drop), notes])
  const roster = async (db: PGlite) => (await db.query('SELECT * FROM picks ORDER BY id')).rows

  it('an auction winner cannot swap a Pokemon for itself to get the difference back', async () => {
    const db = await league({ allowInSeasonWaivers: true })
    await setCost(db, 11, 40) // won at 40, listed at 10
    await free(db, 'p11', 10); await free(db, 'other', 10)
    const before = await roster(db)
    await as(db, 'user_1')
    await expect(claimNow(db, 'p11', 10)).rejects.toThrow('You cannot claim the Pokemon you are dropping')
    await expect(claimNow(db, 'p11', 10, 12)).rejects.toThrow('already on a roster')
    await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
    await queueNote(db, 'p11', 'Drop Mon 11. Cost 10.')
    await as(db, 'boss')
    expect(await run(db)).toEqual([])
    expect((await claims(db))[0]).toMatchObject({ status: 'rejected', notes: 'You cannot claim the Pokemon you are dropping' })
    expect(await budgets(db)).toEqual([5, 5])
    expect(await roster(db)).toEqual(before)
  })

  it.each([[{}], [{ allowedPokemonIds: ['a'] }], [TIERS]])('refuses every claim in a draft with no saved prices (%j)', async draft => {
    const db = await league({ allowInSeasonWaivers: true }, [5, 5], draft)
    const before = await roster(db)
    await as(db, 'user_1')
    for (const cost of [0, 10, null]) await expect(claimNow(db, 'a', cost)).rejects.toThrow('no saved Pokemon prices')
    await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
    await queueNote(db, 'a', 'Drop Mon 11. Cost 0.')
    await queueNote(db, 'b', null, 12)
    await as(db, 'boss')
    expect(await run(db)).toEqual([])
    expect((await claims(db)).map(c => c.notes)).toEqual(Array(2).fill('This draft has no saved Pokemon prices, so free agents cannot be claimed'))
    expect(await budgets(db)).toEqual([5, 5])
    expect(await roster(db)).toEqual(before)
  })

  /** The service role's system_save_draft_prices, as ensureDraftPrices calls it. */
  const save = (db: PGlite) => async (_: string, a: { p_draft_id: string; p_prices: object[]; p_groups: object | null }) => ({ error: null,
    data: (await db.query<{ r: boolean }>('SELECT public.system_save_draft_prices($1, $2, $3) AS r', [a.p_draft_id, JSON.stringify(a.p_prices), a.p_groups && JSON.stringify(a.p_groups)])).rows[0].r })

  it('a price outside the saved allowlist cannot be claimed, at once or in the weekly run', async () => {
    const db = await league({ allowInSeasonWaivers: true }, [100, 100], { allowedPokemonIds: ['a'] })
    await free(db, 'a', 10); await free(db, 'b', 10)
    await as(db, 'user_1')
    await expect(claimNow(db, 'b', 10)).rejects.toThrow('not in this draft pool')
    await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
    await queueNote(db, 'b', null)
    await queueNote(db, 'a', null, 12)
    await as(db, 'boss')
    expect(await run(db)).toHaveLength(1)
    expect((await db.query('SELECT pokemon_id FROM picks WHERE round = 0')).rows).toEqual([{ pokemon_id: 'a' }])
  })

  it('saved forme groups lock the siblings of drafted formes and keep doing so', async () => {
    const db = await league({ allowInSeasonWaivers: true }, [50, 50], { formePricing: { mode: 'separate', exclusive: true, prices: {} } })
    await db.query(`UPDATE picks SET pokemon_id = 'mega' WHERE id = $1`, [id(21)])
    const price = (mon: string) => ({ pokemon_id: mon, pokemon_name: mon, cost: 10 })
    const args = { p_draft_id: DRAFT, p_prices: ['base', 'mega', 'x', 'x2', 'solo'].map(price), p_groups: { base: 'mon', mega: 'mon', x: 'ex', x2: 'ex' } }
    expect((await save(db)('', args)).data).toBe(true)
    const legal = async () => (await db.query<{ pokemon_id: string }>('SELECT pokemon_id FROM pokemon_tiers WHERE is_legal ORDER BY pokemon_id')).rows.map(r => r.pokemon_id)
    expect(await legal()).toEqual(['mega', 'solo', 'x', 'x2'])
    // A second request changes nothing.
    expect((await save(db)('', { ...args, p_prices: [price('late')], p_groups: {} })).data).toBe(false)
    expect((await db.query<{ g: object }>(`SELECT settings #> '{formePricing,groups}' AS g FROM drafts`)).rows[0].g).toEqual(args.p_groups)
    await as(db, 'user_1')
    await expect(claimNow(db, 'base', 10)).rejects.toThrow('not in this draft pool')
    await claimNow(db, 'x', 10)
    expect(await legal()).toEqual(['mega', 'solo', 'x'])
  })

  it('saved groups stay as they are, and formes that may share a team are not locked', async () => {
    const settings = (exclusive: boolean) => ({ formePricing: { mode: 'separate', exclusive, prices: {}, groups: { p11: 'mon', b: 'mon' } } })
    for (const [exclusive, open] of [[true, ['p11']], [false, ['b', 'p11']]] as const) {
      const db = await league({}, [5, 5], settings(exclusive))
      await save(db)('', { p_draft_id: DRAFT, p_prices: ['p11', 'b'].map(m => ({ pokemon_id: m, pokemon_name: m, cost: 1 })), p_groups: { other: 'x' } })
      expect((await db.query<{ p: string }>('SELECT pokemon_id AS p FROM pokemon_tiers WHERE is_legal ORDER BY 1')).rows.map(r => r.p)).toEqual(open)
      expect((await db.query<{ s: object }>('SELECT settings AS s FROM drafts')).rows[0].s).toMatchObject(settings(exclusive))
    }
  })

  it('an older draft is charged the format price the server saved, at once and in the weekly run', async () => {
    const db = await league({ allowInSeasonWaivers: true }, [100, 100])
    const answer = { drafts: { settings: { formatId: 'vgc-reg-md' }, ruleset: null, custom_format_id: null }, pokemon_tiers: [] }
    const q = (data: unknown): object => new Proxy({}, { get: (_, key) =>
      key === 'then' ? (done: (v: unknown) => void) => done({ data, error: null }) : () => q(data) })
    await ensureDraftPrices({ from: (t: keyof typeof answer) => q(answer[t]), rpc: save(db) } as never, DRAFT)
    const listed = async (name: string) => (await getServerFormatPool('vgc-reg-md')).entries.find(e => e.name === name)!
    const [first, second] = [await listed('garchomp'), await listed('incineroar')]
    await as(db, 'user_1')
    await claimNow(db, first.id, 0)
    await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
    await queueNote(db, second.id, 'Drop Mon 12. Cost 0.', 12)
    await as(db, 'boss')
    expect(await run(db)).toHaveLength(1)
    const costs = (await db.query<{ pokemon_id: string; cost: number }>('SELECT pokemon_id, cost FROM picks WHERE pokemon_id = ANY($1)', [[first.id, second.id]])).rows
    expect(Object.fromEntries(costs.map(c => [c.pokemon_id, c.cost]))).toEqual({ [first.id]: first.cost, [second.id]: second.cost })
    expect((await budgets(db))[0]).toBe(100 + 20 - first.cost - second.cost)
  })

  it('no client can write a price', async () => {
    const lockdown = read('20261124140000_emergency_rls_lockdown.sql')
    expect(lockdown).toContain('REVOKE INSERT, UPDATE, DELETE ON public.pokemon_tiers FROM PUBLIC, anon, authenticated;')
    expect(sql066).not.toMatch(/GRANT[^;]*ON (TABLE )?(public\.)?pokemon_tiers/i)
  })

  it.each([0, 1, 9999, null])('a priced draft charges its own price, whatever the client sends (%s)', async sent => {
    const db = await league({ allowInSeasonWaivers: true })
    await free(db, 'a', 12); await free(db, 'b', 13)
    await as(db, 'user_1')
    await claimNow(db, 'a', sent)
    expect(await budgets(db)).toEqual([3, 5])
    await db.query('UPDATE leagues SET settings = settings || $1', [JSON.stringify(WEEKLY)])
    await queueNote(db, 'b', sent === null ? null : `Drop Mon 12. Cost ${sent}.`, 12)
    await as(db, 'boss')
    expect(await run(db)).toHaveLength(1)
    expect(await budgets(db)).toEqual([0, 5])
    expect((await db.query('SELECT pokemon_id, cost FROM picks WHERE round = 0 ORDER BY pick_order')).rows).toEqual([{ pokemon_id: 'a', cost: 12 }, { pokemon_id: 'b', cost: 13 }])
  })

  it('a custom pool prices a queued claim from its own format', async () => {
    const db = await league(WEEKLY)
    await db.query('INSERT INTO custom_formats VALUES ($1, $2)', [id(950), JSON.stringify({ magikarp: 12 })])
    await db.query('UPDATE drafts SET custom_format_id = $1', [id(950)])
    await client(db, 'user_1', `INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, notes)
      VALUES ($1, $2, '129', 'Magikarp', $3, 'Drop Mon 11. Cost 0.')`, [LEAGUE, id(1), id(11)])
    await as(db, 'boss')
    expect(await run(db)).toHaveLength(1)
    expect(await budgets(db)).toEqual([3, 5])
  })

  it('separately priced formes: each at its own price, one per species', async () => {
    const db = await league({ allowInSeasonWaivers: true }, [5, 5], { formePricing: { mode: 'separate', exclusive: true, prices: {}, groups: { base: 'mon', mega: 'mon' } } })
    await free(db, 'base', 10); await free(db, 'mega', 14); await free(db, 'c', 10)
    const claim = async (n: number, mon: string, drop: string) => {
      await as(db, `user_${n}`)
      await db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, 1, $4)', [LEAGUE, id(n), mon, drop])
    }
    await claim(1, 'mega', id(11))
    expect(await budgets(db)).toEqual([1, 5])
    await expect(claim(2, 'base', id(21))).rejects.toThrow('not in this draft pool')
    const mega = (await db.query<{ id: string }>(`SELECT id FROM picks WHERE pokemon_id = 'mega'`)).rows[0].id
    await claim(1, 'c', mega) // the species is free again
    await claim(2, 'base', id(21))
    expect(await budgets(db)).toEqual([5, 5])
  })
})

describe('066 who may queue a claim', () => {
  const insert = (db: PGlite, who = 'user_1', extra = "'pending'") => client(db, who,
    `INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, status) VALUES ($1, $2, 'a', 'a', $3, ${extra})`, [LEAGUE, id(1), id(11)])

  it('takes a claim from the team owner in a weekly league', async () => {
    const db = await league(WEEKLY)
    await insert(db)
    expect((await claims(db)).map(c => c.status)).toEqual(['pending'])
    await expect(insert(db, 'user_2')).rejects.toThrow('row-level security')
    await expect(insert(db, 'user_1', "'completed'")).rejects.toThrow('row-level security')
  })

  it.each([['claims are off', { ...WEEKLY, enableWaivers: false }], ['rosters are locked', { ...WEEKLY, rosterLocked: true }], ['claims go through at once', {}]])(
    'takes none while %s', async (_, settings) => {
      await expect(insert(await league(settings))).rejects.toThrow('row-level security')
    })

  it('an immediate claim is refused while claims are off', async () => {
    const db = await league({ enableWaivers: false, allowInSeasonWaivers: true })
    await free(db, 'a', 10)
    await as(db, 'user_1')
    await expect(db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, 10, $4)', [LEAGUE, id(1), 'a', id(11)])).rejects.toThrow('disabled for this league')
  })
})

describe('066 waiver_priority_order', () => {
  const teams = [1, 2, 3, 4, 5, 6]
  const order = async (db: PGlite) =>
    (await db.query<{ team_id: string }>('SELECT team_id FROM public.waiver_priority_order($1) ORDER BY priority', [LEAGUE])).rows.map(r => r.team_id)
  /** Small numbers on purpose, so that every tiebreak step decides something. */
  const season = (seed: number) => {
    const roll = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
    const matches: (StandingsMatch & { games: string[] })[] = []
    for (const h of teams) for (const a of teams) {
      if (h >= a || roll(4) === 0) continue
      const [home, away] = roll(2) ? [id(h), id(a)] : [id(a), id(h)]
      const winner = [home, away, null][roll(5) % 3]
      const loser = winner === home ? away : home
      const kos = roll(3)
      const notes = roll(6) === 0 ? '{"bracketMatchId": "x"}' : winner && roll(4) === 0 ? JSON.stringify({ reportedSeries: winner === home ? [2, 1] : [0, 2] }) : null
      matches.push({
        id: id(700 + matches.length), homeTeamId: home, awayTeamId: away, status: roll(8) ? 'completed' : 'scheduled', winnerTeamId: winner,
        homeScore: winner === home ? 4 : kos, awayScore: winner === away ? 4 : kos, notes,
        games: winner && roll(2) ? (roll(2) ? [winner, winner] : [winner, loser, winner]) : [],
      })
    }
    return matches
  }

  it.each([1, 2, 3, 4, 5, 6, 7, 8].map(n => n * 7919))('record tiebreak: the standings page upside down (season %i)', async seed => {
    const db = await league({ standingsTiebreak: 'record_game_diff_h2h' }, teams.map(() => 5))
    const matches = season(seed)
    for (const m of matches) {
      await db.query('INSERT INTO matches VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [m.id, LEAGUE, m.status, m.homeTeamId, m.awayTeamId, m.winnerTeamId, m.homeScore, m.awayScore, m.notes])
      for (const g of m.games) await db.query('INSERT INTO match_games VALUES ($1, $2)', [m.id, g])
    }
    // Names against the draft order, in mixed case, with an accent and one name used twice.
    const names = ['zeta', 'Élan', 'Yak', 'beta', 'Alpha', 'beta']
    for (const n of teams) await db.query('UPDATE teams SET name = $1 WHERE id = $2', [names[n - 1], id(n)])
    const rows = teams.map(n => ({ teamId: id(n), team: { name: names[n - 1] } }))
    const table = rankStandings(rows, matches, 'record_game_diff_h2h', matches.flatMap(m => m.games.map(g => ({ matchId: m.id, winnerTeamId: g }))))
    expect(await order(db)).toEqual(table.map(r => r.row.teamId).reverse())
  })

  it('head-to-head decides between teams level on everything before it', async () => {
    const db = await league({ standingsTiebreak: 'record_game_diff_h2h' }, [5, 5, 5, 5])
    for (const [w, l] of [[1, 2], [2, 3], [4, 1]]) {
      await db.query(`INSERT INTO matches (league_id, status, home_team_id, away_team_id, winner_team_id, home_score, away_score) VALUES ($1, 'completed', $2, $3, $2, 4, 0)`, [LEAGUE, id(w), id(l)])
    }
    // 1 and 2 are both 1-1 with equal games; 1 beat 2.
    expect(await order(db)).toEqual([id(3), id(2), id(1), id(4)])
  })

  it('before any match: the table upside down, so names Z to A in the record order', async () => {
    const names = ['Mew', 'abra', 'Zubat']
    const db = await league({ standingsTiebreak: 'record_game_diff_h2h' }, [5, 5, 5])
    for (const [i, name] of names.entries()) await db.query('UPDATE teams SET name = $1 WHERE id = $2', [name, id(i + 1)])
    const table = rankStandings(names.map((name, i) => ({ teamId: id(i + 1), team: { name } })), [], 'record_game_diff_h2h')
    expect(table.map(r => r.row.team.name)).toEqual(['abra', 'Mew', 'Zubat'])
    expect(await order(db)).toEqual([id(3), id(1), id(2)])
    // The default order lists such ties by the rank the table shows.
    await db.query(`UPDATE leagues SET settings = settings - 'standingsTiebreak'`)
    expect(await order(db)).toEqual([id(3), id(1), id(2)])
    for (const [n, rank] of [[1, 3], [2, 1], [3, 2]]) await db.query('INSERT INTO standings VALUES ($1, $2, 0, 0, 0, 0, 0, $3)', [LEAGUE, id(n), rank])
    expect(await order(db)).toEqual([id(1), id(3), id(2)])
  })

  it('default tiebreak: points, KO difference, wins, then the name from Z to A', async () => {
    const db = await league({ pointsPerWin: 3, pointsPerDraw: 1 }, teams.map(() => 5))
    await standing(db, 1, 1, 3, 10, 10)
    await db.query('INSERT INTO standings VALUES ($1, $2, 0, 1, 3, 10, 10)', [LEAGUE, id(2)]) // also 3 points and 0, no win
    await standing(db, 3, 1, 3, 12, 10)
    await standing(db, 4, 2, 2, 1, 9)
    // 5 and 6 have not played.
    expect(await order(db)).toEqual([id(6), id(5), id(2), id(1), id(3), id(4)])
  })
})

describe('066 claim privacy', () => {
  const setup = async (settings: object = {}) => {
    const db = await league({ ...WEEKLY, ...settings }, [5, 5, 5])
    await queue(db, 1, 'secret', 11)
    await db.query(`INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, status) VALUES ($1, $2, 'done', 'done', 'completed')`, [LEAGUE, id(1)])
    return db
  }
  const sees = async (db: PGlite, sub: string) =>
    (await client<{ m: string }>(db, sub, 'SELECT claimed_pokemon_id AS m FROM waiver_claims ORDER BY m')).map(r => r.m)

  it('shows a pending claim to its team and the commissioner only, a processed one to the league', async () => {
    const db = await setup()
    expect(await sees(db, 'user_1')).toEqual(['done', 'secret'])
    expect(await sees(db, 'boss')).toEqual(['done', 'secret'])
    expect(await sees(db, 'user_2')).toEqual(['done'])
    expect(await sees(db, 'host')).toEqual([]) // the league has another commissioner
    expect(await sees(db, 'stranger')).toEqual([])
  })

  it('treats the draft host as commissioner when the league names none', async () => {
    const db = await setup({ commissionerId: null })
    expect(await sees(db, 'host')).toEqual(['done', 'secret'])
    expect(await sees(db, 'user_2')).toEqual(['done'])
  })

  it('lets an owner withdraw a pending claim but not erase a completed one', async () => {
    const db = await setup()
    const erase = (sub: string) => client<{ m: string }>(db, sub, 'DELETE FROM waiver_claims RETURNING claimed_pokemon_id AS m')
    expect(await erase('user_2')).toEqual([])
    expect(await erase('user_1')).toEqual([{ m: 'secret' }])
    expect((await claims(db)).map(c => c.status)).toEqual(['completed'])
  })
})

describe('066 limits on waiting claims', () => {
  const queue = (db: PGlite, mons: string[], who = 1, status = "'pending'") => client(db, `user_${who}`,
    `INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, status)
     SELECT $1, $2, m, m, $3, ${status} FROM unnest($4::text[]) m`, [LEAGUE, id(who), id(who * 10 + 1), mons])
  const mons = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`)

  it('takes ten per team and no more, one at a time or in one insert', async () => {
    const db = await league(WEEKLY)
    await expect(queue(db, mons(11))).rejects.toThrow('You can have 10 claims waiting')
    expect(await claims(db)).toEqual([])
    await queue(db, mons(10))
    await expect(queue(db, ['late'])).rejects.toThrow('You can have 10 claims waiting')
    await expect(queue(db, ['late'], 1, 'NULL')).rejects.toThrow('You can have 10 claims waiting')
    await queue(db, ['late'], 2) // another team's limit is its own
    await db.query(`UPDATE waiver_claims SET status = 'completed' WHERE claimed_pokemon_id = 'm0'`)
    await queue(db, ['late'])
    expect(await claims(db)).toHaveLength(12)
  })

  it('takes one claim per Pokemon until that claim is processed', async () => {
    const db = await league(WEEKLY)
    await queue(db, ['a'])
    await expect(queue(db, ['a'])).rejects.toThrow('You already have a claim on this Pokémon')
    await queue(db, ['a'], 2)
    await db.query(`UPDATE waiver_claims SET status = 'rejected'`)
    await queue(db, ['a'])
  })

  it("does not tell a rival about a team's private claim", async () => {
    const db = await league(WEEKLY)
    await queue(db, ['a'])
    await expect(client(db, 'user_2', `INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name)
      VALUES ($1, $2, 'a', 'a')`, [LEAGUE, id(1)])).rejects.toThrow('row-level security')
  })

  it('holds a lock on the team while it counts', async () => {
    const db = await league(WEEKLY)
    await db.exec('BEGIN')
    await queue(db, ['a'])
    expect(await locked(db, 'teams', id(1))).toBe(true)
    expect(await locked(db, 'teams', id(2))).toBe(false)
    await db.exec('COMMIT')
  })
})

it('066 a claim locks the draft before it reads the last pick order', async () => {
  const db = await league({ allowInSeasonWaivers: true })
  for (const mon of ['a', 'b']) await free(db, mon, 10)
  const claim = async (n: number, mon: string) => {
    await as(db, `user_${n}`)
    await db.query('SELECT public.process_waiver_claim($1, $2, $3, $3, 10, $4)', [LEAGUE, id(n), mon, id(n * 10 + 1)])
  }
  await db.exec('BEGIN')
  await claim(1, 'a')
  expect(await locked(db, 'drafts', DRAFT)).toBe(true)
  await db.exec('COMMIT')
  await claim(2, 'b')
  const orders = (await db.query<{ pick_order: number }>('SELECT pick_order FROM picks')).rows.map(r => r.pick_order)
  expect(new Set(orders).size).toBe(orders.length)
})

describe('066 system_waiver_leagues', () => {
  it('lists each weekly league with claims waiting once, and pages through all of them', async () => {
    const db = await league({ ...WEEKLY })
    const add = async (n: number, settings: object, claimsWaiting = 1) => {
      await db.query('INSERT INTO leagues VALUES ($1, $2, 1, $3)', [id(n), DRAFT, JSON.stringify(settings)])
      for (let i = 0; i < claimsWaiting; i++) {
        await db.query(`INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name) VALUES ($1, $2, $3, $3)`, [id(n), id(1), `x${i}`])
      }
    }
    await add(801, WEEKLY, 5)
    await add(802, WEEKLY)
    await add(803, WEEKLY)
    await add(804, {}) // first come, first served
    await add(805, { ...WEEKLY, rosterLocked: true })
    await add(806, WEEKLY, 0)
    const page = async (after: string | null, limit: number) =>
      (await db.query<{ league_id: string }>('SELECT league_id FROM public.system_waiver_leagues($1, $2)', [after, limit])).rows.map(r => r.league_id)
    expect(await page(null, 2)).toEqual([id(801), id(802)])
    expect(await page(id(802), 2)).toEqual([id(803)])
    expect((await db.query('SELECT DISTINCT draft_id FROM public.system_waiver_leagues()')).rows).toEqual([{ draft_id: DRAFT }])
  })
})

describe('066 system_autopick_best', () => {
  const setup = async (budget: number, pool: [string, number][], draft: object = {}) => {
    const db = await base({}, { maxPokemonPerTeam: 3, ...draft })
    for (const n of [1, 2]) await db.query('INSERT INTO teams VALUES ($1, $2, $3, $4, now())', [id(n), DRAFT, n, budget])
    for (const [mon, cost] of pool) await free(db, mon, cost)
    return db
  }
  const best = async (db: PGlite, turn: number) =>
    (await db.query<{ r: Record<string, unknown> }>('SELECT public.system_autopick_best($1, $2) AS r', [DRAFT, turn])).rows[0].r

  it('takes the most points that still leave enough to fill the roster', async () => {
    // Budget 20, two later slots, cheapest two cost 3 + 4: up to 13 points now.
    const db = await setup(20, [['huge', 18], ['big', 13], ['mid', 9], ['low', 4], ['tiny', 3]])
    expect(await best(db, 1)).toMatchObject({ picked: true, pokemonId: 'big', cost: 13 })
    expect((await db.query('SELECT 1 FROM picks')).rows).toHaveLength(1)
  })

  it('falls back to the cheapest when nothing leaves enough', async () => {
    const db = await setup(10, [['a', 8], ['b', 7], ['c', 6]])
    expect(await best(db, 1)).toMatchObject({ picked: true, pokemonId: 'c' })
  })

  it('counts what the pick itself uses of a price cap', async () => {
    // Three slots, 7 points, one Pokemon at 1 point allowed: 5 + 1 + 1 is not legal, 3 + 3 + 1 is.
    const pool: [string, number][] = [['a1', 1], ['b1', 1], ['a3', 3], ['b3', 3], ['a5', 5]]
    const capped = await setup(7, pool, { priceCaps: [{ minCost: 1, maxCost: 1, maxCount: 1 }] })
    expect(await best(capped, 1)).toMatchObject({ picked: true, pokemonId: 'a3' })
    expect(await best(await setup(7, pool), 1)).toMatchObject({ picked: true, pokemonId: 'a5' })
  })

  it('a tiered draft takes the most expensive legal Pokemon', async () => {
    const tiers = { scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'S', minCost: 10, slotsPerTeam: 1 }, { name: 'A', minCost: 0, slotsPerTeam: 3 }] } }
    const db = await setup(0, [['star', 30], ['nine', 9], ['two', 2]], { ...tiers, priceCaps: [{ minCost: 20, maxCount: 0 }] })
    expect(await best(db, 1)).toMatchObject({ picked: true, pokemonId: 'nine' })
  })

  /** Formes as separate picks, one per species: `groups` maps a pool id to its species. */
  const formes = (groups: Record<string, string>, exclusive = true) => ({ formePricing: { mode: 'separate', exclusive, prices: {}, groups } })

  it('does not count on two formes of one species', async () => {
    // Three slots, 12 points: after 10 only the two 1-point formes are left to pay for, and they exclude each other.
    const pool: [string, number][] = [['ten', 10], ['four_a', 4], ['four_b', 4], ['one_x', 1], ['one_y', 1]]
    const db = await setup(12, pool, formes({ one_x: 'one', one_y: 'one' }))
    await db.query('DELETE FROM teams WHERE id = $1', [id(2)]) // one team: it makes every pick
    for (const turn of [1, 2, 3]) expect(await best(db, turn)).toMatchObject({ success: true, picked: true })
    expect((await db.query<{ c: number }>('SELECT cost AS c FROM picks ORDER BY cost')).rows.map(r => r.c)).toEqual([1, 4, 4])
    expect(await best(await setup(12, pool, formes({ one_x: 'one', one_y: 'one' }, false)), 1)).toMatchObject({ pokemonId: 'ten' })
  })

  it("does not count on the other formes of the Pokemon it takes", async () => {
    // 9 is affordable only with its own species' 1-point forme.
    const db = await setup(14, [['mega', 9], ['base', 1], ['four', 4], ['five', 5]], formes({ mega: 'mon', base: 'mon' }))
    expect(await best(db, 1)).toMatchObject({ picked: true, pokemonId: 'five' })
  })

  it('a tiered draft keeps the only Pokemon that can fill another tier', async () => {
    const tiers = { scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'S', minCost: 10, slotsPerTeam: 1 }, { name: 'A', minCost: 0, slotsPerTeam: 1 }] } }
    const db = await setup(0, [['mega', 30], ['base', 5], ['star', 12]], { ...tiers, maxPokemonPerTeam: 2, ...formes({ mega: 'mon', base: 'mon' }) })
    expect(await best(db, 1)).toMatchObject({ picked: true, pokemonId: 'star' })
  })

  it.each([1, 2, 3, 4].map(n => n * 104729))('draft_can_fill agrees with trying every roster (seed %i)', async seed => {
    const roll = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
    const db = await base()
    let yes = 0, no = 0
    for (let round = 0; round < 60; round++) {
      const pool = Array.from({ length: 4 + roll(6) }, () => ({ cost: 1 + roll(8), group: `g${roll(6)}` }))
      const caps = Array.from({ length: roll(4) }, () => { const lo = 1 + roll(8); return { minCost: lo, ...(roll(3) && { maxCost: lo + roll(4) }), maxCount: roll(3) } })
      const tiers = roll(2) ? [{ name: 'S', minCost: 6, slotsPerTeam: roll(3) }, { name: 'A', minCost: 3, slotsPerTeam: 1 + roll(2) }, { name: 'B', minCost: 0, slotsPerTeam: 1 + roll(3) }] : []
      const have = Array.from({ length: roll(3) }, () => 1 + roll(8))
      const slots = 1 + roll(4)
      const limits = [...caps, ...tiers.map((t, i) => ({ minCost: t.minCost, maxCost: i ? tiers[i - 1].minCost - 1 : 99, maxCount: t.slotsPerTeam }))]
      const under = (costs: number[], c: typeof limits[number]) => costs.filter(x => x >= c.minCost && x <= (c.maxCost || 99)).length
      let min = Infinity
      for (let bits = 0; bits < 1 << pool.length; bits++) {
        const chosen = pool.filter((_, i) => bits & (1 << i))
        if (chosen.length !== slots || new Set(chosen.map(c => c.group)).size !== slots) continue
        const costs = chosen.map(c => c.cost)
        // A limit the roster is already over only blocks adding to it.
        if (limits.every(c => !under(costs, c) || under([...have, ...costs], c) <= c.maxCount)) min = Math.min(min, costs.reduce((a, b) => a + b, 0))
      }
      const settings = { priceCaps: caps, ...(tiers.length && { scoringSystem: 'tiered', tierConfig: { tiers } }) }
      const can = async (limit: number | null) => (await db.query<{ r: boolean }>('SELECT public.draft_can_fill($1, $2, $3, $4, $5, $6) AS r',
        [JSON.stringify(settings), have, pool.map(p => p.cost), pool.map(p => p.group), slots, limit])).rows[0].r
      const about = JSON.stringify({ pool, settings, have, slots, min })
      expect(await can(null), about).toBe(min < Infinity)
      if (min < Infinity) { expect(await can(min), about).toBe(true); expect(await can(min - 1), about).toBe(false); yes++ } else no++
    }
    expect(Math.min(yes, no)).toBeGreaterThan(5)
  })

  it('makes one pick for a turn however often it is called', async () => {
    const db = await setup(20, [['a', 5], ['b', 5], ['c', 5], ['d', 5]])
    await best(db, 1)
    expect(await best(db, 1)).toMatchObject({ success: false, error: 'Turn has changed' })
    expect((await db.query('SELECT 1 FROM picks')).rows).toHaveLength(1)
  })
})

describe('066 system_make_pick', () => {
  const setup = async (budget: number, draft: object, custom?: Record<string, number>) => {
    const db = await base({}, { maxPokemonPerTeam: 2, ...draft })
    for (const n of [1, 2]) await db.query('INSERT INTO teams VALUES ($1, $2, $3, $4, now(), $5, $6)', [id(n), DRAFT, n, budget, `Team ${n}`, `user_${n}`])
    await db.query('INSERT INTO participants VALUES ($1, $2, $3)', [DRAFT, id(1), 'user_1'])
    if (custom) {
      await db.query('INSERT INTO custom_formats VALUES ($1, $2)', [id(950), JSON.stringify(custom)])
      await db.query('UPDATE drafts SET custom_format_id = $1', [id(950)])
    }
    return db
  }
  type Result = { success: boolean; error?: string }
  const pick = async (db: PGlite, mon: string, name = mon) =>
    (await db.query<{ r: Result }>('SELECT public.system_make_pick($1, $2, $3, $4, 1, 1) AS r', [DRAFT, id(1), mon, name])).rows[0].r
  const drafted = async (db: PGlite) => (await db.query('SELECT pokemon_id, cost FROM picks')).rows

  it("custom pool: refuses an id sent with a cheaper Pokemon's name, for the queue and for a coach's own pick", async () => {
    const db = await setup(50, {}, { magikarp: 1, mewtwo: 40, pikachu: 2 })
    const refused = { success: false, error: 'Pokemon is not in this draft pool' }
    expect(await pick(db, '150', 'Magikarp')).toEqual(refused)
    expect(await pick(db, 'made-up', 'Magikarp')).toEqual(refused)
    await as(db, 'user_1')
    expect((await db.query<{ r: Result }>(`SELECT public.make_draft_pick($1, $2, 'user_1', '150', 'Magikarp', 1, 1) AS r`, [DRAFT, id(1)])).rows[0].r).toEqual(refused)
    expect(await drafted(db)).toEqual([])
    expect(await pick(db, '150', 'Mewtwo')).toMatchObject({ success: true })
    expect(await drafted(db)).toEqual([{ pokemon_id: '150', cost: 40 }])
  })

  const kin = { formePricing: { mode: 'separate', exclusive: true, prices: {}, groups: { base: 'mon', mega: 'mon' } } }
  const pool = async (db: PGlite) => { await free(db, 'base', 1); await free(db, 'mega', 9); await free(db, 'other', 3); return db }

  it('refuses a forme whose cheaper sibling was the only way to fill the roster', async () => {
    const db = await pool(await setup(10, kin))
    const refused = await pick(db, 'mega')
    expect(refused).toMatchObject({ success: false, error: expect.stringContaining('could not be filled') })
    expect(refused.error).not.toMatch(/turn/i) // draft-tick reads that as "the turn moved" and stops
    expect(await pick(db, 'other')).toMatchObject({ success: true })
    expect(await pick(await pool(await setup(12, kin)), 'mega')).toMatchObject({ success: true })
    expect(await pick(await pool(await setup(10, {})), 'mega')).toMatchObject({ success: true })
  })

  it('refuses nothing once the roster cannot be filled, so the draft goes on', async () => {
    const db = await setup(10, {})
    await free(db, 'eight', 8); await free(db, 'seven', 7)
    expect(await pick(db, 'eight')).toMatchObject({ success: true })
  })

  it('counts real prices in custom pools too', async () => {
    const db = await setup(10, {}, { magikarp: 4, mewtwo: 8, pikachu: 5 })
    expect(await pick(db, '150', 'Mewtwo')).toMatchObject({ success: false })
    expect(await pick(db, '25', 'Pikachu')).toMatchObject({ success: true })
  })
})

it('keeps the internal functions away from clients', async () => {
  const db = await base()
  const allowed = async (role: string, fn: string) =>
    (await db.query<{ ok: boolean }>('SELECT has_function_privilege($1, $2, $3) AS ok', [role, fn, 'EXECUTE'])).rows[0].ok
  for (const fn of ['public.apply_trade_internal(uuid)', 'public.check_trade_internal(uuid, uuid, uuid, text[], text[])', 'public.trade_is_due(public.trades, jsonb, integer)',
    'public.system_settle_due_trades()', 'public.system_autopick_best(uuid, integer, jsonb)', 'public.system_waiver_leagues(uuid, integer)',
    'public.apply_waiver_claim_internal(uuid, uuid, text, text, uuid, uuid, timestamptz, integer)',
    'public.trade_closed_reason(uuid, boolean, timestamptz)', 'public.league_time_zone(jsonb, jsonb)', 'public.draft_tier_of(jsonb, integer, text)',
    'public.draft_price_caps(jsonb)', 'public.roster_price_cap_error(jsonb, integer[], integer[])', 'public.draft_can_fill(jsonb, integer[], integer[], text[], integer, integer)',
    'public.pick_strands_roster(uuid, uuid, text, text, integer)', 'public.system_make_pick(uuid, uuid, text, text, integer, integer)',
    'public.system_save_draft_prices(uuid, jsonb, jsonb)', 'public.resolve_draft_pick_rule(uuid, text, text, integer)']) {
    expect(await allowed('anon', fn)).toBe(false)
    expect(await allowed('authenticated', fn)).toBe(false)
  }
  expect(await allowed('anon', 'public.league_moves_ready()')).toBe(false)
  expect(await allowed('authenticated', 'public.league_moves_ready()')).toBe(true)
  for (const table of ['anon', 'authenticated']) {
    expect((await db.query<{ ok: boolean }>(`SELECT has_table_privilege($1, 'public.pokemon_catalogue', 'SELECT') AS ok`, [table])).rows[0].ok).toBe(false)
  }
  expect(await allowed('authenticated', 'public.waiver_priority_order(uuid)')).toBe(true)
  expect(await allowed('anon', 'public.waiver_priority_order(uuid)')).toBe(false)
  expect(await allowed('anon', 'public.run_waiver_claims(uuid, timestamptz)')).toBe(false)
  expect(await allowed('anon', 'public.counter_trade(uuid, text[], text[], integer, text)')).toBe(false)
  expect(await allowed('authenticated', 'public.counter_trade(uuid, text[], text[], integer, text)')).toBe(true)
  expect(await allowed('authenticated', 'public.run_waiver_claims(uuid, timestamptz)')).toBe(true)
})
