// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'

/** Runs 067 on the whole migration folder. `old` stops at 066 and shows what each part fixes. */
const FILE = '20261231120000_auction_pause_and_integrity.sql'
const DRAFT = id(900), LEAGUE = id(901), MATCH = id(902), LOT = id(903), TRADE = id(904)
const HOST = 'host', COMMISH = 'commish', STRANGER = 'stranger'
const coach = (n: number) => `coach_${n}`

let oldDb: PGlite, newDb: PGlite
beforeAll(async () => {
  oldDb = await replayMigrations('20261229120000')
  newDb = await oldDb.clone() as PGlite
  await newDb.exec(migration(FILE))
  await newDb.exec(migration(FILE)) // idempotent
  // With 068 on top, as it will run: every write below must also work when private drafts are hidden.
  await newDb.exec(migration('20261231130000_private_draft_visibility.sql'))
}, 120_000)

type Options = { old?: boolean; format?: string; budgets?: number[]; settings?: object; prices?: Record<string, number>; status?: string }

/** A draft with one team per budget; teams 1 and 2 meet in a league match. The commissioner is not the host; team 3 is in the draft but not in that match. */
async function world({ old, format = 'auction', budgets = [20, 20, 20], settings = {}, prices = { p1: 3, p2: 5, p3: 8 }, status = 'active' }: Options = {}) {
  const db = await (old ? oldDb : newDb).clone() as PGlite
  await db.exec('SET session_replication_role = replica')
  await db.query(`INSERT INTO drafts (id, name, host_id, format, status, room_code, current_turn, current_round, turn_started_at, settings)
    VALUES ($1, 'D', $2, $3, $4, 'room', 1, 1, now(), $5)`, [DRAFT, HOST, format, status, { maxPokemonPerTeam: 3, ...settings }])
  for (const [i, budget] of budgets.entries()) {
    await db.query('INSERT INTO teams (id, draft_id, name, owner_id, draft_order, budget_remaining) VALUES ($1, $2, $3, $4, $5, $6)',
      [id(i + 1), DRAFT, `Team ${i + 1}`, coach(i + 1), i + 1, budget])
  }
  for (const [p, cost] of Object.entries(prices)) await db.query('INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost) VALUES ($1, $2, $2, $3)', [DRAFT, p, cost])
  await db.query(`INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES ($1, $2, 'L', 'single', 3, $3)`, [LEAGUE, DRAFT, { commissionerId: COMMISH }])
  for (const i of budgets.keys()) await db.query('INSERT INTO league_teams (league_id, team_id) VALUES ($1, $2)', [LEAGUE, id(i + 1)])
  await db.query('INSERT INTO matches (id, league_id, week_number, match_number, home_team_id, away_team_id) VALUES ($1, $2, 1, 1, $3, $4)', [MATCH, LEAGUE, id(1), id(2)])
  await db.exec('SET session_replication_role = origin')
  return db
}
/** A live lot of team 1 at 3 points that ends in `seconds`. */
const lot = (db: PGlite, seconds = 30) => db.query(
  `INSERT INTO auctions (id, draft_id, pokemon_id, pokemon_name, nominated_by, current_bid, current_bidder, auction_end, status)
   VALUES ($1, $2, 'p1', 'p1', $3::uuid, 3, $3::uuid::text, clock_timestamp() + make_interval(secs => $4), 'active')`, [LOT, DRAFT, id(1), seconds])
const setStatus = (db: PGlite, status: string) => as(db, HOST, `UPDATE drafts SET status = $1, turn_started_at = now() WHERE id = $2`, [status, DRAFT])
const left = async (db: PGlite) => Number((await db.query<{ s: string }>('SELECT extract(epoch FROM auction_end - clock_timestamp()) s FROM auctions WHERE id = $1', [LOT])).rows[0].s)
const bid = (db: PGlite, team: number, amount: number) => as(db, coach(team), 'SELECT place_bid($1, $2, $3)', [LOT, id(team), amount])
const resolve = async (db: PGlite) => (await as<{ r: Record<string, unknown> }>(db, coach(1), 'SELECT resolve_auction($1, $2) r', [DRAFT, LOT])).rows[0].r
const draft = async (db: PGlite) => (await db.query<{ status: string; current_turn: number; settings: Record<string, never> }>('SELECT status, current_turn, settings FROM drafts WHERE id = $1', [DRAFT])).rows[0]
/** Lets the pause last `seconds` without waiting for it. */
const agePause = (db: PGlite, seconds: number) => db.query('UPDATE auctions SET paused_at = paused_at - make_interval(secs => $1), auction_end = auction_end - make_interval(secs => $1) WHERE id = $2', [seconds, LOT])

