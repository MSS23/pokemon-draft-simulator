import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlPickKey, canonicalCustomPool } from '@/lib/custom-pool-keys'
import { getServerSpeciesResolver } from '@/lib/server-format-pool'

/**
 * Runs 055_timeout_autopick_and_roster_completion in an in-memory Postgres
 * (PGlite, nothing persisted) on top of the live resolve_draft_pick_rule and
 * get_current_team_id, then plays snake drafts through the new RPCs.
 */
const migrations = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (f: string) => readFileSync(path.join(migrations, f), 'utf8')
const sql055 = read('20261130220000_timeout_autopick_and_roster_completion.sql')
// Only resolve_draft_pick_rule from 20261029120000 (the rest needs auction tables).
const resolveRule = (() => {
  const src = read('20261029120000_server_costs_untiered_picks_and_auction_floor.sql')
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.resolve_draft_pick_rule')
  return src.slice(start, src.indexOf('$$;', start) + 3)
})()

const DRAFT = '00000000-0000-0000-0000-0000000000d1'
const CF = '00000000-0000-0000-0000-0000000000cf'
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
  RETURNS uuid LANGUAGE plpgsql STABLE AS $$
  DECLARE v_round int := (p_turn - 1) / p_total_teams; v_pos int := (p_turn - 1) % p_total_teams; v_order int; v_id uuid;
  BEGIN
    v_order := CASE WHEN v_round % 2 = 1 THEN p_total_teams - v_pos ELSE v_pos + 1 END;
    SELECT id INTO v_id FROM teams WHERE draft_id = p_draft_id AND draft_order = v_order;
    RETURN v_id;
  END; $$;
