import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { getMaxAffordableCost, isPickSafe, openSlotCosts, unsafeFormes } from '@/utils/budget-feasibility'
import { isTournamentPlaceholder } from '@/utils/draft'

/**
 * Regression (2026-12-11): a 2-team points snake draft never ended. One team
 * was full; the other had 40 points, 3 open slots and a cheapest card of 15.
 * The client reserve (cheapest card per later slot) locked every card, the
 * server still said the team could pick, and Host Skip handed the turn back
 * to that team each time: current_turn reached 101.
 */
describe('client budget reserve never locks a team the server lets pick', () => {
  const costs = [15, 15, 15, 20, 25]

  it('keeps the reserve while the roster can still be filled', () => {
    expect(getMaxAffordableCost(60, 3, costs)).toBe(30)
    expect(isPickSafe(35, 60, 3, costs)).toBe(false)
  })

  it('drops the reserve when no card would pass it (40 points, 3 slots, cheapest 15)', () => {
    expect(getMaxAffordableCost(40, 3, costs)).toBe(40)
    expect(isPickSafe(15, 40, 3, costs)).toBe(true)
    // Then 25 points and 2 slots: still pickable. Then 10 points: nothing is.
    expect(isPickSafe(15, 25, 2, costs)).toBe(true)
    expect(isPickSafe(15, 10, 1, costs)).toBe(false)
  })
})

describe('the reserve counts one forme per species', () => {
  const pool = [['ten', 10], ['a', 4], ['b', 4], ['x', 1], ['y', 1]].map(([id, cost]) => ({ id: String(id), cost: Number(cost) }))

  it('12 points, 3 slots: 10 does not fit when the two 1-point formes exclude each other', () => {
    const costs = openSlotCosts(pool, { x: 'mon', y: 'mon' })
    expect(costs).toEqual([1, 4, 4, 10])
    expect(isPickSafe(10, 12, 3, costs)).toBe(false)
    expect(isPickSafe(4, 12, 3, costs)).toBe(true)
  })

  it('counts both when they do not', () => {
    expect(isPickSafe(10, 12, 3, openSlotCosts(pool))).toBe(true)
  })

  const formes = [{ id: 'mega', cost: 10 }, { id: 'plain', cost: 1 }, { id: 'other', cost: 5 }]
  const species = { mega: 'mon', plain: 'mon' }
  it('11 points, 2 slots: the 10-point forme takes its 1-point sibling with it, so 5 would be left to pay with 1', () => {
    expect([...unsafeFormes(formes, species, 11, 2)]).toEqual(['mega'])
    expect(unsafeFormes(formes, species, 15, 2).size).toBe(0)
    expect(unsafeFormes(formes, species, 10, 1).size).toBe(0)
    expect(unsafeFormes(formes, {}, 11, 2).size).toBe(0)
  })

  it('blocks nothing when no roster can be filled', () => {
    expect(unsafeFormes(formes, species, 5, 2).size).toBe(0)
    expect(getMaxAffordableCost(5, 2, openSlotCosts(formes, species))).toBe(5)
  })

  it('agrees with trying every roster', () => {
    let seed = 7
    const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let run = 0; run < 400; run++) {
      const mons = Array.from({ length: 6 }, (_, i) => ({ id: `m${i}`, cost: 1 + rand(12) }))
      const kin = Object.fromEntries(mons.filter(() => rand(2)).map(m => [m.id, `s${rand(2)}`]))
      const kind = (m: { id: string }) => kin[m.id] ?? m.id
      const slots = 1 + rand(3), budget = 1 + rand(30)
      const canFill = (left: typeof mons, points: number, open: number): boolean =>
        points >= 0 && (open === 0 || left.some(m => canFill(left.filter(o => kind(o) !== kind(m)), points - m.cost, open - 1)))
      const costs = openSlotCosts(mons, kin)
      if (costs.length < slots) continue
      const max = getMaxAffordableCost(budget, slots, costs), unsafe = unsafeFormes(mons, kin, budget, slots)
      for (const m of mons) {
        const allowed = m.cost <= max && !unsafe.has(m.id)
        const fills = canFill(mons.filter(o => kind(o) !== kind(m)), budget - m.cost, slots - 1)
        expect(allowed).toBe(canFill(mons, budget, slots) ? fills : m.cost <= budget)
      }
    }
  })
})