describe('1. pausing freezes the live lot', () => {
  it('before: the lot ran out during the pause and was sold', async () => {
    const db = await world({ old: true })
    await lot(db, 0.05)
    await setStatus(db, 'paused')
    await new Promise(r => setTimeout(r, 80))
    expect(await resolve(db)).toMatchObject({ resolved: true })
  })

  it('gives back exactly the time that was left', async () => {
    const db = await world()
    await lot(db, 30)
    await setStatus(db, 'paused')
    await agePause(db, 3600)
    expect(await left(db)).toBeLessThan(0)
    expect(await resolve(db)).toEqual({ resolved: false, reason: 'Draft is not active' })
    await expect(bid(db, 2, 4)).rejects.toThrow('Draft is not active')
    await setStatus(db, 'active')
    expect(await left(db)).toBeGreaterThan(27)
    expect(await left(db)).toBeLessThanOrEqual(30)
    await bid(db, 2, 4)
    expect((await db.query('SELECT current_bid, paused_at FROM auctions WHERE id = $1', [LOT])).rows).toEqual([{ current_bid: 4, paused_at: null }])
  })

  it('adds up over two pauses, and leaves other statuses and finished lots alone', async () => {
    const db = await world()
    await lot(db, 30)
    await db.query(`INSERT INTO auctions (id, draft_id, pokemon_id, pokemon_name, current_bid, auction_end, status) VALUES ($1, $2, 'p2', 'p2', 5, '2026-01-01', 'completed')`, [id(905), DRAFT])
    for (let i = 0; i < 2; i++) {
      await setStatus(db, 'paused')
      await agePause(db, 600)
      await setStatus(db, 'active')
    }
    expect(await left(db)).toBeGreaterThan(26)
    expect(await left(db)).toBeLessThanOrEqual(30)
    expect((await db.query<{ e: string }>('SELECT auction_end::date::text e FROM auctions WHERE id = $1', [id(905)])).rows[0].e).toBe('2026-01-01')
  })

  it('no client can write the pause time or the end', async () => {
    const db = await world()
    await lot(db)
    for (const user of [null, STRANGER, coach(1), HOST]) {
      await expect(as(db, user, `UPDATE auctions SET paused_at = '2020-01-01'`)).rejects.toThrow('permission denied')
      await expect(as(db, user, `UPDATE auctions SET auction_end = '2030-01-01'`)).rejects.toThrow('permission denied')
    }
  })

  it('the host can still extend a paused lot whose end has passed', async () => {
    const db = await world()
    await lot(db, 30)
    await setStatus(db, 'paused')
    await agePause(db, 600)
    const { rows } = await as<{ r: object }>(db, HOST, 'SELECT extend_auction($1, $2, 60) r', [DRAFT, LOT])
    expect(rows[0].r).toMatchObject({ success: true })
    await setStatus(db, 'active')
    expect(await left(db)).toBeGreaterThan(87)
    expect(await left(db)).toBeLessThanOrEqual(90)
  })

  it('a draft paused when the migration runs keeps its lot', async () => {
    const db = await world({ old: true, settings: { timeLimit: 60 } })
    await lot(db, 30)
    await setStatus(db, 'paused')
    await db.exec(migration(FILE))
    expect(await resolve(db)).toEqual({ resolved: false, reason: 'Draft is not active' })
    await setStatus(db, 'active')
    expect(await left(db)).toBeGreaterThan(27)
  })

  it('an expired lot of an active draft is still sold', async () => {
    const db = await world()
    await lot(db, -1)
    expect(await resolve(db)).toMatchObject({ resolved: true, winner: id(1), status: 'active' })
    expect((await db.query<{ n: number }>('SELECT count(*)::int n FROM picks')).rows[0].n).toBe(1)
  })
})

