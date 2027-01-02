// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'

/** Runs 069 on the whole migration folder. Every rule is also checked on the database before it, which must show the bug. */
const FILE = '20270101120000_history_and_private_columns.sql'
const PRIVATE = 1000, PUBLIC = 2000

/** A two-team draft with a league. Users: host, coach (team A), rival (team B), named (commissioner when `commissioner` is set). */
async function seed(db: PGlite, base: number, o: { isPublic: boolean; commissioner?: string }) {
  const n = (k: number) => id(base + k)
  await db.exec(`SET session_replication_role = replica;
    INSERT INTO custom_formats (id, name, created_by_user_id, is_public, pokemon_pricing) VALUES ('${n(20)}', 'Pool', 'host', false, '{"garchomp":10}');
    INSERT INTO drafts (id, name, host_id, format, status, room_code, is_public, settings, custom_format_id, budget_per_team)
      VALUES ('${n(0)}', 'D', 'host', 'snake', 'completed', 'r${base}', ${o.isPublic}, '{}', '${n(20)}', 100);
    INSERT INTO teams (id, draft_id, name, owner_id, draft_order, budget_remaining) VALUES
      ('${n(1)}', '${n(0)}', 'A', 'coach', 1, 50), ('${n(2)}', '${n(0)}', 'B', 'rival', 2, 50);
    INSERT INTO participants (id, draft_id, user_id, display_name, team_id, auto_draft) VALUES
      ('${n(11)}', '${n(0)}', 'coach', 'C', '${n(1)}', true), ('${n(12)}', '${n(0)}', 'rival', 'R', '${n(2)}', false);
    INSERT INTO picks (id, draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round) VALUES
      ('${n(3)}', '${n(0)}', '${n(1)}', '445', 'garchomp', 10, 1, 1), ('${n(4)}', '${n(0)}', '${n(2)}', '1', 'bulbasaur', 1, 2, 1);
    INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings)
      VALUES ('${n(5)}', '${n(0)}', 'L', 'single', 1, '${o.commissioner ? JSON.stringify({ commissionerId: o.commissioner }) : '{}'}');
    INSERT INTO league_teams (league_id, team_id) VALUES ('${n(5)}', '${n(1)}'), ('${n(5)}', '${n(2)}');
    INSERT INTO matches (id, league_id, week_number, match_number, home_team_id, away_team_id, status) VALUES
      ('${n(6)}', '${n(5)}', 1, 1, '${n(1)}', '${n(2)}', 'scheduled');
    INSERT INTO match_pokemon_kos (id, match_id, game_number, pick_id, pokemon_id, pokemon_name, team_id, scorer_pick_id, scorer_team_id, ko_count) VALUES
      ('${n(7)}', '${n(6)}', 1, NULL, '445', 'garchomp', '${n(1)}', '${n(3)}', '${n(1)}', 3),
      ('${n(8)}', '${n(6)}', 1, '${n(3)}', '445', 'garchomp', '${n(1)}', NULL, NULL, 1),
      ('${n(9)}', '${n(6)}', 2, '${n(4)}', '1', 'bulbasaur', '${n(2)}', '${n(3)}', '${n(1)}', 1);
    INSERT INTO team_pokemon_status (league_id, team_id, pick_id, pokemon_id, pokemon_name, matches_played) VALUES ('${n(5)}', '${n(1)}', '${n(3)}', '445', 'garchomp', 2);
    SET session_replication_role = origin;`)
}

let before: PGlite, after: PGlite
beforeAll(async () => {
  before = await replayMigrations('20261231130000')
  await seed(before, PRIVATE, { isPublic: false })
  await seed(before, PUBLIC, { isPublic: true, commissioner: 'named' })
  await before.exec(`INSERT INTO user_profiles (user_id, display_name, username, bio, email, is_admin, preferences)
    VALUES ('coach', 'Coach', 'coach', 'hi', 'c@example.com', true, '{"privacy":{}}');`)
  after = await before.clone() as PGlite
  await after.exec(migration(FILE))
  await after.exec(migration(FILE)) // idempotent
}, 120_000)

