// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'

/** 072 on the level production has (067), and with 069 before or after it. */
const FILE = '20270103130000_pokemon_record_recount.sql'
const M068 = '20261231130000_private_draft_visibility.sql', M069 = '20270101120000_history_and_private_columns.sql'
const DRAFT = id(1), A = id(11), B = id(12), C = id(13), LEAGUE = id(21), KO = id(22), CONF_B = id(23)
const [GARCHOMP, PIKACHU, SNORLAX] = [id(31), id(32), id(33)] // on A, B and C

const match = (db: PGlite, n: number, home: string, away: string, league = LEAGUE) => db.query(
  `INSERT INTO matches (id, league_id, week_number, match_number, home_team_id, away_team_id) VALUES ($1, $2, $3, 1, $4, $5)`, [id(n), league, n, home, away])
/** As the app before 072 left it: the match and its game row; `counted` adds the increments. */
async function oldResult(db: PGlite, n: number, winner: string | null, at: string, counted: string[] = []) {
  await db.query(`UPDATE matches SET status = 'completed', winner_team_id = $2, completed_at = $3 WHERE id = $1`, [id(n), winner, at])
  await db.query(`INSERT INTO match_games (match_id, game_number, winner_team_id, created_at) VALUES ($1, 1, $2, $3)`, [id(n), winner, at])
  for (const pick of counted) {
    await db.query(`SELECT increment_pokemon_match_stats($1, (SELECT team_id = $2 FROM picks WHERE id = $1))`, [pick, winner])
  }
}

async function seed(db: PGlite) {
  await db.exec(`SET session_replication_role = replica;
    INSERT INTO drafts (id, name, host_id, format, status, room_code, is_public, settings, budget_per_team) VALUES ('${DRAFT}', 'D', 'host', 'snake', 'completed', 'r1', true, '{}', 100);
    INSERT INTO teams (id, draft_id, name, owner_id, draft_order, budget_remaining) VALUES
      ('${A}', '${DRAFT}', 'A', 'coach', 1, 50), ('${B}', '${DRAFT}', 'B', 'rival', 2, 50), ('${C}', '${DRAFT}', 'C', 'third', 3, 50);
    INSERT INTO picks (id, draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round) VALUES
      ('${GARCHOMP}', '${DRAFT}', '${A}', '445', 'garchomp', 10, 1, 1), ('${PIKACHU}', '${DRAFT}', '${B}', '25', 'pikachu', 5, 2, 1),
      ('${SNORLAX}', '${DRAFT}', '${C}', '143', 'snorlax', 5, 3, 1);
    INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES ('${LEAGUE}', '${DRAFT}', 'L', 'single', 9, '{"commissionerId":"boss"}');
    INSERT INTO league_teams (league_id, team_id) SELECT '${LEAGUE}', id FROM teams;
    INSERT INTO team_pokemon_status (league_id, team_id, pick_id, pokemon_id, pokemon_name) SELECT '${LEAGUE}', team_id, id, pokemon_id, pokemon_name FROM picks;
    SET session_replication_role = origin;`)
}

let before: PGlite, after: PGlite
beforeAll(async () => {
  before = await replayMigrations('20261231120000')
  await seed(before)
  after = await before.clone() as PGlite
  await after.exec(migration(FILE))
  await match(after, 1, A, B)
}, 180_000)

const copy = (db: PGlite) => db.clone() as Promise<PGlite>
const record = async (db: PGlite, pick = GARCHOMP, league = LEAGUE) => {
  const { rows } = await db.query<{ r: string }>(`SELECT matches_played || '-' || matches_won AS r FROM team_pokemon_status WHERE pick_id = $1 AND league_id = $2`, [pick, league])
  return rows[0]?.r
}
const both = async (db: PGlite) => [await record(db), await record(db, PIKACHU)]
/** The commissioner's direct write, as writeDirectResult sends it. */
const result = (db: PGlite, status: string, winner: string | null, n = 1) => as(db, 'boss',
  `UPDATE matches SET status = $2, winner_team_id = $3, completed_at = CASE WHEN $2 = 'completed' THEN now() END WHERE id = $1 RETURNING id`, [id(n), status, winner])