describe('2. the draft completes once nobody can buy', () => {
  /** Team 1 buys p1 for 3; what is left costs 5 and more. */
  const sell = async (o: Options) => { const db = await world(o); await lot(db, -1); return { db, r: await resolve(db) } }

  it('before: points nobody can spend kept it going', async () => {
    expect((await sell({ old: true, budgets: [5, 4, 4] })).r).toMatchObject({ isComplete: false })
  })
  it('completes when the cheapest Pokemon left costs more than every budget', async () => {
    const { db, r } = await sell({ budgets: [5, 4, 4] })
    expect(r).toMatchObject({ isComplete: true, status: 'completed' })
    expect((await draft(db)).status).toBe('completed')
  })
  it('goes on while one team can pay, and passes the nominators who cannot', async () => {
    const { db, r } = await sell({ budgets: [5, 4, 9] })
    expect(r).toMatchObject({ isComplete: false, status: 'active', newTurn: 3 })
    expect((await db.query(`SELECT nominated_by FROM auctions WHERE pokemon_id = '__skipped__'`)).rows).toEqual([{ nominated_by: id(2) }])
  })
  it('counts the reserve nominate_auction asks for: 6 points cannot open at 5 with 2 slots after it', async () => {
    expect((await sell({ budgets: [5, 6, 6] })).r).toMatchObject({ isComplete: true })
    expect((await sell({ budgets: [5, 7, 6] })).r).toMatchObject({ isComplete: false })
  })
  it('completes when every Pokemon is gone', async () => {
    expect((await sell({ prices: { p1: 3 } })).r).toMatchObject({ isComplete: true })
  })
  it('ignores illegal Pokemon and those outside the pool', async () => {
    const db = await world({ budgets: [5, 7, 7], prices: { p1: 3, p2: 5, p3: 1, p4: 1 }, settings: { allowedPokemonIds: ['p1', 'p2', 'p3'] } })
    await db.exec(`UPDATE pokemon_tiers SET is_legal = false WHERE pokemon_id = 'p3'`)
    await lot(db, -1)
    await resolve(db)
    expect((await db.query<{ m: number }>('SELECT auction_min_price($1) m', [DRAFT])).rows[0].m).toBe(5)
  })
  it('keeps the old rule for a draft without saved prices', async () => {
    expect((await sell({ prices: {}, budgets: [5, 4, 4] })).r).toMatchObject({ isComplete: false })
  })
  it('tiered: no reserve, and a price under every tier does not count', async () => {
    const tiered = { scoringSystem: 'tiered', tierConfig: { tiers: [{ name: 'A', minCost: 5 }, { name: 'B', minCost: 3 }] } }
    expect((await sell({ budgets: [5, 5, 1], settings: tiered })).r).toMatchObject({ isComplete: false })
    expect((await sell({ budgets: [5, 4, 4], settings: tiered, prices: { p1: 3, p2: 5, p3: 1 } })).r).toMatchObject({ isComplete: true })
  })
  it('custom pools: the price list, matched on names', async () => {
    const db = await world({ prices: {} })
    await db.query(`INSERT INTO custom_formats (id, name, pokemon_pricing) VALUES ($1, 'C', '{"Mr. Mime": 7, "Pikachu": 4, "Notamon": 1, "Eevee": "n/a"}')`, [id(950)])
    await db.query('UPDATE drafts SET custom_format_id = $1', [id(950)])
    const min = async () => (await db.query<{ m: number | null }>('SELECT auction_min_price($1) m', [DRAFT])).rows[0].m
    expect(await min()).toBe(4)
    const pick = (n: number, pokemon: string) => db.query('INSERT INTO picks (draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round) VALUES ($1, $2, $3, $3, 1, $4, 1)', [DRAFT, id(1), pokemon, n])
    await pick(1, '25')
    expect(await min()).toBe(7)
    await pick(2, '122')
    expect(await min()).toBeNull()
  })
})

