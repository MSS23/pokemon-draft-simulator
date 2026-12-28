// @vitest-environment node
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as create } from '@/app/api/pb/rooms/create/route'
import { GET as getRoom } from '@/app/api/pb/rooms/[code]/route'
import { POST as join } from '@/app/api/pb/rooms/[code]/join/route'
import { POST as act } from '@/app/api/pb/rooms/[code]/action/route'

type Row = Record<string, unknown> & { code: string; version: number; expires_at: string }

/** In-memory stand-in for the pb_rooms table, covering the query shapes the routes use. */
const table = new Map<string, Row>()
let dbError: object | null = null
let serviceKey = true

function query() {
  let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
  let payload: Record<string, unknown> = {}
  const filters: Array<(row: Row) => boolean> = []
  const run = async () => {
    if (dbError) return { data: null, error: dbError }
    const match = [...table.values()].filter((row) => filters.every((f) => f(row)))
    if (op === 'insert') {
      const code = payload.code as string
      if (table.has(code)) return { data: null, error: { code: '23505' } }
      const row = { version: 0, seat1_token_hash: null, expires_at: new Date(Date.now() + 48 * 3600e3).toISOString(), ...payload, code } as Row
      table.set(code, row)
      return { data: structuredClone(row), error: null }
    }
    if (op === 'delete') {
      for (const row of match) table.delete(row.code)
      return { data: null, error: null }
    }
    if (op === 'update') {
      if (!match[0]) return { data: null, error: null }
      Object.assign(match[0], structuredClone(payload))
    }
    return { data: match[0] ? structuredClone(match[0]) : null, error: null }
  }
  const q = {
    select: () => q,
    insert: (p: Record<string, unknown>) => { op = 'insert'; payload = p; return q },
    update: (p: Record<string, unknown>) => { op = 'update'; payload = p; return q },
    delete: () => { op = 'delete'; return q },
    eq: (k: string, v: unknown) => { filters.push((row) => row[k] === v); return q },
    lt: (k: string, v: string) => { filters.push((row) => String(row[k]) < v); return q },
    maybeSingle: run,
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => run().then(resolve, reject),
  }
  return q
}

vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => {
    if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY missing')
    return { from: () => query() }
  },
}))
const POOL = Array.from({ length: 40 }, (_, i) => String(i + 1))
vi.mock('@/lib/server-format-pool', () => ({ getServerFormatPool: async () => ({ ids: POOL, entries: [] }) }))

const json = (body: unknown, token?: string) => ({
  method: 'POST',
  body: typeof body === 'string' ? body : JSON.stringify(body),
  headers: token ? { 'x-pb-token': token } : undefined,
})
const params = (code: string) => ({ params: Promise.resolve({ code }) })
const url = (path: string) => `https://draftpokemon.test/api/pb/rooms/${path}`

const newRoom = (body: object = { name: 'Kai', formatId: 'vgc-reg-md', bestOf: 3, mode: 'fearless' }) =>
  create(new Request(url('create'), json(body)))
const joinRoom = (code: string, name: string, token?: string) => join(new Request(url(`${code}/join`), json({ name }, token)), params(code))
const read = (code: string, token?: string) =>
  getRoom(new Request(url(code), { headers: token ? { 'x-pb-token': token } : undefined }), params(code))
const send = (code: string, token: string, version: number, action: object) =>
  act(new Request(url(`${code}/action`), json({ version, action }, token)), params(code))

/** A room with both seats taken; `first`/`second` are the tokens of the seat on the clock and the other. */
async function readyRoom() {
  const host = await (await newRoom()).json()
  const guest = await (await joinRoom(host.code, 'Ash')).json()
  const tokens = [host.token as string, guest.token as string]
  const firstSeat = guest.state.games[0].firstSeat as 0 | 1
  return { code: host.code as string, version: guest.version as number, first: tokens[firstSeat], second: tokens[1 - firstSeat], firstSeat }
}

beforeEach(() => {
  table.clear()
  dbError = null
  serviceKey = true
})

