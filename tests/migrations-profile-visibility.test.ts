// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'

/** Runs 071 on 067 (production on 2027-01-01) and on 070, and reads profiles and seasons as each kind of visitor. */
const FILE = '20270103120000_profile_visibility.sql'
const chose = (v: unknown) => JSON.stringify({ notifications: { turnAlerts: false }, privacy: { profileVisibility: v, showOnlineStatus: true } })
/** Every one of them owns a team in the league, next to `mate`. */
const PLAYERS: Record<string, string | null> = {
  open: chose('public'), league: chose('league_only'), secret: chose('private'),
  unset: null, empty: '{}', noChoice: '{"privacy":{"showOnlineStatus":true}}',
  typo: chose('Private '), number: chose(1), nothing: chose(null), badPrivacy: '{"privacy":"private"}', badAll: '"private"',
}
const PUBLIC = ['empty', 'noChoice', 'open', 'unset']

async function seed(db: PGlite) {
  const names = Object.keys(PLAYERS)
  await db.exec('SET session_replication_role = replica; DELETE FROM user_profiles') // an old migration adds one
  for (const [n, p] of Object.entries(PLAYERS)) {
    await db.query(`INSERT INTO user_profiles (user_id, display_name, username, bio, preferences) VALUES ($1, $1, $1, 'hi', $2::jsonb)`, [n, p])
  }
  await db.exec(`
    INSERT INTO user_profiles (user_id, display_name, preferences) VALUES ('host', 'host', '${chose('league_only')}'), ('watched', 'watched', '${chose('league_only')}');
    INSERT INTO drafts (id, name, host_id, format, status, room_code, is_public, settings, deleted_at, deleted_by) VALUES
      ('${id(1)}', 'D', 'host', 'snake', 'completed', 'r1', true, '{}', NULL, NULL),
      ('${id(2)}', 'Gone', 'host', 'snake', 'completed', 'r2', true, '{}', now(), 'host');
    INSERT INTO teams (id, draft_id, name, owner_id, draft_order, budget_remaining) VALUES
      ${[...names, 'mate', 'rowless'].map((n, i) => `('${id(100 + i)}', '${id(1)}', '${n}', '${n}', ${i + 1}, 10)`).join(',')},
      ('${id(200)}', '${id(2)}', 'x', 'former', 1, 10), ('${id(201)}', '${id(2)}', 'y', 'league', 2, 10);
    INSERT INTO participants (draft_id, user_id, display_name, team_id) VALUES
      ('${id(1)}', 'spectator', 'S', NULL), ('${id(1)}', 'watched', 'W', NULL), ('${id(1)}', 'coowner', 'C', '${id(100)}');
    INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES ('${id(5)}', '${id(1)}', 'L', 'single', 1, '{}');
    INSERT INTO league_teams (league_id, team_id) SELECT '${id(5)}', id FROM teams WHERE draft_id = '${id(1)}';
    INSERT INTO standings (league_id, team_id, wins) SELECT '${id(5)}', id, 3 FROM teams WHERE draft_id = '${id(1)}' ON CONFLICT DO NOTHING;
    SET session_replication_role = origin;`)
}

const profiles = async (db: PGlite, user: string | null) =>
  (await as<{ user_id: string }>(db, user, 'SELECT user_id FROM user_profiles ORDER BY user_id COLLATE "C"')).rows.map(r => r.user_id)
const seasons = async (db: PGlite, user: string | null) =>
  (await as<{ user_id: string }>(db, user, 'SELECT user_id FROM user_league_history ORDER BY user_id COLLATE "C"')).rows.map(r => r.user_id)
const sorted = (...names: string[]) => names.sort()