describe('3. host_skip_nomination', () => {
  const skip = async (db: PGlite, user: string | null = HOST, turn = 1) => (await as<{ r: Record<string, unknown> }>(db, user, 'SELECT host_skip_nomination($1, $2) r', [DRAFT, turn])).rows[0].r

  it('passes the nominator with the answer host_skip_turn gives', async () => {
    const db = await world({ settings: { pendingTimerChange: 90 } })
    expect(await skip(db)).toEqual({ success: true, skipped: true, newTurn: 2, newRound: 1, isComplete: false })
    expect((await db.query('SELECT nominated_by FROM auctions')).rows).toEqual([{ nominated_by: id(1) }])
    expect((await draft(db)).settings).toMatchObject({ timeLimit: 90 })
    // A second click, or a timeout in between: the turn the host saw is over.
    expect(await skip(db)).toEqual({ success: false, error: 'That nomination is already over.' })
    expect((await draft(db)).current_turn).toBe(2)
    expect(await skip(db, HOST, 2)).toMatchObject({ newTurn: 3 })
  })
  it('refuses everyone but the host', async () => {
    const db = await world()
    await expect(skip(db, null)).rejects.toThrow('permission denied')
    for (const user of [STRANGER, coach(1), COMMISH]) await expect(skip(db, user)).rejects.toThrow('Only the host can skip a nomination')
  })
  it('refuses with a live lot, while paused and in a snake draft', async () => {
    const live = await world()
    await lot(live)
    await expect(skip(live)).rejects.toThrow('up for auction')
    await expect(skip(await world({ status: 'paused' }))).rejects.toThrow('The draft is not active')
    await expect(skip(await world({ format: 'snake' }))).rejects.toThrow('Only an auction draft has nominations')
  })
})

describe('4. who may add KOs, statuses and spectator events', () => {
  const ko = (db: PGlite, user: string | null) => as(db, user, `INSERT INTO match_pokemon_kos (match_id, game_number, pokemon_id, pokemon_name, team_id) VALUES ($1, 1, 'p1', 'p1', $2) RETURNING id`, [MATCH, id(1)])
  const status = (db: PGlite, user: string | null, team = 1) => as(db, user, `INSERT INTO team_pokemon_status (league_id, team_id, pokemon_id, pokemon_name) VALUES ($1, $2, 'p1', 'p1') RETURNING id`, [LEAGUE, id(team)])
  const event = (db: PGlite, user: string | null, spectator: string) => as(db, user, `INSERT INTO spectator_events (draft_id, spectator_id, event_type) VALUES ($1, $2, 'join')`, [DRAFT, spectator])

  it('before: any signed-in user could', async () => {
    const db = await world({ old: true })
    await ko(db, STRANGER)
    await status(db, STRANGER)
    await event(db, STRANGER, coach(1))
  })
  it('KOs: both coaches, the commissioner and the host', async () => {
    const db = await world()
    for (const user of [coach(1), coach(2), COMMISH, HOST]) expect((await ko(db, user)).rows).toHaveLength(1)
    for (const user of [null, STRANGER, coach(3)]) await expect(ko(db, user)).rejects.toThrow('row-level security')
  })
  it('statuses: the team owner, the commissioner and the host, for a team of the league', async () => {
    const db = await world()
    for (const user of [coach(1), COMMISH, HOST]) expect((await status(db, user)).rows).toHaveLength(1)
    for (const user of [null, STRANGER, coach(2)]) await expect(status(db, user)).rejects.toThrow('row-level security')
    await expect(status(db, HOST, 77)).rejects.toThrow('row-level security')
  })
  it('spectator events: under your own id', async () => {
    const db = await world()
    expect((await event(db, STRANGER, STRANGER)).affectedRows).toBe(1)
    await expect(event(db, STRANGER, coach(1))).rejects.toThrow('row-level security')
    await expect(event(db, null, 'x')).rejects.toThrow('row-level security')
  })
})