describe('create and join', () => {
  it('creates a room with a 6-character code and stores only the hash of the host token', async () => {
    const res = await newRoom()
    expect(res.status).toBe(201)
    const room = await res.json()
    expect(room.code).toMatch(/^[A-Z0-9]{6}$/)
    expect(room.seat).toBe(0)
    expect(room.seats).toEqual([true, false])
    expect(room.state.players).toEqual([{ name: 'Kai' }, { name: '' }])
    const stored = table.get(room.code)!
    expect(stored.seat0_token_hash).toBe(createHash('sha256').update(room.token).digest('hex'))
    expect(JSON.stringify(stored)).not.toContain(room.token)
  })

  it('rejects bad names, non-VGC formats, extra fields and oversized bodies before touching the table', async () => {
    const base = { name: 'Kai', formatId: 'vgc-reg-md', bestOf: 3, mode: 'fearless' }
    for (const body of [{ ...base, name: '   ' }, { ...base, name: 'x'.repeat(25) }, { ...base, formatId: 'gen9-ou' },
      { ...base, bestOf: 2 }, { ...base, seat: 1 }]) {
      expect((await newRoom(body)).status).toBe(400)
    }
    expect((await newRoom({ ...base, name: 'x'.repeat(3000) })).status).toBe(413)
    expect(table.size).toBe(0)
  })

  it('lets one guest take seat 1 with a name, refuses a third, and gives each seat back on reconnect', async () => {
    const host = await (await newRoom()).json()
    const res = await joinRoom(host.code.toLowerCase(), 'Ash')
    expect(res.status).toBe(200)
    const guest = await res.json()
    expect(guest.seat).toBe(1)
    expect(guest.state.players).toEqual([{ name: 'Kai' }, { name: 'Ash' }])
    expect((await joinRoom(host.code, 'Gary')).status).toBe(409)

    const back = await (await joinRoom(host.code, 'Kai again', host.token)).json()
    expect(back.seat).toBe(0)
    expect(back.token).toBeUndefined()
    expect((await (await read(host.code, guest.token)).json()).seat).toBe(1)
    expect((await (await read(host.code)).json()).seat).toBeNull()
  })
})

describe('actions', () => {
  it('applies a legal ban for the seat on the clock and bumps the version', async () => {
    const { code, version, first, firstSeat } = await readyRoom()
    const res = await send(code, first, version, { type: 'ban', pokemonId: '7' })
    expect(res.status).toBe(200)
    const room = await res.json()
    expect(room.version).toBe(version + 1)
    expect(room.state.games[0].actions).toEqual([{ seat: firstSeat, kind: 'ban', pokemonId: '7' }])
  })

  it('takes the seat from the token: a bad token is 403, the other seat is out of turn, a body seat is refused', async () => {
    const { code, version, first, second } = await readyRoom()
    expect((await send(code, 'not-a-token', version, { type: 'ban', pokemonId: '7' })).status).toBe(403)
    const outOfTurn = await send(code, second, version, { type: 'ban', pokemonId: '7' })
    expect(outOfTurn.status).toBe(422)
    expect((await outOfTurn.json()).error).toBe('not_your_turn')
    expect((await send(code, first, version, { type: 'ban', pokemonId: '7', seat: 1 })).status).toBe(400)
    expect(table.get(code)!.version).toBe(version)
  })

  it('refuses Pokemon outside the regulation pool and anything before the opponent joins', async () => {
    const { code, version, first } = await readyRoom()
    const res = await send(code, first, version, { type: 'ban', pokemonId: '999' })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('illegal_pokemon')

    const solo = await (await newRoom()).json()
    const waiting = await send(solo.code, solo.token, solo.version, { type: 'ban', pokemonId: '7' })
    expect(waiting.status).toBe(409)
    expect((await waiting.json()).error).toBe('waiting_for_opponent')
  })

  it('rejects a stale version with the current room so the client can resync', async () => {
    const { code, version, first, second } = await readyRoom()
    expect((await send(code, first, version, { type: 'ban', pokemonId: '7' })).status).toBe(200)
    // The second seat is now on the clock but acts on the version it read before the first ban.
    const res = await send(code, second, version, { type: 'ban', pokemonId: '8' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toBe('stale_version')
    expect(body.room.version).toBe(version + 1)
    expect(table.get(code)!.version).toBe(version + 1)
  })
})

describe('availability and expiry', () => {
  it('answers 503 rooms_unavailable when the service key or the table is missing', async () => {
    serviceKey = false
    for (const res of [await newRoom(), await read('ABC123'), await joinRoom('ABC123', 'Ash')]) {
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'rooms_unavailable' })
    }
    serviceKey = true
    dbError = { code: 'PGRST205', message: "Could not find the table 'public.pb_rooms'" }
    expect((await newRoom()).status).toBe(503)
    expect((await read('ABC123')).status).toBe(503)
  })

  it('answers 410 for an expired room and 404 for an unknown or malformed code', async () => {
    const { code, version, first } = await readyRoom()
    table.get(code)!.expires_at = new Date(Date.now() - 1000).toISOString()
    expect((await read(code)).status).toBe(410)
    expect((await send(code, first, version, { type: 'ban', pokemonId: '7' })).status).toBe(410)
    expect((await read('ZZZZZZ')).status).toBe(404)
    expect((await read('bad code!')).status).toBe(404)
  })
})