describe('072 the record follows the result', () => {
  it('before: a corrected winner kept the old wins, and a second save counted twice', async () => {
    const db = await copy(before)
    await match(db, 1, A, B)
    await oldResult(db, 1, A, '2026-12-01', [GARCHOMP, PIKACHU])
    await result(db, 'completed', B)
    expect(await both(db)).toEqual(['1-1', '1-0'])
    await as(db, 'coach', `SELECT increment_pokemon_match_stats('${GARCHOMP}', true)`)
    expect(await record(db)).toBe('2-2')
  })

  it('winner to winner, to draw, back, reopened, cancelled and completed again', async () => {
    const db = await copy(after)
    const steps: [string, string | null, string[]][] = [
      ['in_progress', null, ['0-0', '0-0']],
      ['completed', A, ['1-1', '1-0']],
      ['completed', A, ['1-1', '1-0']], // saved twice
      ['completed', B, ['1-0', '1-1']],
      ['completed', null, ['1-0', '1-0']],
      ['completed', A, ['1-1', '1-0']],
      ['scheduled', null, ['0-0', '0-0']],
      ['cancelled', null, ['0-0', '0-0']],
      ['completed', B, ['1-0', '1-1']],
    ]
    for (const [status, winner, expected] of steps) {
      expect((await result(db, status, winner)).rows).toHaveLength(1)
      expect([status, winner, await both(db)]).toEqual([status, winner, expected])
    }
    expect(await record(db, SNORLAX)).toBe('0-0')
    await as(db, 'boss', `DELETE FROM matches WHERE id = '${id(1)}'`)
    expect(await both(db)).toEqual(['0-0', '0-0'])
  })

  it('older app code that still calls the counter adds nothing', async () => {
    const db = await copy(after)
    await result(db, 'completed', A)
    await as(db, 'boss', `SELECT increment_pokemon_match_stats('${GARCHOMP}', true)`)
    expect(await both(db)).toEqual(['1-1', '1-0'])
  })

  it('counts a result both coaches confirm, and one the commissioner approves', async () => {
    const sub = (winner: string) => JSON.stringify({ homeScore: 2, awayScore: 0, winnerTeamId: winner })
    const db = await copy(after)
    await as(db, 'coach', `SELECT confirm_match_side($1, 'home', $2)`, [id(1), sub(A)])
    expect(await both(db)).toEqual(['0-0', '0-0'])
    const approved = await copy(db)
    await as(db, 'rival', `SELECT confirm_match_side($1, 'away', $2)`, [id(1), sub(A)])
    expect(await both(db)).toEqual(['1-1', '1-0'])
    await as(approved, 'boss', `SELECT approve_match_result($1, 'home')`, [id(1)])
    expect(await both(approved)).toEqual(['1-1', '1-0'])
  })

  it('a traded Pokemon keeps the match of its old team, also when that result changes or is reopened', async () => {
    const db = await copy(after)
    await result(db, 'completed', A)
    await db.exec(`UPDATE picks SET team_id = '${B}' WHERE id = '${GARCHOMP}'`)
    await result(db, 'completed', B)
    expect(await record(db)).toBe('1-0')
    await result(db, 'scheduled', null)
    await result(db, 'completed', A)
    expect(await record(db)).toBe('1-1')
    await match(db, 2, B, C)
    await result(db, 'completed', B, 2)
    expect(await record(db)).toBe('2-2')
  })

  it('a dropped Pokemon is corrected too (069), in either order of 069 and 072', async () => {
    const late = await copy(after)
    const early = await copy(before)
    for (const db of [late, early]) for (const f of [M068, M069]) await db.exec(migration(f))
    await early.exec(migration(FILE))
    await match(early, 1, A, B)
    for (const db of [late, early]) {
      await result(db, 'completed', A)
      await db.exec(`INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, status)
        VALUES ('${LEAGUE}', '${A}', '1', 'bulbasaur', '${GARCHOMP}', 'completed'); DELETE FROM picks WHERE id = '${GARCHOMP}';`)
      await result(db, 'completed', B)
      expect((await db.query(`SELECT matches_played, matches_won FROM team_pokemon_status WHERE dropped_pick_id = '${GARCHOMP}'`)).rows)
        .toEqual([{ matches_played: 1, matches_won: 0 }])
    }
  })

  it('a knockout and the season count apart; a cross-conference match counts for both conferences', async () => {
    const db = await copy(after)
    await db.exec(`SET session_replication_role = replica;
      INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES
        ('${KO}', '${DRAFT}', 'K', 'knockout', 1, '{"commissionerId":"boss"}'), ('${CONF_B}', '${DRAFT}', 'B', 'split_conference_b', 9, '{"commissionerId":"boss"}');
      UPDATE leagues SET league_type = 'split_conference_a' WHERE id = '${LEAGUE}';
      UPDATE league_teams SET league_id = '${CONF_B}' WHERE team_id = '${B}';
      UPDATE team_pokemon_status SET league_id = '${CONF_B}' WHERE pick_id = '${PIKACHU}';
      INSERT INTO league_teams (league_id, team_id) SELECT '${KO}', id FROM teams;
      INSERT INTO team_pokemon_status (league_id, team_id, pick_id, pokemon_id, pokemon_name) SELECT '${KO}', team_id, id, pokemon_id, pokemon_name FROM picks;
      SET session_replication_role = origin;`)
    await result(db, 'completed', B)
    expect([await record(db), await record(db, PIKACHU, CONF_B), await record(db, PIKACHU, KO), await record(db, GARCHOMP, KO)]).toEqual(['1-0', '1-1', '0-0', '0-0'])
    await match(db, 2, A, B, KO)
    await result(db, 'completed', A, 2)
    expect([await record(db), await record(db, PIKACHU, CONF_B), await record(db, PIKACHU, KO), await record(db, GARCHOMP, KO)]).toEqual(['1-0', '1-1', '1-0', '1-1'])
  })

  it('a Pokemon claimed mid-season gets its row with its first match, in the league of its team', async () => {
    const claim = (db: PGlite, n: number, team: string) => db.exec(`INSERT INTO picks (id, draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round)
      VALUES ('${id(n)}', '${DRAFT}', '${team}', '${n}', 'claimed${n}', 1, ${n}, 1)`)
    const db = await copy(after)
    await claim(db, 41, A); await claim(db, 42, B)
    await result(db, 'completed', A)
    expect([await record(db, id(41)), await record(db, id(42)), ...await both(db)]).toEqual(['1-1', '1-0', '1-1', '1-0'])
    await result(db, 'completed', B)
    expect([await record(db, id(41)), await record(db, id(42))]).toEqual(['1-0', '1-1'])
    expect((await db.query(`SELECT team_id, league_id, pokemon_id, pokemon_name, status, total_kos FROM team_pokemon_status WHERE pick_id = '${id(41)}'`)).rows)
      .toEqual([{ team_id: A, league_id: LEAGUE, pokemon_id: '41', pokemon_name: 'claimed41', status: 'alive', total_kos: 0 }])

    const split = await copy(after)
    await claim(split, 42, B)
    await split.exec(`SET session_replication_role = replica;
      INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES
        ('${KO}', '${DRAFT}', 'K', 'knockout', 1, '{}'), ('${CONF_B}', '${DRAFT}', 'B', 'split_conference_b', 9, '{"commissionerId":"boss"}');
      UPDATE leagues SET league_type = 'split_conference_a' WHERE id = '${LEAGUE}';
      UPDATE league_teams SET league_id = '${CONF_B}' WHERE team_id = '${B}';
      INSERT INTO league_teams (league_id, team_id) VALUES ('${KO}', '${B}');
      SET session_replication_role = origin;`)
    await result(split, 'completed', B)
    expect((await split.query(`SELECT league_id, matches_played, matches_won FROM team_pokemon_status WHERE pick_id = '${id(42)}'`)).rows)
      .toEqual([{ league_id: CONF_B, matches_played: 1, matches_won: 1 }])
  })

  it('an error while counting never stops the result, and leaves nothing half counted', async () => {
    const db = await copy(after)
    await db.exec(`ALTER TABLE team_pokemon_status ADD CONSTRAINT broken CHECK (pokemon_name <> 'pikachu' OR matches_played = 0)`)
    expect((await result(db, 'completed', A)).rows).toHaveLength(1)
    expect((await db.query(`SELECT status, winner_team_id FROM matches WHERE id = '${id(1)}'`)).rows).toEqual([{ status: 'completed', winner_team_id: A }])
    expect(await both(db)).toEqual(['0-0', '0-0'])
    await db.exec(`ALTER TABLE team_pokemon_status DROP CONSTRAINT broken`)
    const note = await copy(db)
    await as(note, 'boss', `UPDATE matches SET notes = '{}' WHERE id = '${id(1)}'`) // any later save heals it
    expect(await both(note)).toEqual(['1-1', '1-0'])
    await result(db, 'completed', B)
    expect(await both(db)).toEqual(['1-0', '1-1'])
  })

  it('a league, a team and a draft can still be deleted', async () => {
    for (const sql of [`DELETE FROM leagues WHERE id = '${LEAGUE}'`, `DELETE FROM drafts WHERE id = '${DRAFT}'`, `DELETE FROM picks WHERE id = '${GARCHOMP}'`]) {
      const db = await copy(after)
      await result(db, 'completed', A)
      await db.exec(sql)
      expect(await record(db)).toBeUndefined()
    }
  })
})