const copy = (db: PGlite) => db.clone() as Promise<PGlite>
const count = async (db: PGlite, sql: string) => (await db.query(sql)).rows.length

describe('069 KO history of a dropped Pokemon', () => {
  const GARCHOMP = id(PRIVATE + 3)
  /** The real claim function, which saves the claim and deletes the dropped pick. */
  const drop = async (source: PGlite) => {
    const db = await copy(source)
    await db.exec(`INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost) VALUES ('${id(PRIVATE)}', '25', 'pikachu', 5);
      UPDATE drafts SET custom_format_id = NULL WHERE id = '${id(PRIVATE)}';`)
    const { rows } = await as<{ r: string }>(db, 'coach',
      `SELECT process_waiver_claim('${id(PRIVATE + 5)}', '${id(PRIVATE + 1)}', '25', 'pikachu', 5, '${GARCHOMP}') r`)
    expect(rows[0].r).toBeTruthy()
    expect(await count(db, `SELECT 1 FROM picks WHERE id = '${GARCHOMP}'`)).toBe(0)
    return db
  }
  const KOS = `SELECT pick_id, scorer_pick_id, team_id, pokemon_name FROM match_pokemon_kos WHERE match_id = '${id(PRIVATE + 6)}'`

  it('before: the faint and the status row were deleted and the kills lost their scorer', async () => {
    const db = await drop(before)
    expect(await count(db, KOS)).toBe(2)
    expect(await count(db, `${KOS} AND scorer_pick_id IS NOT NULL`)).toBe(0)
    expect(await count(db, `SELECT 1 FROM team_pokemon_status WHERE league_id = '${id(PRIVATE + 5)}' AND pokemon_id = '445'`)).toBe(0)
  })

  it('keeps every row, credited to the same Pokemon and team', async () => {
    const db = await drop(after)
    const { rows } = await as(db, 'rival', `SELECT k.id, k.pick_id, k.scorer_pick_id, k.dropped_pick_id, k.dropped_scorer_pick_id, k.ko_count
      FROM match_pokemon_kos k WHERE match_id = '${id(PRIVATE + 6)}' ORDER BY id`)
    const none = { pick_id: null, scorer_pick_id: null, dropped_pick_id: null, dropped_scorer_pick_id: null }
    expect(rows).toEqual([
      { ...none, id: id(PRIVATE + 7), dropped_scorer_pick_id: GARCHOMP, ko_count: 3 },
      { ...none, id: id(PRIVATE + 8), dropped_pick_id: GARCHOMP, ko_count: 1 },
      { ...none, id: id(PRIVATE + 9), pick_id: id(PRIVATE + 4), dropped_scorer_pick_id: GARCHOMP, ko_count: 1 },
    ])
    expect((await as(db, 'rival', `SELECT team_id, pokemon_name, cost FROM dropped_picks WHERE id = '${GARCHOMP}'`)).rows)
      .toEqual([{ team_id: id(PRIVATE + 1), pokemon_name: 'garchomp', cost: 10 }])
    expect((await db.query(`SELECT matches_played FROM team_pokemon_status WHERE dropped_pick_id = '${GARCHOMP}'`)).rows).toEqual([{ matches_played: 2 }])
    expect((await as(db, 'stranger', 'SELECT 1 FROM dropped_picks')).rows).toEqual([])
    await expect(as(db, 'coach', `DELETE FROM dropped_picks`)).rejects.toThrow(/permission denied/)
  })

  it('a pick deleted any other way takes its history along, as before', async () => {
    const db = await copy(after)
    await db.exec(`DELETE FROM picks WHERE id = '${GARCHOMP}'`)
    expect(await count(db, 'SELECT 1 FROM dropped_picks')).toBe(0)
    expect(await count(db, KOS)).toBe(2)
  })

  it('a reset or a deleted draft leaves no dropped Pokemon behind', async () => {
    const db = await drop(after)
    const reset = await copy(db)
    expect((await as<{ r: unknown }>(reset, 'host', `SELECT reset_draft('${id(PRIVATE)}') r`)).rows[0].r).toEqual({ success: true })
    expect(await count(reset, 'SELECT 1 FROM dropped_picks')).toBe(0)
    expect(await count(reset, 'SELECT 1 FROM team_pokemon_status WHERE dropped_pick_id IS NOT NULL')).toBe(0)
    await db.exec(`DELETE FROM drafts WHERE id = '${id(PRIVATE)}'`)
    for (const t of ['dropped_picks', 'match_pokemon_kos', 'team_pokemon_status', 'auto_draft_opt_ins']) {
      const left = t === 'dropped_picks' ? '1=1' : t === 'match_pokemon_kos' ? `match_id = '${id(PRIVATE + 6)}'`
        : t === 'auto_draft_opt_ins' ? `draft_id = '${id(PRIVATE)}'` : `league_id = '${id(PRIVATE + 5)}'`
      expect([t, await count(db, `SELECT 1 FROM ${t} WHERE ${left}`)]).toEqual([t, 0])
    }
  })
})