const migrations = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (f: string) => readFileSync(path.join(migrations, f), 'utf8')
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
    turn_started_at timestamptz, settings jsonb, custom_format_id uuid, updated_at timestamptz,
    host_id text, format text);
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

/** 2 teams x 3 picks. Team 2 is full; team 1 has one pick and `budget` points. Turn 4 = team 1. */
async function setup(budget: number, settings: Record<string, unknown> = {}) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(resolveRule)
  await db.exec(read('20261130220000_timeout_autopick_and_roster_completion.sql'))
  await db.exec(read('20261201120000_skip_makeup_price_caps_auto_draft.sql'))
  await db.exec(read('20261211140000_host_skip_only_team_left.sql'))
  await db.query(
    `INSERT INTO drafts VALUES ($1, 'active', 4, 2, now(), $2, NULL, now(), 'host', 'snake')`,
    [DRAFT, JSON.stringify({ maxPokemonPerTeam: 3, timeLimit: 0, ...settings })],
  )
  await db.query('INSERT INTO teams VALUES ($1, $2, 1, $3, now()), ($4, $2, 2, 0, now())', [team(1), DRAFT, budget, team(2)])
  for (let i = 1; i <= 8; i++) {
    await db.query('INSERT INTO pokemon_tiers VALUES ($1, $2, $2, 15, true)', [DRAFT, `p${i}`])
  }
  const pick = (t: number, id: string) =>
    db.query('INSERT INTO picks (draft_id, team_id, pokemon_id, pokemon_name, cost) VALUES ($1, $2, $3, $3, 15)', [DRAFT, team(t), id])
  await pick(1, 'p1')
  await pick(2, 'p2'); await pick(2, 'p3'); await pick(2, 'p4')
  await db.exec(`SELECT set_config('request.jwt.claims', '{"sub":"host"}', false)`)
  return db
}
const skip = (db: PGlite) => db.query<{ r: Record<string, unknown> }>('SELECT public.host_skip_turn($1) AS r', [DRAFT])
const draft = async (db: PGlite) =>
  (await db.query<{ status: string; current_turn: number }>('SELECT status, current_turn FROM drafts WHERE id = $1', [DRAFT])).rows[0]

describe('059 host_skip_turn: the only team that can pick', () => {
  it('refuses the skip and leaves the turn where it is', async () => {
    const db = await setup(40)
    for (let i = 0; i < 3; i++) {
      await expect(skip(db)).rejects.toThrow('No other team can pick. End the draft to finish it.')
    }
    expect(await draft(db)).toEqual({ status: 'active', current_turn: 4 })
  })

  it('completes the draft when no team at all can pick', async () => {
    const db = await setup(10) // cheapest card is 15
    expect((await skip(db)).rows[0].r).toMatchObject({ isComplete: true })
    expect((await draft(db)).status).toBe('completed')
  })

  it('still skips when another team can pick', async () => {
    const db = await setup(40)
    await db.query(`DELETE FROM picks WHERE pokemon_id = 'p4'`)
    await db.query('UPDATE teams SET budget_remaining = 20 WHERE id = $1', [team(2)])
    expect((await skip(db)).rows[0].r).toMatchObject({ skipped: true, isComplete: false })
    expect((await draft(db)).current_turn).toBeGreaterThan(4)
  })

  it('wishlist_then_skip drafts keep their bounded skip (owed pick, then the queue ends)', async () => {
    const db = await setup(40, { timeoutAction: 'wishlist_then_skip' })
    const turns: number[] = []
    for (let i = 0; i < 10 && (await draft(db)).status === 'active'; i++) {
      await skip(db)
      turns.push((await draft(db)).current_turn)
    }
    expect((await draft(db)).status).toBe('completed')
    expect(Math.max(...turns)).toBeLessThanOrEqual(12)
  })
})

describe('tournament placeholder drafts stay out of draft lists', () => {
  it('only settings.tournamentOnly === true counts', () => {
    expect(isTournamentPlaceholder({ tournamentOnly: true })).toBe(true)
    expect(isTournamentPlaceholder({ draftType: 'points' })).toBe(false)
    expect(isTournamentPlaceholder(null)).toBe(false)
  })
})
