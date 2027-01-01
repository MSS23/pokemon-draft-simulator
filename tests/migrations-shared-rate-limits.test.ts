// @vitest-environment node
import { beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, migration, replayMigrations } from './db/replay'

/** 073: the limit every server instance shares. */
const FILE = '20270103140000_shared_rate_limits.sql'
const key = (n: number) => n.toString(16).padStart(64, '0')
let db: PGlite

beforeAll(async () => {
  db = await replayMigrations('20270102120000')
  for (let run = 0; run < 2; run++) await db.exec(migration(FILE)) // idempotent
}, 180_000)
beforeEach(async () => { await db.exec('RESET ROLE; TRUNCATE rate_limit_hits') })

const hit = async (k: string, limit = 3, seconds = 60) => {
  await db.exec('SET ROLE service_role')
  const { rows } = await db.query<{ allowed: boolean; retry_after: number }>('SELECT * FROM hit_rate_limit($1, $2, $3)', [k, limit, seconds])
  await db.exec('RESET ROLE')
  return rows[0]
}
const age = (interval: string) => db.query(`UPDATE rate_limit_hits SET expires_at = expires_at - $1::interval`, [interval])
const rows = async () => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM rate_limit_hits')).rows[0].n

it('allows the limit, then refuses with the time left; refused calls do not extend it', async () => {
  for (let i = 0; i < 3; i++) expect(await hit(key(1))).toEqual({ allowed: true, retry_after: 0 })
  expect(await hit(key(1))).toMatchObject({ allowed: false, retry_after: 60 })
  await age('45 seconds')
  const late = await hit(key(1))
  expect(late.allowed).toBe(false)
  expect(late.retry_after).toBeGreaterThan(0)
  expect(late.retry_after).toBeLessThanOrEqual(15)
  expect((await hit(key(2))).allowed).toBe(true)
})

it('starts again after the window', async () => {
  for (let i = 0; i < 4; i++) await hit(key(1))
  await age('61 seconds')
  for (let i = 0; i < 3; i++) expect((await hit(key(1))).allowed).toBe(true)
  expect((await hit(key(1))).allowed).toBe(false)
})

it('removes expired rows as it goes and keeps live ones', async () => {
  for (let i = 0; i < 25; i++) await hit(key(i))
  await age('2 minutes')
  for (let i = 100; i < 103; i++) await hit(key(i))
  expect(await rows()).toBe(3)
})

it('stores hashes only', async () => {
  await expect(hit('ip:203.0.113.7')).rejects.toThrow(/check constraint/)
  await db.exec('RESET ROLE')
})

it.each([[null], ['coach']])('is closed to clients (%s)', async user => {
  await expect(as(db, user, 'SELECT * FROM hit_rate_limit($1, 1, 1)', [key(1)])).rejects.toThrow(/permission denied/)
  await expect(as(db, user, 'SELECT * FROM rate_limit_hits')).rejects.toThrow(/permission denied/)
})