describe('069 deleting a league that has a claim', () => {
  const remove = async (source: PGlite) => {
    const db = await copy(source)
    await db.exec(`INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, status)
      VALUES ('${id(PRIVATE + 5)}', '${id(PRIVATE + 1)}', '25', 'pikachu', 'completed')`)
    await as(db, 'host', `DELETE FROM leagues WHERE id = '${id(PRIVATE + 5)}'`)
    return count(db, 'SELECT 1 FROM waiver_claims')
  }
  it('was refused before, and takes its claims along now', async () => {
    await expect(remove(before)).rejects.toThrow(/foreign key/)
    expect(await remove(after)).toBe(0)
  })
})

describe('069 custom formats', () => {
  const sees = async (db: PGlite, user: string | null, base: number) => (await as(db, user, `SELECT 1 FROM custom_formats WHERE id = '${id(base + 20)}'`)).rows.length
  const create = (db: PGlite, user: string | null, owner: string) =>
    as(db, user, `INSERT INTO custom_formats (name, created_by_user_id, pokemon_pricing) VALUES ('New', '${owner}', '{}') RETURNING id`)

  it('before: anyone read a private pool and created one under another name', async () => {
    expect(await sees(before, null, PRIVATE)).toBe(1)
    expect((await create(await copy(before), 'stranger', 'host')).rows).toHaveLength(1)
  })

  it('is read by its creator and by whoever can view a draft that uses it', async () => {
    for (const user of ['host', 'coach', 'rival']) expect([user, await sees(after, user, PRIVATE)]).toEqual([user, 1])
    for (const user of [null, 'stranger']) expect([user, await sees(after, user, PRIVATE), await sees(after, user, PUBLIC)]).toEqual([user, 0, 1])
  })

  it('a public format is read by all until it is deleted', async () => {
    const db = await copy(after)
    await db.exec(`INSERT INTO custom_formats (id, name, created_by_user_id, is_public, pokemon_pricing) VALUES ('${id(9)}', 'Open', 'host', true, '{}')`)
    const rows = async () => (await as(db, null, `SELECT 1 FROM custom_formats WHERE id = '${id(9)}'`)).rows.length
    expect(await rows()).toBe(1)
    await db.exec(`UPDATE custom_formats SET deleted_at = now() WHERE id = '${id(9)}'`)
    expect(await rows()).toBe(0)
  })

  it('is created under the own id only, and read back in the same statement', async () => {
    const db = await copy(after)
    expect((await create(db, 'new-host', 'new-host')).rows).toHaveLength(1)
    await expect(create(db, 'stranger', 'host')).rejects.toThrow(/row-level security/)
    await expect(create(db, null, 'host')).rejects.toThrow(/row-level security/)
  })

  it('answers a list of 300 formats quickly', async () => {
    const db = await copy(after)
    await db.exec(`INSERT INTO custom_formats (name, created_by_user_id, pokemon_pricing) SELECT 'F' || g, 'x', '{}' FROM generate_series(1, 300) g`)
    const start = performance.now()
    expect((await as(db, 'coach', 'SELECT id FROM custom_formats')).rows).toHaveLength(2)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('069 profiles', () => {
  const PRIVATE_COLUMNS = ['is_admin', 'email', 'preferences', 'stats', 'is_verified', 'total_drafts_created', 'total_drafts_participated']

  it('before: everyone read the private columns', async () => {
    expect((await as(before, null, `SELECT is_admin, email FROM user_profiles WHERE user_id = 'coach'`)).rows).toEqual([{ is_admin: true, email: 'c@example.com' }])
  })

  it.each([null, 'stranger', 'coach'])('%s selects public columns only', async user => {
    for (const c of PRIVATE_COLUMNS) await expect(as(after, user, `SELECT ${c} FROM user_profiles`)).rejects.toThrow(/permission denied/)
    expect((await as(after, user, `SELECT user_id, username, display_name, avatar_url, bio, nationality, favorite_pokemon, twitter_profile, twitch_channel
      FROM user_profiles WHERE user_id = 'coach'`)).rows).toMatchObject([{ display_name: 'Coach', bio: 'hi' }])
  })

  it('get_my_profile returns the own row in full, and nothing to anyone else', async () => {
    expect((await as(after, 'coach', 'SELECT * FROM get_my_profile()')).rows).toMatchObject([{ user_id: 'coach', is_admin: true, preferences: { privacy: {} } }])
    expect((await as(after, 'stranger', 'SELECT * FROM get_my_profile()')).rows).toEqual([])
    await expect(as(after, null, 'SELECT * FROM get_my_profile()')).rejects.toThrow(/permission denied/)
  })

  it('the settings page can still insert and update the own row', async () => {
    const db = await copy(after)
    await as(db, 'new', `INSERT INTO user_profiles (user_id, display_name, username) VALUES ('new', 'New', 'new')`)
    await as(db, 'new', `UPDATE user_profiles SET preferences = '{"a":1}', bio = 'x' WHERE user_id = 'new'`)
    await as(db, 'new', `UPDATE user_profiles SET bio = 'x' WHERE user_id = 'coach'`)
    expect((await db.query(`SELECT bio, preferences FROM user_profiles WHERE user_id IN ('coach', 'new') ORDER BY user_id`)).rows)
      .toEqual([{ bio: 'hi', preferences: { privacy: {} } }, { bio: 'x', preferences: { a: 1 } }])
  })
})

describe('069 auto-draft', () => {
  const optIns = async (db: PGlite, user: string | null) => (await as<{ participant_id: string }>(db, user, `SELECT participant_id FROM auto_draft_opt_ins WHERE draft_id = '${id(PRIVATE)}'`)).rows.map(r => r.participant_id)

  it('before: a rival read the flag', async () => {
    expect((await as(before, 'rival', `SELECT 1 FROM participants WHERE auto_draft AND draft_id = '${id(PRIVATE)}'`)).rows).toHaveLength(1)
  })

  it('moves a saved opt-in where only its owner reads it', async () => {
    expect(await optIns(after, 'coach')).toEqual([id(PRIVATE + 11)])
    for (const user of ['rival', 'host', 'stranger']) expect([user, await optIns(after, user)]).toEqual([user, []])
    await expect(optIns(after, null)).rejects.toThrow(/permission denied/)
    expect(await count(after, 'SELECT 1 FROM participants WHERE auto_draft')).toBe(0)
    expect(await count(after, `SELECT 1 FROM pg_publication_tables WHERE tablename = 'auto_draft_opt_ins'`)).toBe(0)
  })

  it('set_auto_draft switches the own opt-in and leaves the participants row alone', async () => {
    const db = await copy(after)
    const set = async (user: string, on: boolean) => (await as<{ r: boolean }>(db, user, `SELECT set_auto_draft('${id(PRIVATE)}', ${on}) r`)).rows[0].r
    expect([await set('rival', true), await set('rival', true), await optIns(db, 'rival')]).toEqual([true, true, [id(PRIVATE + 12)]])
    expect([await set('coach', false), await optIns(db, 'coach'), await optIns(db, 'rival')]).toEqual([true, [], [id(PRIVATE + 12)]])
    expect(await set('stranger', true)).toBe(false)
    expect(await count(db, 'SELECT 1 FROM participants WHERE auto_draft')).toBe(0)
  })
})

describe('069 match results', () => {
  const MATCH = id(PRIVATE + 6), A = id(PRIVATE + 1)
  type Sub = Record<string, unknown>
  const sub = (winners: string[] | null, extra: Sub = {}): Sub =>
    ({ homeScore: 4, awayScore: 2, winnerTeamId: A, ...(winners && { report: { games: winners.map(winner => ({ winner })) } }), ...extra })
  const both = async (source: PGlite, home: Sub, away: Sub) => {
    const db = await copy(source)
    const send = async (user: string, side: string, s: Sub) =>
      (await as<{ r: { status: string } }>(db, user, `SELECT confirm_match_side('${MATCH}', '${side}', $1::jsonb) r`, [JSON.stringify(s)])).rows[0].r.status
    expect(await send('coach', 'home', home)).toBe('pending')
    return send('rival', 'away', away)
  }
  const TWO_NIL = sub(['home', 'home']), TWO_ONE = sub(['home', 'away', 'home'])

  it('before: a 2-0 and a 2-1 with the same KO totals confirmed each other', async () => {
    expect(await both(before, TWO_NIL, TWO_ONE)).toBe('confirmed')
  })

  it.each([
    ['different games', TWO_NIL, TWO_ONE, 'disputed'],
    ['the same games', TWO_ONE, sub(['away', 'home', 'home']), 'confirmed'],
    ['games on one side only', TWO_NIL, sub(null), 'confirmed'],
    ['an empty game list', TWO_NIL, sub([]), 'confirmed'],
    ['a report against a typed series', TWO_NIL, sub(null, { series: [2, 1] }), 'disputed'],
    ['a malformed report', TWO_NIL, sub(null, { report: 'x' }), 'confirmed'],
  ])('%s: %#', async (_, home, away, status) => {
    expect(await both(after, home, away)).toBe(status)
  })

  it('refuses a result based on an older one of its side, and nothing else', async () => {
    const db = await copy(after), T1 = '2027-01-02T10:00:00.000Z', T2 = '2027-01-02T10:00:01.000Z'
    const send = (side: string, extra: Sub) => as(db, side === 'home' ? 'coach' : 'rival', `SELECT confirm_match_side('${MATCH}', '${side}', $1::jsonb) r`, [JSON.stringify(sub(null, extra))])
    const saved = async () => (await db.query<{ at: string }>(`SELECT notes::jsonb #>> '{submissions,home,submittedAt}' AS "at" FROM matches WHERE id = '${MATCH}'`)).rows[0].at
    await send('home', { submittedAt: T1, basedOn: null })
    await expect(send('home', { submittedAt: T2, basedOn: null })).rejects.toMatchObject({ code: 'PT409' }) // the other tab
    expect(await saved()).toBe(T1)
    await send('home', { submittedAt: T2, basedOn: T1 })
    expect(await saved()).toBe(T2)
    await send('home', {}) // a client without the key: the last one counts
    expect(await saved()).toBeNull()
    await expect(send('home', { basedOn: T2 })).rejects.toMatchObject({ code: 'PT409' })
    await send('home', { basedOn: 'unknown' })
    await send('away', { basedOn: null, homeScore: 9 }) // the other side's result does not matter
  })
})

it('069 refuses a knockout result without a winner, sent or approved', async () => {
  const db = await copy(after), level = JSON.stringify({ homeScore: 1, awayScore: 1, winnerTeamId: null }), id = `(SELECT id FROM matches WHERE league_id = (SELECT id FROM leagues LIMIT 1) LIMIT 1)`
  await db.exec(`UPDATE leagues SET league_type = 'knockout';
    UPDATE matches SET status = 'scheduled', notes = '{"submissions":{"home":${level}}}'`)
  const { rows: [{ owner, boss }] } = await db.query<{ owner: string; boss: string }>(`
    SELECT t.owner_id owner, COALESCE(l.settings->>'commissionerId', d.host_id) boss
      FROM matches m JOIN leagues l ON l.id = m.league_id JOIN drafts d ON d.id = l.draft_id JOIN teams t ON t.id = m.away_team_id WHERE m.id = ${id}`)
  await expect(as(db, owner, `SELECT confirm_match_side(${id}, 'away', '${level}')`)).rejects.toThrow('needs a winner')
  await expect(as(db, boss, `SELECT approve_match_result(${id}, 'home')`)).rejects.toThrow('needs a winner')
})

describe('069 commissioner of a league that names none', () => {
  /** What the host may do in the league seeded at `base`. */
  const powers = async (source: PGlite, user: string, base: number) => {
    const n = (k: number) => id(base + k)
    const can = async (sql: string) => {
      let allowed = false
      await source.transaction(async tx => {
        await tx.exec(`UPDATE matches SET notes = '{"submissions":{"home":{"homeScore":1,"awayScore":0,"winnerTeamId":"${n(1)}"}}}' WHERE id = '${n(6)}'`)
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: 'authenticated' })])
        await tx.exec('SET LOCAL ROLE authenticated')
        allowed = await tx.query(sql).then(r => r.rows.length > 0, () => false)
        await tx.rollback()
      })
      return allowed
    }
    const sent = `'{"homeScore":1,"awayScore":0,"winnerTeamId":"${n(1)}"}'::jsonb`
    const out: boolean[] = []
    for (const sql of [
      `UPDATE match_pokemon_kos SET ko_count = 2 WHERE id = '${n(8)}' RETURNING id`,
      `DELETE FROM match_pokemon_kos WHERE id = '${n(8)}' RETURNING id`,
      `UPDATE team_pokemon_status SET status = 'dead' WHERE league_id = '${n(5)}' RETURNING id`,
      `UPDATE league_teams SET team_id = team_id WHERE league_id = '${n(5)}' RETURNING id`,
      `DELETE FROM matches WHERE id = '${n(6)}' RETURNING id`,
      `SELECT approve_match_result('${n(6)}', 'home')`,
      `SELECT confirm_match_side('${n(6)}', 'away', ${sent})`,
      `SELECT submit_match_side('${n(6)}', 'away', ${sent})`,
    ]) out.push(await can(sql))
    return out
  }
  const ALL = Array(8).fill(true), NONE = Array(8).fill(false)

  it('before: the host could do none of it', async () => {
    expect(await powers(before, 'host', PRIVATE)).toEqual(NONE)
  })

  it('the host can, a stranger cannot, and a named commissioner replaces the host', async () => {
    expect(await powers(after, 'host', PRIVATE)).toEqual(ALL)
    expect(await powers(after, 'stranger', PRIVATE)).toEqual(NONE)
    expect(await powers(after, 'named', PUBLIC)).toEqual(ALL)
    expect(await powers(after, 'host', PUBLIC)).toEqual(NONE)
  })

  it('no policy or function tests the setting alone any more', async () => {
    const { rows } = await after.query<{ n: string }>(`
      SELECT tablename || '.' || policyname n FROM pg_policies WHERE schemaname = 'public'
        AND COALESCE(qual, '') || COALESCE(with_check, '') ~ 'commissionerId' AND COALESCE(qual, '') || COALESCE(with_check, '') !~ 'host_id'
      UNION ALL SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~ 'commissionerId' AND prosrc !~ 'host_id'`)
    expect(rows).toEqual([])
  })
})
