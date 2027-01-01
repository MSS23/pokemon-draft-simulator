// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'
import { seedDraft } from './db/seed-draft'

/** 075 only makes the reads of 068 and 069 cheaper: every visitor must read exactly the same rows before and after. */
const TABLES = [
  'drafts', 'teams', 'participants', 'picks', 'pokemon_tiers', 'auctions', 'draft_results', 'spectator_events', 'leagues', 'dropped_picks',
  'league_teams', 'matches', 'standings', 'trades', 'team_pokemon_status', 'weekly_summaries', 'weekly_highlights',
  'match_games', 'match_pokemon_kos', 'trade_approvals', 'draft_result_teams', 'user_league_history',
]
const PRIVATE = 1000, PUBLIC = 2000, DELETED = 3000, OTHERS = 4000
const VISITORS = [null, 'guest-1', 'stranger', 'host', 'coach', 'other', 'player', 'commish', 'elsewhere']

/** Everything the visitor can read, whole rows, with no filter of our own. */
async function readable(db: PGlite, user: string | null) {
  const seen: Record<string, unknown[]> = {}
  for (const t of TABLES) seen[t] = (await as(db, user, `SELECT to_jsonb(x)::text AS row FROM ${t} x ORDER BY 1`)).rows
  return seen
}

/** How often a statement calls can_view_draft. */
async function calls(db: PGlite, user: string | null, sql: string) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL track_functions = 'all'`)
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [user ? JSON.stringify({ sub: user }) : ''])
    await tx.exec(`SET LOCAL ROLE ${user ? 'authenticated' : 'anon'}`)
    const { rows } = await tx.query(sql)
    const stats = await tx.query<{ calls: number }>(`SELECT calls::int FROM pg_stat_xact_user_functions WHERE funcname = 'can_view_draft'`)
    return { rows: rows.length, calls: stats.rows[0]?.calls ?? 0 }
  })
}

let before: PGlite, after: PGlite
beforeAll(async () => {
  before = await replayMigrations('20270103150000')
  await seedDraft(before, PRIVATE, { isPublic: false })
  await seedDraft(before, PUBLIC, { isPublic: true })
  await seedDraft(before, DELETED, { isPublic: true, deleted: true })
  // A private draft of other people, in which nobody above has a part.
  await seedDraft(before, OTHERS, { isPublic: false })
  await before.exec(`SET session_replication_role = replica;
    UPDATE drafts SET host_id = 'elsewhere' WHERE id = '${id(OTHERS)}';
    UPDATE teams SET owner_id = 'elsewhere' WHERE draft_id = '${id(OTHERS)}';
    UPDATE participants SET user_id = 'elsewhere' WHERE draft_id = '${id(OTHERS)}';
    UPDATE leagues SET settings = '{}' WHERE draft_id = '${id(OTHERS)}';
    INSERT INTO dropped_picks (id, draft_id, team_id, pokemon_id, pokemon_name, cost) SELECT gen_random_uuid(), draft_id, team_id, '2', 'ivysaur', 1 FROM picks;
    SET session_replication_role = origin;`)
  after = await before.clone() as PGlite
  await after.exec(migration('20270104120000_hot_path_indexes.sql'))
  await after.exec(migration('20270104120000_hot_path_indexes.sql')) // idempotent
}, 120_000)

describe('075 hot path', () => {
  it.each(VISITORS)('%s reads exactly the rows they read before', async user => {
    const seen = await readable(after, user)
    expect(seen).toEqual(await readable(before, user))
    expect(seen.picks.length).toBe(user === null || user === 'guest-1' || user === 'stranger' ? 1 : user === 'elsewhere' ? 2 : 3)
    expect(seen.dropped_picks.length).toBe(seen.picks.length)
  })

  it('a member pays once per statement and not once per row', async () => {
    const db = await after.clone() as PGlite
    await db.exec(`INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost)
      SELECT '${id(PRIVATE)}', 'p' || g, 'p' || g, 1 FROM generate_series(1, 254) g`)
    const prices = `SELECT * FROM pokemon_tiers WHERE draft_id = '${id(PRIVATE)}'`
    for (const user of ['host', 'coach', 'player', 'commish']) expect(await calls(db, user, prices)).toEqual({ rows: 255, calls: 0 })
    expect(await calls(db, 'coach', `SELECT * FROM match_pokemon_kos WHERE match_id = '${id(PRIVATE + 6)}'`)).toEqual({ rows: 1, calls: 0 })
    // Everyone else is still judged row by row.
    expect((await calls(db, 'stranger', prices)).rows).toBe(0)
  })

  it('my_draft_ids answers for the caller only', async () => {
    const mine = async (user: string | null) => (await as<{ ids: string[] }>(after, user, 'SELECT my_draft_ids() AS ids')).rows[0].ids.sort()
    const theirs = [id(PRIVATE), id(PUBLIC), id(DELETED)]
    for (const user of ['host', 'coach', 'other', 'player', 'commish']) expect([user, await mine(user)]).toEqual([user, theirs])
    expect(await mine('elsewhere')).toEqual([id(OTHERS)])
    for (const user of [null, 'stranger']) expect(await mine(user)).toEqual([])
  })
})
