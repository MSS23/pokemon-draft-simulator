// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'
import { seedDraft as seed } from './db/seed-draft'

/** Runs 068 on the whole migration folder and reads a private, a public and a deleted draft as each kind of visitor. */
const FILE = '20261231130000_private_draft_visibility.sql'
const TABLES = [
  'teams', 'participants', 'picks', 'pokemon_tiers', 'auctions', 'draft_results', 'spectator_events', 'leagues',
  'league_teams', 'matches', 'standings', 'trades', 'team_pokemon_status', 'weekly_summaries', 'weekly_highlights',
  'match_games', 'match_pokemon_kos', 'trade_approvals', 'draft_result_teams',
] // bids has a policy too, but clients have no grant on it

const PRIVATE = 1000, PUBLIC = 2000, DELETED = 3000

/** Tables in which `user` sees at least one row of the draft seeded at `base`. */
async function visible(db: PGlite, user: string | null, base: number) {
  const seen: string[] = []
  const ids = (from: number) => `('${id(base + from)}')`
  const where: Record<string, string> = {
    draft_result_teams: `draft_result_id = ${ids(7)}`, trade_approvals: `trade_id = ${ids(8)}`,
    match_games: `match_id = ${ids(6)}`, match_pokemon_kos: `match_id = ${ids(6)}`,
  }
  for (const t of ['league_teams', 'matches', 'standings', 'trades', 'team_pokemon_status', 'weekly_summaries', 'weekly_highlights']) where[t] = `league_id = ${ids(5)}`
  for (const t of TABLES) {
    const { rows } = await as(db, user, `SELECT 1 FROM ${t} WHERE ${where[t] ?? `draft_id = ${ids(0)}`}`)
    if (rows.length) seen.push(t)
  }
  return seen
}

let before: PGlite, after: PGlite
beforeAll(async () => {
  before = await replayMigrations('20261231120000')
  await seed(before, PRIVATE, { isPublic: false })
  await seed(before, PUBLIC, { isPublic: true })
  await seed(before, DELETED, { isPublic: true, deleted: true })
  after = await before.clone() as PGlite
  await after.exec(migration(FILE))
  await after.exec(migration(FILE)) // idempotent
}, 120_000)

describe('068 private draft visibility', () => {
  it('before: anyone with the public key read a private draft', async () => {
    expect(await visible(before, null, PRIVATE)).toEqual(TABLES)
  })

  it.each([['signed out', null], ['a stranger', 'stranger']])('%s reads nothing of a private or deleted draft', async (_, user) => {
    expect(await visible(after, user, PRIVATE)).toEqual([])
    expect(await visible(after, user, DELETED)).toEqual([])
  })

  it.each([['signed out', null], ['a stranger', 'stranger'], ['a coach', 'coach']])('%s reads everything of a public draft', async (_, user) => {
    expect(await visible(after, user, PUBLIC)).toEqual(TABLES)
  })

  it.each(['host', 'coach', 'other', 'player', 'commish'])('%s reads everything of the private draft, deleted or not', async user => {
    expect(await visible(after, user, PRIVATE)).toEqual(TABLES)
    expect(await visible(after, user, DELETED)).toEqual(TABLES)
  })

  it('the draft row itself follows the same rule, but never when deleted', async () => {
    const rows = async (user: string | null, base: number) => (await as(after, user, `SELECT 1 FROM drafts WHERE id = '${id(base)}'`)).rows.length
    for (const user of ['host', 'coach', 'other', 'player', 'commish']) expect([user, await rows(user, PRIVATE), await rows(user, DELETED)]).toEqual([user, 1, 0])
    for (const user of [null, 'stranger']) expect([await rows(user, PRIVATE), await rows(user, DELETED), await rows(user, PUBLIC)]).toEqual([0, 0, 1])
  })

  it('leaves no SELECT policy on draft data open to all', async () => {
    const { rows } = await after.query<{ tablename: string }>(
      `SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd IN ('SELECT', 'ALL') AND qual = 'true' ORDER BY 1`)
    expect(rows.map(r => r.tablename)).toEqual(['custom_formats', 'user_profiles'])
  })

  it('closes the views built on these tables too', async () => {
    const { rows } = await after.query<{ v: string }>(
      `SELECT viewname v FROM pg_views WHERE schemaname = 'public'
        AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = ('public.' || viewname)::regclass AND 'security_invoker=true' = ANY (c.reloptions))`)
    const open = []
    for (const { v } of rows) if ((await as(after, null, `SELECT to_jsonb(x)::text j FROM ${v} x`)).rows.some(r => String(r.j).includes(id(PRIVATE)))) open.push(v)
    expect(open).toEqual([])
  })

  it('lets members keep writing: a host creates a league and reads it back in the same statement', async () => {
    const { rows } = await as(after, 'host', `INSERT INTO leagues (draft_id, name, league_type, total_weeks, settings)
      VALUES ('${id(PRIVATE)}', 'New', 'single', 1, '{"commissionerId":"host"}') RETURNING id`)
    expect(rows).toHaveLength(1)
  })

  it('answers a whole price list fast enough to page through', async () => {
    const db = await after.clone() as PGlite
    await db.exec(`INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost)
      SELECT '${id(PRIVATE)}', 'p' || g, 'p' || g, 1 FROM generate_series(1, 1300) g`)
    for (const user of ['commish', 'player']) {
      const start = performance.now()
      const { rows } = await as(db, user, `SELECT * FROM pokemon_tiers WHERE draft_id = '${id(PRIVATE)}'`)
      expect(rows).toHaveLength(1301)
      expect(performance.now() - start).toBeLessThan(2000)
    }
  })
})