`

interface Opts { teams?: number; maxPicks?: number; budget?: number; settings?: Record<string, unknown>; custom?: Record<string, number> }

async function setup(o: Opts = {}) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(resolveRule)
  await db.exec(sql055)
  const settings = { maxPokemonPerTeam: o.maxPicks ?? 2, timeLimit: 60, ...o.settings }
  if (o.custom) await db.query('INSERT INTO custom_formats VALUES ($1, $2)', [CF, JSON.stringify(o.custom)])
  await db.query(
    `INSERT INTO drafts VALUES ($1, 'active', 1, 1, now(), $2, $3, now())`,
    [DRAFT, JSON.stringify(settings), o.custom ? CF : null]
  )
  for (let i = 1; i <= (o.teams ?? 2); i++) {
    await db.query('INSERT INTO teams VALUES ($1, $2, $3, $4, now())', [team(i), DRAFT, i, o.budget ?? 10])
    await db.query('INSERT INTO participants VALUES ($1, $2, $3)', [DRAFT, team(i), `user_${i}`])
  }
  return db
}

const pool = (db: PGlite, rows: Array<[string, string, number]>) =>
  Promise.all(rows.map(([id, name, cost]) =>
    db.query('INSERT INTO pokemon_tiers VALUES ($1, $2, $3, $4, true)', [DRAFT, id, name, cost])))

type Json = Record<string, unknown>
const rpc = async (db: PGlite, call: string, params: unknown[]) =>
  (await db.query<{ r: Json }>(`SELECT ${call} AS r`, params)).rows[0].r
const autopick = (db: PGlite, turn: number, candidates: unknown = null) =>
  rpc(db, 'public.system_autopick_cheapest($1, $2, $3)', [DRAFT, turn, candidates === null ? null : JSON.stringify(candidates)])
const skip = (db: PGlite, turn: number) => rpc(db, 'public.system_advance_turn($1, $2)', [DRAFT, turn])
const draft = async (db: PGlite) =>
  (await db.query<{ status: string; current_turn: number; current_round: number; turn_started_at: string | null }>(
    'SELECT status, current_turn, current_round, turn_started_at FROM drafts WHERE id = $1', [DRAFT])).rows[0]
const picksOf = async (db: PGlite, t: number) =>
  (await db.query<{ pokemon_id: string }>('SELECT pokemon_id FROM picks WHERE team_id = $1 ORDER BY pick_order', [team(t)])).rows.map((r: { pokemon_id: string }) => r.pokemon_id)

describe('055 timeout auto-pick + roster completion', () => {
  it('auto-picks the cheapest legal undrafted mon, tie-broken by name', async () => {
    const db = await setup()
    await pool(db, [['3', 'Venusaur', 5], ['2', 'Ivysaur', 1], ['1', 'Bulbasaur', 1], ['4', 'Charmander', 2]])
    const r = await autopick(db, 1)
    expect(r).toMatchObject({ success: true, picked: true, pokemonId: '1', pokemonName: 'Bulbasaur', cost: 1, newTurn: 2, isComplete: false })
    expect(await picksOf(db, 1)).toEqual(['1'])
    const r2 = await autopick(db, 2)
    expect(r2).toMatchObject({ pokemonId: '2', teamId: team(2) })
  })

  it('respects the budget reserve and allowedPokemonIds', async () => {
    // 2 picks, budget 3: first pick must leave 1 point, so cost 3 is out.
    const db = await setup({ budget: 3, settings: { allowedPokemonIds: ['5', '6'] } })
    await pool(db, [['1', 'Aaa', 1], ['5', 'Big', 3], ['6', 'Mid', 2]])
    const r = await autopick(db, 1)
    expect(r).toMatchObject({ picked: true, pokemonId: '6', cost: 2 })
  })

  it('reports picked:false (no skip) when nothing is legal for the team on the clock', async () => {
    const db = await setup({ budget: 0 })
    await pool(db, [['1', 'Aaa', 1]])
    // Nobody can pick: the draft is already effectively over.
    expect(await autopick(db, 1)).toMatchObject({ success: true, picked: false })
    expect((await draft(db)).current_turn).toBe(1)
  })

  it('guards on the expected turn', async () => {
    const db = await setup()
    await pool(db, [['1', 'Aaa', 1]])
    expect(await autopick(db, 7)).toMatchObject({ success: false, error: 'Turn has changed' })
  })

  it('does not complete by turn count: a skipped team still fills its roster', async () => {
    // 2 teams x 2 picks = 4 turns. Skip team 1 on turn 1 although it could pick.
    const db = await setup()
    await pool(db, [['1', 'A', 1], ['2', 'B', 1], ['3', 'C', 1], ['4', 'D', 1], ['5', 'E', 1]])
    await skip(db, 1)
    await autopick(db, 2) // team 2
    await autopick(db, 3) // team 2 (snake)
    // Team 2 is full; turn 4 (team 1) is next and the draft is still active.
    expect(await draft(db)).toMatchObject({ status: 'active', current_turn: 4 })
    await autopick(db, 4) // team 1, 1/2
    // Turns 5 (team 1) is legal, so the draft goes past total_teams * max_picks.
    expect(await draft(db)).toMatchObject({ status: 'active', current_turn: 5 })
    const last = await autopick(db, 5)
    expect(last).toMatchObject({ picked: true, isComplete: true })
    expect(await draft(db)).toMatchObject({ status: 'completed', turn_started_at: null })
    expect((await picksOf(db, 1)).length).toBe(2)
    expect((await picksOf(db, 2)).length).toBe(2)
  })

  it('skips turns of teams that cannot pick and completes when nobody can', async () => {
    const db = await setup({ teams: 3, maxPicks: 2, budget: 10 })
    await pool(db, [['1', 'A', 1], ['2', 'B', 1], ['3', 'C', 1], ['4', 'D', 1], ['5', 'E', 1], ['6', 'F', 1]])
    await db.query('UPDATE teams SET budget_remaining = 0 WHERE id = $1', [team(2)])
    await autopick(db, 1) // team 1 -> next is team 2 (broke) -> team 3
    expect((await draft(db)).current_turn).toBe(3)
    await autopick(db, 3) // team 3 -> turn 4 team 3 again (snake)
    expect((await draft(db)).current_turn).toBe(4)
    await autopick(db, 4) // team 3 full; turn 5 team 2 broke; turn 6 team 1
    expect(await draft(db)).toMatchObject({ status: 'active', current_turn: 6, current_round: 2 })
    expect(await autopick(db, 6)).toMatchObject({ picked: true, isComplete: true })
    expect((await draft(db)).status).toBe('completed')
  })

  it('system_advance_turn completes the draft when no team can pick', async () => {
    const db = await setup()
    await pool(db, [['1', 'A', 1]])
    await autopick(db, 1) // pool now empty
    expect(await draft(db)).toMatchObject({ status: 'completed', turn_started_at: null })
    expect(await skip(db, 2)).toMatchObject({ success: false, error: 'Draft is not active' })
  })

  it('tiered: skips a full tier and needs no budget', async () => {
    const db = await setup({
      budget: 0,
      maxPicks: 3,
      settings: { scoringSystem: 'tiered', tierConfig: { tiers: [
        { name: 's', minCost: 10, slotsPerTeam: 1 },
        { name: 'c', minCost: 0, slotsPerTeam: 1 },
      ] } },
    })
    await pool(db, [['1', 'Low1', 1], ['2', 'Low2', 2], ['9', 'High', 10]])
    expect(await autopick(db, 1)).toMatchObject({ pokemonId: '1', tierName: 'C' })
    expect(await autopick(db, 2)).toMatchObject({ pokemonId: '2', teamId: team(2) })
    // Team 2 again (snake, turn 3): its C slot is full, so the S-tier mon.
    expect(await autopick(db, 3)).toMatchObject({ pokemonId: '9', tierName: 'S' })
  })

  it('custom pool: picks by name from caller-resolved candidates', async () => {
    const db = await setup({ custom: { scizor: 5, 'chi-yu': 2, magikarp: 2 } })
    const candidates = [
      { key: 'scizor', id: '212', name: 'Scizor' },
      { key: 'chi-yu', id: '1004', name: 'Chi-Yu' },
      { key: 'magikarp', id: '129', name: 'Magikarp' },
    ]
    expect(await autopick(db, 1)).toMatchObject({ success: false })
    const r = await autopick(db, 1, candidates)
    expect(r).toMatchObject({ picked: true, pokemonId: '1004', pokemonName: 'Chi-Yu', cost: 2 })
    expect(await autopick(db, 2, candidates)).toMatchObject({ pokemonId: '129' })
  })

  it('custom pool: an unresolvable leftover key does not keep the draft open (customPoolKeys)', async () => {
    const pricing = { 'chi-yu': 1, magikarp: 1, scizor: 2, notamon: 1 }
    const candidates = [
      { key: 'chi-yu', id: '1004', name: 'Chi-Yu' },
      { key: 'magikarp', id: '129', name: 'Magikarp' },
      { key: 'scizor', id: '212', name: 'Scizor' },
    ]
    const db = await setup({ custom: pricing, settings: { customPoolKeys: ['chi-yu', 'magikarp', 'scizor'] } })
    await autopick(db, 1, candidates) // team 1: Chi-Yu
    await autopick(db, 2, candidates) // team 2: Magikarp
    const r = await autopick(db, 3, candidates) // team 2: Scizor; only "notamon" is left
    expect(r).toMatchObject({ picked: true, pokemonId: '212', isComplete: true })
    expect(await draft(db)).toMatchObject({ status: 'completed', turn_started_at: null })
  })

  it('custom pool: legacy draft stays open on the leftover key until the tick backfills customPoolKeys', async () => {
    const pricing = { magikarp: 1, notamon: 1 }
    const db = await setup({ custom: pricing, teams: 2, maxPicks: 1 })
    await autopick(db, 1, [{ key: 'magikarp', id: '129', name: 'Magikarp' }])
    // Without the key list "notamon" counts as pickable for team 2.
    expect(await draft(db)).toMatchObject({ status: 'active', current_turn: 2 })
    expect(await rpc(db, 'public.system_set_custom_pool_keys($1, $2)', [DRAFT, JSON.stringify(['magikarp'])])).toBe(true)
    // Second call is a no-op: the list is only written once.
    expect(await rpc(db, 'public.system_set_custom_pool_keys($1, $2)', [DRAFT, JSON.stringify([])])).toBe(false)
    expect(await autopick(db, 2, [{ key: 'magikarp', id: '129', name: 'Magikarp' }])).toMatchObject({ picked: false })
    await skip(db, 2)
    expect(await draft(db)).toMatchObject({ status: 'completed' })
  })

  it('sqlPickKey matches the SQL normaliser exactly', async () => {
    const db = await setup()
    for (const name of ['Flabébé', 'Flabebe', 'flabb', 'Nidoran♀', 'Nidoran♂', 'Nidoran-F', 'Mr. Mime', "Farfetch'd", 'Chi-Yu', '25']) {
      const { rows } = await db.query<{ k: string }>(
        `SELECT regexp_replace(lower(replace(replace($1, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') AS k`, [name])
      expect(rows[0].k).toBe(sqlPickKey(name))
    }
  })

  it('custom pool: numeric ids, legacy aliases and duplicates never keep the draft open', async () => {
    const pricing = { pikachu: 1, Pikachu: 1, '25': 1, flabb: 1, magikarp: 1, scizor: 2 }
    const catalogue = await getServerSpeciesResolver()
    const pool = canonicalCustomPool(pricing, (key) => catalogue.get(key))
    expect(pool.map((e) => e.key)).toEqual(['scizor', 'Pikachu', 'magikarp'])
    const candidates = pool.map(({ key, id, name }) => ({ key, id, name }))
    const db = await setup({ custom: pricing, settings: { customPoolKeys: pool.map((e) => e.key) } })
    expect(await autopick(db, 1, candidates)).toMatchObject({ pokemonName: 'Magikarp' }) // tie: name order
    expect(await autopick(db, 2, candidates)).toMatchObject({ pokemonName: 'Pikachu' })
    // Only "25", "pikachu" (Pikachu taken) and "flabb" (unpickable) remain besides Scizor.
    expect(await autopick(db, 3, candidates)).toMatchObject({ pokemonName: 'Scizor', isComplete: true })
    expect(await draft(db)).toMatchObject({ status: 'completed', turn_started_at: null })
  })

  it('make_draft_pick keeps its return keys and advances past teams that cannot pick', async () => {
    const db = await setup({ teams: 3 })
    await pool(db, [['1', 'A', 1], ['2', 'B', 1]])
    await db.query('UPDATE teams SET budget_remaining = 0 WHERE id = $1', [team(2)])
    await db.exec(`SET request.jwt.claims = '{"sub":"user_1"}'`)
    const r = await rpc(db, 'public.make_draft_pick($1, $2, $3, $4, $5, $6, $7)', [DRAFT, team(1), 'user_1', '1', 'A', 1, 1])
    expect(Object.keys(r).sort()).toEqual(['budgetRemaining', 'isComplete', 'newBudget', 'newRound', 'newTurn', 'nextTurn', 'pickId', 'success', 'tierName'])
    expect(r).toMatchObject({ success: true, newTurn: 3, nextTurn: 3, newRound: 1, isComplete: false, budgetRemaining: 9 })
  })

  it('helpers and the auto-pick RPC are service_role only (and a re-run is a no-op)', async () => {
    const db = await setup()
    await db.exec(sql055)
    expect((await db.query('SELECT 1 FROM _migrations')).rows).toHaveLength(1)
    const rows = (await db.query<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(`
      SELECT p.proname AS fn,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
      FROM pg_proc p WHERE p.proname IN ('draft_team_pick_options', 'draft_team_can_pick',
        'draft_advance_turn_internal', 'system_autopick_cheapest', 'system_set_custom_pool_keys', 'system_make_pick', 'system_advance_turn', 'make_draft_pick')
      ORDER BY 1`)).rows
    for (const row of rows) {
      expect(row.anon).toBe(false)
      expect(row.svc).toBe(true)
      expect(row.auth).toBe(row.fn === 'make_draft_pick')
    }
    expect(rows).toHaveLength(8)
  })
})