describe('072 results from before', () => {
  it('changes no number, and never counts an old match, corrected, reopened or deleted', async () => {
    const db = await copy(before)
    await match(db, 1, A, B); await match(db, 2, A, B); await match(db, 3, A, B)
    await oldResult(db, 1, A, '2026-12-01', [GARCHOMP, GARCHOMP, PIKACHU]) // the win counted twice
    await oldResult(db, 2, B, '2026-12-08') // the loss never
    await db.exec(migration(FILE))
    await result(db, 'completed', A, 3) // a new match counts
    await db.exec(migration(FILE)) // idempotent: match 3 does not become an old one
    expect(await both(db)).toEqual(['3-3', '2-0'])
    for (const [status, winner] of [['completed', B], ['completed', null], ['scheduled', null], ['completed', A]] as const) {
      await result(db, status, winner)
      expect([status, winner, await both(db)]).toEqual([status, winner, ['3-3', '2-0']])
    }
    await db.exec(`DELETE FROM matches WHERE id = '${id(1)}'`)
    expect(await both(db)).toEqual(['3-3', '2-0'])
    await result(db, 'completed', B, 3)
    expect(await both(db)).toEqual(['3-2', '2-1'])
  })

  it('does not shut readers of the matches out while it runs', async () => {
    const db = await copy(before)
    await db.exec('BEGIN')
    await db.exec(migration(FILE))
    const { rows } = await db.query(`SELECT DISTINCT mode FROM pg_locks WHERE relation = 'matches'::regclass AND mode LIKE '%Exclusive%' AND mode <> 'RowExclusiveLock'`)
    expect(rows).toEqual([{ mode: 'ShareRowExclusiveLock' }])
    await db.exec('ROLLBACK')
  })
})

