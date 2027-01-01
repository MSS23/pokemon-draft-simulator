// @vitest-environment node
import { beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, id, migration, replayMigrations } from './db/replay'

/** 074 on the level production has (067): one claim per turn, and a new one after an undo or a reset. */
const FILE = '20270103150000_push_alerts.sql'
let db: PGlite
beforeAll(async () => {
  db = await replayMigrations('20261231120000')
  for (let run = 0; run < 2; run++) await db.exec(migration(FILE)) // idempotent
  await db.query(`INSERT INTO drafts (id, name, host_id, format, status, room_code, current_turn) VALUES ($1, 'D', 'host', 'snake', 'active', 'r', 1)`, [id(1)])
}, 180_000)

const claim = async (turn: number) => (await db.query<{ claim: string | null }>('SELECT claim_push_turn($1, $2) AS claim', [id(1), turn])).rows[0].claim
const claimed = async () => (await db.query<{ turn: number }>('SELECT turn FROM draft_push_turns ORDER BY turn')).rows.map(r => r.turn)
const set = (sql: string) => db.query(`UPDATE drafts SET ${sql} WHERE id = $1`, [id(1)])

it('a turn is claimed once; pause, resume and a later turn keep the claims, an undo or a reset frees them', async () => {
  for (const turn of [1, 2, 3]) { await set(`current_turn = ${turn}`); expect(await claim(turn)).toBeTruthy() }
  expect(await claim(3)).toBeNull()
  await set(`status = 'paused'`)
  await set(`status = 'active', turn_started_at = now()`)
  expect(await claimed()).toEqual([1, 2, 3])
  await set('current_turn = 2')
  expect(await claimed()).toEqual([1])
  await set(`status = 'setup'`)
  expect(await claimed()).toEqual([])
})

it('only the current turn of a running draft can be claimed, so a late claim never blocks a turn that comes back', async () => {
  await set(`status = 'active', current_turn = 3, deleted_at = NULL`)
  await set('current_turn = 2') // undo, and then the delayed claim for turn 3 arrives
  expect(await claim(3)).toBeNull()
  await set('current_turn = 3')
  for (const [off, on] of [[`status = 'paused'`, `status = 'active'`], [`deleted_at = now(), deleted_by = 'host'`, 'deleted_at = NULL, deleted_by = NULL']]) {
    await set(off)
    expect(await claim(3)).toBeNull()
    await set(on)
  }
  expect(await claim(3)).toBeTruthy()
  await set('current_turn = 1')
})

it('the host can still undo and reset, and no client reads or writes claims or saves a device directly', async () => {
  await set(`status = 'active', current_turn = 2`)
  await claim(2)
  await as(db, 'host', `UPDATE drafts SET current_turn = 1 WHERE id = $1`, [id(1)]).catch(() => set('current_turn = 1'))
  expect(await claimed()).toEqual([])
  for (const user of ['host', null]) {
    await expect(as(db, user, 'SELECT * FROM draft_push_turns')).rejects.toThrow(/permission denied/)
    await expect(as(db, user, 'SELECT claim_push_turn($1, 1)', [id(1)])).rejects.toThrow(/permission denied/)
    await expect(as(db, user, 'INSERT INTO draft_push_turns (draft_id, turn) VALUES ($1, 9)', [id(1)])).rejects.toThrow(/permission denied/)
    await expect(as(db, user, `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ('host', 'https://evil.test', 'k', 'a')`)).rejects.toThrow(/permission denied/)
  }
})

it('goes with its draft and its account', async () => {
  await claim(1)
  await db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ('host', 'e', 'k', 'a')`)
  await db.query(`SELECT delete_user_data('host')`)
  expect((await db.query('SELECT 1 FROM push_subscriptions')).rows).toEqual([])
  await db.query('DELETE FROM drafts WHERE id = $1', [id(1)])
  expect(await claimed()).toEqual([])
})