describe('5. game rows', () => {
  /** MatchKOService.saveGameResults: the app's upsert. */
  const save = (db: PGlite, user: string | null, winner: number, games = [1, 2]) => as(db, user,
    `INSERT INTO match_games (match_id, game_number, winner_team_id, completed_at) SELECT $1, g, $2, now() FROM unnest($3::int[]) g
     ON CONFLICT (match_id, game_number) DO UPDATE SET winner_team_id = EXCLUDED.winner_team_id, completed_at = EXCLUDED.completed_at`, [MATCH, id(winner), games])
  const submit = (db: PGlite, n: number) => as(db, coach(n), 'SELECT confirm_match_side($1, $2, $3)', [MATCH, n === 1 ? 'home' : 'away', { homeScore: 2, awayScore: 0, winnerTeamId: id(1) }])
  const winners = async (db: PGlite) => (await db.query<{ w: string }>('SELECT winner_team_id w FROM match_games ORDER BY game_number')).rows.map(r => r.w)

  it('before: a coach could rewrite the games of a finished match', async () => {
    const db = await world({ old: true })
    await save(db, coach(1), 1)
    await db.exec(`UPDATE matches SET status = 'completed', completed_at = now() - interval '1 day'`)
    await save(db, coach(2), 2)
    expect(await winners(db)).toEqual([id(2), id(2)])
  })
  it('the real flow: both coaches submit, then the confirming one saves the games, over rows saved live', async () => {
    const db = await world()
    await save(db, coach(2), 2, [1])
    await submit(db, 1)
    await submit(db, 2)
    expect((await db.query('SELECT status FROM matches')).rows).toEqual([{ status: 'completed' }])
    await save(db, coach(2), 1)
    expect(await winners(db)).toEqual([id(1), id(1)])
    // Game 2 was added after the result: final for coaches, even inside the window.
    await expect(save(db, coach(1), 2, [2])).rejects.toThrow('row-level security')
    expect((await as(db, coach(1), 'DELETE FROM match_games')).affectedRows).toBe(0)
  })
  it.each(['completed', 'cancelled'])('%s: closed to coaches, open to the commissioner and the host', async status => {
    const db = await world()
    await save(db, coach(1), 1)
    await db.query(`UPDATE matches SET status = $1, completed_at = now() - interval '11 minutes'`, [status])
    await expect(save(db, coach(1), 2)).rejects.toThrow('row-level security')
    await expect(save(db, coach(2), 2, [3])).rejects.toThrow('row-level security')
    expect((await as(db, coach(1), 'UPDATE match_games SET winner_team_id = NULL')).affectedRows).toBe(0)
    for (const user of [COMMISH, HOST]) {
      await save(db, user, 2)
      expect(await winners(db)).toEqual([id(2), id(2)])
    }
    expect((await as(db, HOST, 'DELETE FROM match_games')).affectedRows).toBe(2)
  })
  it('never open to anyone else', async () => {
    const db = await world()
    for (const user of [null, STRANGER, coach(3)]) await expect(save(db, user, 1)).rejects.toThrow('row-level security')
  })
})

describe('6. execute_trade on a completed trade', () => {
  const trade = async (old: boolean, status: string) => {
    const db = await world({ old })
    await db.exec('SET session_replication_role = replica')
    await db.query('INSERT INTO trades (id, league_id, team_a_id, team_b_id, proposed_by, status) VALUES ($1, $2, $3::uuid, $4, $3::uuid::text, $5)', [TRADE, LEAGUE, id(1), id(2), status])
    await db.exec('SET session_replication_role = origin')
    return (user: string | null) => as(db, user, 'SELECT execute_trade($1)', [TRADE])
  }
  it('before: an error for the coach who had just accepted', async () => {
    await expect((await trade(true, 'completed'))(coach(2))).rejects.toThrow('Trade must be accepted')
  })
  it('returns quietly for its people, still refuses others and open offers', async () => {
    const done = await trade(false, 'completed')
    for (const user of [coach(1), coach(2), COMMISH]) await done(user)
    for (const user of [STRANGER, coach(3)]) await expect(done(user)).rejects.toThrow('Only a team owner or the commissioner')
    await expect(done(null)).rejects.toThrow('permission denied')
    for (const status of ['proposed', 'rejected']) await expect((await trade(false, status))(coach(1))).rejects.toThrow('Trade must be accepted')
  })
})