describe.each([['067', '20261231120000'], ['070', '20270102120000']])('071 on %s', (_, base) => {
  let before: PGlite, db: PGlite
  beforeAll(async () => {
    before = await replayMigrations(base)
    await seed(before)
    db = await before.clone() as PGlite
    await db.exec(migration(FILE))
    await db.exec(migration(FILE)) // idempotent
  }, 120_000)

  it('before: a private profile and its seasons were open to all', async () => {
    expect(await profiles(before, null)).toContain('secret')
    expect(await seasons(before, null)).toContain('secret')
  })

  // A spectator of a public draft can be anyone; `former` shares only a deleted draft with `league`.
  it.each([['signed out', null], ['a stranger', 'stranger'], ['a spectator', 'spectator'], ['a mate of a deleted draft', 'former']])(
    '%s sees public profiles and seasons only', async (_, user) => {
      expect(await profiles(db, user)).toEqual(PUBLIC)
      expect(await seasons(db, user)).toEqual(PUBLIC)
    })

  it.each(['mate', 'coowner'])('%s, who shares the draft, also sees league only, never private or a spectator', async user => {
    expect(await profiles(db, user)).toEqual(sorted(...PUBLIC, 'league', 'host'))
    expect(await seasons(db, user)).toEqual(sorted(...PUBLIC, 'league', ...(user === 'mate' ? ['mate'] : [])))
  })

  it('the host sees league only profiles without a team', async () => {
    expect(await profiles(db, 'host')).toEqual(sorted(...PUBLIC, 'league', 'host'))
  })

  it.each(['secret', 'typo', 'nothing', 'rowless'])('%s still reads the own row and seasons', async user => {
    expect(await profiles(db, user)).toEqual(sorted(...PUBLIC, 'league', 'host', ...(user === 'rowless' ? [] : [user])))
    expect((await as(db, user, `SELECT wins FROM user_league_history WHERE user_id = '${user}'`)).rows).toEqual([{ wins: 3 }])
  })

  it('a hidden profile answers like one that does not exist', async () => {
    for (const name of ['secret', 'nobody']) {
      expect((await as(db, 'mate', `SELECT display_name FROM user_profiles WHERE user_id = '${name}'`)).rows).toEqual([])
      expect((await as(db, 'mate', `SELECT * FROM user_league_history WHERE user_id = '${name}'`)).rows).toEqual([])
    }
  })

  it('names in rooms, team lists and standings do not change', async () => {
    for (const sql of ['SELECT owner_id, name FROM teams ORDER BY id', 'SELECT user_id, display_name FROM participants ORDER BY user_id', 'SELECT team_id, wins FROM standings ORDER BY team_id']) {
      const was = (await as(before, null, sql)).rows
      expect(was.length).toBeGreaterThan(0)
      expect((await as(db, null, sql)).rows).toEqual(was)
    }
  })

  it('tells each account its own setting', async () => {
    const mine = async (user: string) => (await as<{ v: string }>(db, user, 'SELECT get_profile_visibility() v')).rows[0].v
    for (const [user, v] of [['open', 'public'], ['unset', 'public'], ['rowless', 'public'], ['league', 'league_only'], ['secret', 'private'], ['typo', 'private']]) expect([user, await mine(user)]).toEqual([user, v])
    for (const call of ['get_profile_visibility()', `set_profile_visibility('public')`, 'my_draft_mates()']) {
      await expect(as(db, null, `SELECT ${call}`)).rejects.toThrow(/permission denied/)
    }
  })

  it('changes the setting at once, for the caller only, and keeps the other preferences', async () => {
    const copy = await db.clone() as PGlite
    const prefs = async (user: string) => (await copy.query<{ preferences: unknown }>('SELECT preferences FROM user_profiles WHERE user_id = $1', [user])).rows[0].preferences
    await as(copy, 'open', `SELECT set_profile_visibility('private')`)
    expect(await profiles(copy, 'mate')).not.toContain('open')
    expect(await prefs('open')).toEqual(JSON.parse(chose('private')))
    for (const user of ['unset', 'badPrivacy', 'badAll']) {
      await as(copy, user, `SELECT set_profile_visibility('league_only')`)
      expect(await prefs(user)).toEqual({ privacy: { profileVisibility: 'league_only' } })
    }
    expect(await prefs('league')).toEqual(JSON.parse(chose('league_only')))
    for (const v of [`'friends'`, 'NULL']) await expect(as(copy, 'open', `SELECT set_profile_visibility(${v})`)).rejects.toThrow('Unknown profile visibility')
    await expect(as(copy, 'rowless', `SELECT set_profile_visibility('private')`)).rejects.toThrow('Profile not found')
  })

  it('a hidden owner can still save the profile, and the first row can be hidden from the start', async () => {
    const copy = await db.clone() as PGlite
    await as(copy, 'secret', `UPDATE user_profiles SET bio = 'new' WHERE user_id = 'secret'`)
    await as(copy, 'mate', `UPDATE user_profiles SET bio = 'hacked' WHERE user_id = 'league'`)
    await as(copy, 'rowless', `INSERT INTO user_profiles (user_id, display_name, preferences) VALUES ('rowless', 'R', '${chose('private')}')`)
    expect((await copy.query(`SELECT user_id, bio FROM user_profiles WHERE user_id IN ('secret', 'league') ORDER BY 1`)).rows).toEqual([{ user_id: 'league', bio: 'hi' }, { user_id: 'secret', bio: 'new' }])
    expect(await profiles(copy, 'mate')).not.toContain('rowless')
  })

  it('asks for the draft mates once per statement, not once per row', async () => {
    const copy = await db.clone() as PGlite
    await copy.exec(`INSERT INTO user_profiles (user_id, display_name, preferences) SELECT 'u' || g, 'u', '${chose('league_only')}' FROM generate_series(1, 3000) g; ANALYZE user_profiles;`)
    const plan = (await as<Record<string, string>>(copy, 'mate', 'EXPLAIN (ANALYZE, TIMING OFF) SELECT user_id FROM user_profiles')).rows.map(r => r['QUERY PLAN']).join('\n')
    expect(plan).toMatch(/hashed SubPlan/)
    expect(plan.match(/SubPlan[\s\S]*loops=(\d+)/)?.[1]).toBe('1')
  })
})
