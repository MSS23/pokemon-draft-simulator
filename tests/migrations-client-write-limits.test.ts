// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'

/** 070 on the level production has (067) and after 069: what a signed-in account can write past the app. */
const FILE = '20270102120000_client_write_limits.sql'
const LEAGUE = id(901), OTHER_LEAGUE = id(902), MATCH = id(903)

async function seed(db: PGlite) {
  await db.exec('SET session_replication_role = replica')
  for (const [draft, host] of [[id(1), 'host'], [id(2), 'victim']]) {
    await db.query(`INSERT INTO drafts (id, name, host_id, format, status, room_code) VALUES ($1, 'D', $2, 'snake', 'completed', $3)`, [draft, host, `room-${host}`])
  }
  for (const [team, draft, owner] of [[11, 1, 'host'], [12, 1, 'coach'], [21, 2, 'victim']] as const) {
    await db.query('INSERT INTO teams (id, draft_id, name, owner_id, draft_order) VALUES ($1, $2, $3, $4, $5)', [id(team), id(draft), `T${team}`, owner, team])
  }
  for (const [league, draft, who] of [[LEAGUE, 1, 'host'], [OTHER_LEAGUE, 2, 'victim']] as const) {
    await db.query(`INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES ($1, $2, 'L', 'single', 3, $3)`, [league, id(draft), { commissionerId: who }])
  }
  await db.query(`INSERT INTO user_profiles (user_id, display_name) VALUES ('coach', 'Coach')`)
  await db.exec('SET session_replication_role = origin')
}

const levels: Record<string, PGlite> = {}
beforeAll(async () => {
  levels.before = await replayMigrations('20261231120000')
  await seed(levels.before)
  levels.after067 = await levels.before.clone() as PGlite
  levels.after069 = await levels.before.clone() as PGlite
  for (const f of ['20261231130000_private_draft_visibility.sql', '20270101120000_history_and_private_columns.sql']) await levels.after069.exec(migration(f))
  for (const level of ['after067', 'after069']) for (let run = 0; run < 2; run++) await levels[level].exec(migration(FILE)) // idempotent
}, 180_000)

const junk = (db: PGlite) => as(db, 'coach', `INSERT INTO spectator_events (draft_id, spectator_id, event_type) VALUES ($1, 'coach', 'x')`, [id(2)])
const addTeam = (db: PGlite, team: number) => as(db, 'host', 'INSERT INTO league_teams (league_id, team_id) VALUES ($1, $2)', [LEAGUE, id(team)])
const addMatch = (db: PGlite, away: number) => as(db, 'host',
  'INSERT INTO matches (id, league_id, week_number, match_number, home_team_id, away_team_id) VALUES ($1, $2, 1, 1, $3, $4)', [MATCH, LEAGUE, id(11), id(away)])

it('before: junk rows and a foreign team were accepted', async () => {
  const db = await levels.before.clone() as PGlite
  await junk(db)
  await addTeam(db, 21)
})

describe.each(['after067', 'after069'])('%s', level => {
  const open = async () => await levels[level].clone() as PGlite

  it('refuses direct writes to tables only the server writes', async () => {
    const db = await open()
    await expect(junk(db)).rejects.toThrow(/permission denied/)
    await expect(as(db, 'coach', `INSERT INTO custom_formats (name, created_by_user_id, created_by_display_name, pokemon_pricing) VALUES ('F', 'coach', 'C', '{}')`)).rejects.toThrow(/permission denied/)
  })

  it('bounds names and JSON, and keeps what the app sends', async () => {
    const db = await open()
    const rename = (name: string) => as(db, 'coach', 'UPDATE teams SET name = $1 WHERE id = $2', [name, id(12)])
    await rename('x'.repeat(64))
    await expect(rename('x'.repeat(20_000))).rejects.toThrow(/teams_text_limits/)
    const profile = (column: string, value: unknown) => as(db, 'coach', `UPDATE user_profiles SET ${column} = $1 WHERE user_id = 'coach'`, [value])
    await profile('preferences', { theme: 'dark' })
    await expect(profile('display_name', 'x'.repeat(20_000))).rejects.toThrow(/user_profiles_text_limits/)
    await expect(profile('preferences', { a: 'x'.repeat(30_000) })).rejects.toThrow(/user_profiles_text_limits/)
  })

  it('a league takes teams of its own draft only, added or moved later', async () => {
    const db = await open()
    await addTeam(db, 11)
    await addTeam(db, 12)
    await expect(addTeam(db, 21)).rejects.toThrow(/not in this league/)
    await expect(addMatch(db, 21)).rejects.toThrow(/not in this league/)
    await addMatch(db, 12)
    await as(db, 'host', `UPDATE matches SET week_number = 2, winner_team_id = $2 WHERE id = $1`, [MATCH, id(12)])
    await expect(as(db, 'host', 'UPDATE matches SET winner_team_id = $2 WHERE id = $1', [MATCH, id(21)])).rejects.toThrow(/matches_winner_played/)
    await expect(as(db, 'host', 'UPDATE matches SET away_team_id = $1 WHERE id = $2', [id(21), MATCH])).rejects.toThrow(/not in this league/)
    await expect(as(db, 'host', 'UPDATE league_teams SET team_id = $1 WHERE team_id = $2', [id(21), id(12)])).rejects.toThrow(/not in this league/)
  })
})