describe('7. submit_team_sheet', () => {
  const submit = (db: PGlite, user: string, team: number) => as(db, user, 'SELECT submit_team_sheet($1, $2, $3)', [DRAFT, id(team), JSON.stringify([{ name: `mon ${team}` }])])
  const sheets = async (db: PGlite) => (await draft(db)).settings.teamSheets

  it('before: the first sheet was dropped without an error', async () => {
    const db = await world({ old: true })
    await submit(db, coach(1), 1)
    expect(await sheets(db)).toBeUndefined()
  })
  it('creates the key, keeps the other sheets and settings', async () => {
    const db = await world()
    await submit(db, coach(1), 1)
    await submit(db, HOST, 2)
    await submit(db, coach(1), 1)
    expect(await sheets(db)).toEqual({ [id(1)]: [{ name: 'mon 1' }], [id(2)]: [{ name: 'mon 2' }] })
    expect((await draft(db)).settings).toMatchObject({ maxPokemonPerTeam: 3 })
    await expect(submit(db, coach(2), 1)).rejects.toThrow('Only the team owner or host')
  })
})

describe('9. a spectator takes a seat', () => {
  const SPEC = id(950)
  const join = async (db: PGlite, name = 'Ash', team = 'Rockets', watch = false) =>
    (await db.query<{ r: Record<string, unknown> }>('SELECT join_draft_atomic($1, $2, $3, $4, $5) r', [DRAFT, 'watcher', name, team, watch])).rows[0].r
  const seatWorld = async (o: Options = {}, row = 'false') => {
    const db = await world({ status: 'setup', ...o })
    await db.exec(`UPDATE drafts SET max_teams = 4;
      INSERT INTO participants (id, draft_id, user_id, display_name, is_host, is_admin) VALUES ('${SPEC}', '${DRAFT}', 'watcher', 'Ash', ${row}, true)`)
    await db.query(`INSERT INTO wishlist_items (draft_id, participant_id, pokemon_id, pokemon_name, priority, cost) VALUES ($1, $2, 'p1', 'p1', 1, 3)`, [DRAFT, SPEC])
    return db
  }
  const me = async (db: PGlite) => (await db.query(`SELECT p.id, p.team_id IS NOT NULL seated, p.is_admin, (SELECT count(*)::int FROM wishlist_items w WHERE w.participant_id = p.id) queue
    FROM participants p WHERE user_id = 'watcher'`)).rows

  it('before: they stayed a spectator', async () => {
    expect(await join(await seatWorld({ old: true }))).toMatchObject({ asSpectator: true, rejoined: true })
  })
  it('keeps the row, its role and its queue, under the same name', async () => {
    const db = await seatWorld()
    expect(await join(db)).toMatchObject({ success: true, asSpectator: false, rejoined: false, draftOrder: 4 })
    expect(await me(db)).toEqual([{ id: SPEC, seated: true, is_admin: true, queue: 1 }])
    expect(await join(db)).toMatchObject({ asSpectator: false, rejoined: true })
  })
  it('changes nothing when the team name is taken, the room is full or started, for the host, or to keep watching', async () => {
    const same = async (db: PGlite, answer: object, team?: string, watch?: boolean) => {
      expect(await join(db, 'Ash', team, watch)).toMatchObject(answer)
      expect(await me(db)).toEqual([{ id: SPEC, seated: false, is_admin: true, queue: 1 }])
    }
    const watching = { asSpectator: true, rejoined: true }
    await same(await seatWorld(), { success: false }, 'Team 1')
    await same(await seatWorld(), watching, 'Rockets', true)
    await same(await seatWorld({ status: 'active' }), watching)
    await same(await seatWorld({}, 'true'), watching)
    await same(await seatWorld({ budgets: [20, 20, 20, 20] }), watching)
  })
  it('stays closed to clients', async () => {
    const db = await world()
    await expect(as(db, HOST, 'SELECT join_draft_atomic($1, $2, $3, $4)', [DRAFT, 'x', 'x', 'x'])).rejects.toThrow('permission denied')
  })
})