describe('072 who updates team_pokemon_status', () => {
  const dead = (db: PGlite, user: string | null, pick = PIKACHU, matchId = id(1)) => as(db, user,
    `UPDATE team_pokemon_status SET status = 'dead', death_match_id = $2, death_date = now() WHERE pick_id = $1 AND league_id = '${LEAGUE}' RETURNING id`, [pick, matchId])
  const faint = (db: PGlite, user: string, isDeath: boolean) => as(db, user,
    `INSERT INTO match_pokemon_kos (match_id, game_number, pick_id, pokemon_id, pokemon_name, team_id, ko_count, is_death) VALUES ($1, 1, $2, '25', 'pikachu', $3, 1, $4)`, [id(1), PIKACHU, B, isDeath])

  it('before: a coach of another match wrote any number', async () => {
    const db = await copy(before)
    expect((await as(db, 'third', `UPDATE team_pokemon_status SET matches_won = 99 WHERE pick_id = '${GARCHOMP}' RETURNING id`)).rows).toHaveLength(1)
  })

  it('a coach of the match marks a recorded death, and nobody else does', async () => {
    for (const level of ['067', '069 after']) {
      const db = await copy(after)
      if (level !== '067') for (const f of [M068, M069]) await db.exec(migration(f)) // 069 creates the loose policy again
      await faint(db, 'coach', false)
      expect((await dead(db, 'coach')).rows).toHaveLength(0) // a faint is no death
      await faint(db, 'coach', true)
      for (const user of ['third', 'stranger', null]) expect([level, user, (await dead(db, user)).rows.length]).toEqual([level, user, 0])
      expect((await dead(db, 'coach', GARCHOMP)).rows).toHaveLength(0)
      await match(db, 5, B, C)
      await expect(dead(db, 'coach', PIKACHU, id(5))).rejects.toThrow(/row-level security/)
      expect((await dead(db, 'coach')).rows).toHaveLength(1)
      expect((await dead(db, 'rival')).rows).toHaveLength(1)
      await expect(as(db, 'coach', `UPDATE team_pokemon_status SET status = 'alive' WHERE pick_id = '${PIKACHU}'`)).rejects.toThrow(/row-level security/)
      expect((await as(db, 'boss', `UPDATE team_pokemon_status SET status = 'alive' WHERE pick_id = '${PIKACHU}' RETURNING id`)).rows).toHaveLength(1)
    }
  })

  it('no client writes the counters, not even the commissioner, and the ledger is closed', async () => {
    const db = await copy(after)
    await faint(db, 'coach', true)
    for (const [user, set] of [['boss', 'matches_won = 9'], ['boss', 'matches_played = 7'], ['coach', `status = 'dead', death_match_id = '${id(1)}', total_kos = 9`]]) {
      await expect(as(db, user, `UPDATE team_pokemon_status SET ${set} WHERE pick_id = '${PIKACHU}'`)).rejects.toThrow('Only the death mark')
    }
    for (const sql of ['SELECT 1 FROM pokemon_match_results', 'DELETE FROM pokemon_match_results_old', 'DELETE FROM pokemon_match_results']) await expect(as(db, 'boss', sql)).rejects.toThrow(/permission denied/)
  })

  it('a new league still gets its rows with the upsert the app sends', async () => {
    const db = await copy(after)
    await db.exec(`DELETE FROM team_pokemon_status`)
    await as(db, 'boss', `INSERT INTO team_pokemon_status (pick_id, pokemon_id, pokemon_name, team_id, league_id, status, total_kos, matches_played, matches_won)
      VALUES ('${GARCHOMP}', '445', 'garchomp', '${A}', '${LEAGUE}', 'alive', 0, 0, 0)
      ON CONFLICT (pick_id, league_id) DO UPDATE SET pokemon_id = EXCLUDED.pokemon_id, pokemon_name = EXCLUDED.pokemon_name, team_id = EXCLUDED.team_id,
        status = EXCLUDED.status, total_kos = EXCLUDED.total_kos, matches_played = EXCLUDED.matches_played, matches_won = EXCLUDED.matches_won`)
    expect(await record(db)).toBe('0-0')
  })
})
