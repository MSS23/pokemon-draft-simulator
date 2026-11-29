import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

/**
 * Runs the real drafts_server_turn_clock trigger in an in-memory Postgres
 * (PGlite, nothing persisted) and replays the writes pauseDraft/unpauseDraft
 * send. A mocked supabase write cannot see the trigger rewrite the value.
 */
const migration = (f: string) =>
  readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', f), 'utf8')

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE TABLE _migrations (name text, description text, rollback_sql text);
  CREATE TABLE drafts (id int PRIMARY KEY, status text, turn_started_at timestamptz, settings jsonb);
`

async function setup(files: string[]) {
  const db = new PGlite()
  await db.exec(SCHEMA)
  for (const f of files) await db.exec(migration(f))
  await db.exec(`INSERT INTO drafts VALUES (1, 'active', now(), '{"timeLimit":120}')`)
  // Seed "30 s into the turn" past the trigger, which would force NOW().
  await db.exec(`
    ALTER TABLE drafts DISABLE TRIGGER drafts_server_turn_clock;
    UPDATE drafts SET turn_started_at = now() - interval '30 seconds';
    ALTER TABLE drafts ENABLE TRIGGER drafts_server_turn_clock;
  `)
  return db
}

// Same shape as the client writes in src/lib/draft-lifecycle-service.ts.
const pause = (db: PGlite, clientRemaining: number) =>
  db.query(`UPDATE drafts SET status = 'paused', settings = $1 WHERE id = 1 AND status = 'active'`,
    [JSON.stringify({ timeLimit: 120, pausedRemainingSeconds: clientRemaining })])
const resume = (db: PGlite, clientTurnStartedAt: string) =>
  db.query(`UPDATE drafts SET status = 'active', turn_started_at = $1, settings = '{"timeLimit":120}' WHERE id = 1 AND status = 'paused'`,
    [clientTurnStartedAt])

const state = async (db: PGlite) => (await db.query<{ remaining: number; elapsed: number; settings: Record<string, unknown> }>(
  `SELECT 120 - extract(epoch FROM now() - turn_started_at)::float8 AS remaining,
          extract(epoch FROM now() - turn_started_at)::float8 AS elapsed, settings FROM drafts WHERE id = 1`)).rows[0]

describe('drafts_server_turn_clock pause/resume (053, L3)', () => {
  let db: PGlite
  beforeEach(async () => {
    db = await setup(['20261124150700_server_turn_clock.sql', '20261129120200_pause_resume_turn_clock.sql'])
  })

  it('stores the database-computed seconds left on pause, ignoring the client value', async () => {
    await pause(db, 7)
    expect((await state(db)).settings).toEqual({ timeLimit: 120, pausedRemainingSeconds: 90 })
  })

  it('resume keeps the 90 s that were left instead of restoring 120 s', async () => {
    await pause(db, 90)
    await resume(db, new Date().toISOString())
    const s = await state(db)
    expect(Math.round(s.remaining)).toBe(90)
    expect(s.settings).toEqual({ timeLimit: 120 })
  })

  it('other turn_started_at writes still use NOW()', async () => {
    await db.query(`UPDATE drafts SET turn_started_at = '2000-01-01' WHERE id = 1`)
    expect(Math.round((await state(db)).elapsed)).toBe(0)
  })

  it('a pause that clears turn_started_at resets the turn (auction stall)', async () => {
    await db.query(`UPDATE drafts SET status = 'paused', turn_started_at = NULL WHERE id = 1`)
    expect((await state(db)).settings).toEqual({ timeLimit: 120 })
    await resume(db, new Date().toISOString())
    expect(Math.round((await state(db)).remaining)).toBe(120)
  })

  it('detects the bug: with only 043 installed, resume restarts the clock', async () => {
    const old = await setup(['20261124150700_server_turn_clock.sql'])
    await pause(old, 90)
    await resume(old, new Date(Date.now() - 30_000).toISOString())
    expect(Math.round((await state(old)).remaining)).toBe(120)
  })
})