describe('8. delete_user_data', () => {
  const dirty = async (o: Options) => {
    const db = await world({ ...o, settings: { teamSheets: { [id(1)]: ['mine'], [id(2)]: ['theirs'] } } })
    await db.query('INSERT INTO discord_settings (draft_id, coach_discord_ids) VALUES ($1, $2)', [DRAFT, { [id(1)]: '111', [id(2)]: '222' }])
    await db.query('UPDATE matches SET notes = $1', [JSON.stringify({ reschedule: { proposals: [{ byUserId: coach(1) }, { byUserId: coach(2) }, { byUserId: 'coach_10' }] } })])
    await db.query(`INSERT INTO matches (id, league_id, week_number, match_number, home_team_id, away_team_id, notes) VALUES ($1, $2, 2, 1, $3, $4, 'not json, coach_1')`, [id(906), LEAGUE, id(1), id(2)])
    await db.query('UPDATE leagues SET settings = $1', [{ commissionerId: coach(1), keep: 1 }])
    await db.query(`INSERT INTO spectator_events (draft_id, spectator_id, event_type) VALUES ($1, $2, 'join'), ($1, $3, 'join')`, [DRAFT, coach(1), coach(2)])
    await db.query('SELECT delete_user_data($1)', [coach(1)])
    return db
  }
  const json = async (db: PGlite, sql: string) => (await db.query<{ v: unknown }>(sql)).rows.map(r => r.v)

  it('before: ids and the sheet stayed inside JSON', async () => {
    const db = await dirty({ old: true })
    expect(await json(db, 'SELECT coach_discord_ids v FROM discord_settings')).toEqual([{ [id(1)]: '111', [id(2)]: '222' }])
    expect((await json(db, 'SELECT notes v FROM matches ORDER BY week_number'))[0]).toContain('"coach_1"')
  })
  it("clears this user's and nobody else's", async () => {
    const db = await dirty({})
    expect(await json(db, 'SELECT coach_discord_ids v FROM discord_settings')).toEqual([{ [id(2)]: '222' }])
    expect((await draft(db)).settings).toMatchObject({ maxPokemonPerTeam: 3, teamSheets: { [id(2)]: ['theirs'] } })
    expect((await draft(db)).settings.teamSheets).not.toHaveProperty(id(1))
    const [notes, plain] = await json(db, 'SELECT notes v FROM matches ORDER BY week_number') as string[]
    expect(JSON.parse(notes).reschedule.proposals.map((p: { byUserId: string }) => p.byUserId)).toEqual(['deleted-user', coach(2), 'coach_10'])
    expect(plain).toBe('not json, coach_1')
    expect(await json(db, 'SELECT settings v FROM leagues')).toEqual([{ keep: 1 }])
    expect(await json(db, 'SELECT spectator_id v FROM spectator_events')).toEqual([coach(2)])
    // The host is the commissioner again.
    expect(await json(db, `SELECT is_league_commissioner('${LEAGUE}', '${HOST}') v`)).toEqual([true])
  })
})

it('grants: no internal function is open to clients', async () => {
  const { rows } = await newDb.query<{ f: string; anon: boolean; auth: boolean }>(`
    SELECT p.oid::regprocedure::text f, has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('drafts_freeze_live_lot', 'auction_min_price', 'auction_team_can_acquire',
        'auction_advance_after_lot', 'system_skip_nomination', 'delete_user_data', 'place_bid', 'resolve_auction', 'extend_auction', 'execute_trade', 'submit_team_sheet',
        'host_skip_nomination', 'is_league_manager') ORDER BY 1`)
  expect(rows).toHaveLength(13)
  expect(rows.filter(r => r.anon)).toEqual([])
  expect(rows.filter(r => r.auth).map(r => r.f.split('(')[0])).toEqual(
    ['execute_trade', 'extend_auction', 'host_skip_nomination', 'is_league_manager', 'place_bid', 'resolve_auction', 'submit_team_sheet'])
})
