/**
 * Server side of online 1v1 rooms (/api/pb/rooms/*): service-role table
 * access, seat tokens, request parsing and the compare-and-set write. The
 * rules themselves are the shared engine; nothing here decides a turn.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/room-utils'
import { PB_NAME_MAX, PB_TOKEN_HEADER } from './catalog'
import type { Seat, SeriesState } from './engine'

const COLUMNS = 'code,state,version,seat0_token_hash,seat1_token_hash,expires_at'
const MAX_BODY = 2048

export interface RoomRow {
  code: string
  state: SeriesState
  version: number
  seat0_token_hash: string
  seat1_token_hash: string | null
  expires_at: string
}

export interface RoomView {
  code: string
  version: number
  state: SeriesState
  /** The caller's seat, from their token; null for anyone else. */
  seat: Seat | null
  /** Which seats are claimed. */
  seats: [boolean, boolean]
  expiresAt: string
}

export const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
export const fail = (error: string, status: number, extra: object = {}) => reply({ error, ...extra }, status)

/** Any thrown error (no service key, table not migrated yet, database down) is "rooms unavailable". */
export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (error) {
    console.error('[pb] rooms unavailable:', error)
    return fail('rooms_unavailable', 503)
  }
}

// The generated Database type has no pb_rooms; rows are typed by RoomRow.
export const roomsDb = (): SupabaseClient => createServiceRoleClient() as unknown as SupabaseClient

export const newToken = (): string => randomBytes(24).toString('base64url')
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
export const newSeed = (): number => randomBytes(4).readUInt32LE(0)

export function seatFor(row: RoomRow, request: Request): Seat | null {
  const token = request.headers.get(PB_TOKEN_HEADER)
  if (!token || token.length > 128) return null
  const hash = hashToken(token)
  return hash === row.seat0_token_hash ? 0 : hash === row.seat1_token_hash ? 1 : null
}

export const roomView = (row: RoomRow, seat: Seat | null): RoomView => ({
  code: row.code, version: row.version, state: row.state, seat, seats: [true, !!row.seat1_token_hash], expiresAt: row.expires_at,
})

/** 1-24 visible characters; control characters are dropped. */
export const playerName = z.string().max(200)
  .transform((s) => s.replace(/\p{Cc}/gu, '').trim())
  .pipe(z.string().min(1).max(PB_NAME_MAX))

export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T | Response> {
  const raw = await request.text()
  if (raw.length > MAX_BODY) return fail('too_large', 413)
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return fail('invalid_request', 400)
  }
  const parsed = schema.safeParse(json)
  return parsed.success ? parsed.data : fail('invalid_request', 400)
}

export async function insertRoom(db: SupabaseClient, row: Omit<RoomRow, 'version' | 'expires_at' | 'seat1_token_hash'>) {
  return db.from('pb_rooms').insert(row).select(COLUMNS).maybeSingle<RoomRow>()
}

/** The live room, or the 404 / 410 response to send. */
export async function loadRoom(db: SupabaseClient, rawCode: string): Promise<RoomRow | Response> {
  const code = normalizeRoomCode(rawCode)
  if (!isValidRoomCode(code)) return fail('room_not_found', 404)
  const { data, error } = await db.from('pb_rooms').select(COLUMNS).eq('code', code).maybeSingle<RoomRow>()
  if (error) throw error
  if (!data) return fail('room_not_found', 404)
  if (Date.parse(data.expires_at) <= Date.now()) return fail('room_expired', 410)
  return data
}

/** Write only if nobody wrote since `row` was read; null when another write won. */
export async function casUpdate(db: SupabaseClient, row: RoomRow, patch: Partial<Pick<RoomRow, 'state' | 'seat1_token_hash'>>): Promise<RoomRow | null> {
  const { data, error } = await db.from('pb_rooms')
    .update({ ...patch, version: row.version + 1, updated_at: new Date().toISOString() })
    .eq('code', row.code)
    .eq('version', row.version)
    .select(COLUMNS)
    .maybeSingle<RoomRow>()
  if (error) throw error
  return data
}
