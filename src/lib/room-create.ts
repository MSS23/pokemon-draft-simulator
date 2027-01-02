import { createHmac, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { generateRoomCode } from '@/lib/room-utils'

/** Without an attempt token (a tab opened before there were any), the same setup again within this time is a retry. */
const RETRY_WINDOW_MS = 2 * 60_000
/**
 * A room still unfinished after this long belongs to a request that died, and the host gets a new one. Both create
 * routes have `maxDuration = 30`, so no request is still running then; the rest is for a statement it left behind.
 */
const ABANDONED_MS = 40_000
/** How long a copy of a request waits for the room before it answers "still being created". */
const WAIT_MS = 20_000

interface RoomRow { id: string; created_at: string; status: string; deleted_at: string | null }
type DbError = { message?: string; code?: string } | null

/** The browser's token for one attempt to create a room (src/lib/create-attempt.ts). */
export const ATTEMPT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** One create request and its retries. `key` is stored in `settings.createKey`; `hasToken` = a retry is known for sure, however late. */
export interface CreateRequest { key: string; hasToken: boolean }

/**
 * Names the request by its body, with its attempt token when it has one: a retry must ask for exactly the same room,
 * password included. Keyed (HMAC), because settings are readable in the room and nobody may test passwords against it.
 */
export const createRequest = (userId: string, attempt: string | null | undefined, body: unknown): CreateRequest => ({
  key: createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(JSON.stringify(attempt ? [userId, attempt, body] : [userId, body])).digest('hex'),
  hasToken: !!attempt,
})

/** For a request that cannot know yet whether its room gets finished. Sent again with the same token, it finds out. */
export const stillCreating = () => NextResponse.json(
  { error: 'Your room is still being created. Wait a few seconds, then try again.', pending: true },
  { status: 503, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' } },
)

/** How a route recognises a finished room: the columns to read, and the answer for it, or null without the row the route writes last. */
export interface Finished<Row, Made> { columns: string; answer: (room: Row & RoomRow) => Made | null }

/**
 * Whether the database certainly refused the statement. Anything else (network, timeout, 5xx, a lost connection) may
 * still be running or saved. Only after a refused last insert may a route roll its room back: otherwise a copy of the
 * request may already have answered with the finished room.
 */
export function wasRejected(error: DbError): boolean {
  const code = error?.code ?? ''
  if (/^PGRST/.test(code)) return /^PGRST[1-9]\d\d$/.test(code) // PGRST0xx: no or a lost connection
  return /^(?=.*\d)[0-9A-Z]{5}$/.test(code) && !/^(08|57P|58|XX|40003)/.test(code) // SQLSTATE, without the connection and server failures
}

/** Whether this room is finished after all, when the last insert may have been saved without an answer. */
export async function readFinished<Row, Made>(db: SupabaseClient<Database>, id: string, finished: Finished<Row, Made>): Promise<{ made: Made | null } | { error: DbError }> {
  const { data, error } = await db.from('drafts').select(`id, created_at, status, deleted_at, ${finished.columns}`).eq('id', id).limit(1)
  if (error) return { error }
  const room = (data as unknown as (Row & RoomRow)[] | null)?.[0]
  return { made: room ? finished.answer(room) : null }
}

/** Keyed with the secret: `createKey` can be read in the room, and nobody may work out the id of a later private room from it. */
function roomId(createKey: string, previousId = ''): string {
  const hex = createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(`${createKey}:${previousId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Inserts the draft row under a free room code (stored in lower case, returned in upper case), once per create request.
 * The browser may send a request again because it lost the answer, or twice at the same moment. Copies in flight
 * together work out the same row id, so the primary key lets one insert through; the others wait for that room and
 * answer with it (`made`), or say after a while that it is still being created (`pending`).
 */
export async function createRoomOnce<Row, Made>(
  db: SupabaseClient<Database>,
  request: CreateRequest,
  draft: Omit<Database['public']['Tables']['drafts']['Insert'], 'room_code'> & { host_id: string },
  finished: Finished<Row, Made>,
): Promise<{ room: { id: string; roomCode: string } } | { made: Made } | { pending: true } | { error: DbError }> {
  const giveUp = Date.now() + WAIT_MS
  let inserts = 0
  for (;;) {
    const { data, error: readError } = await db
      .from('drafts')
      .select(`id, created_at, status, deleted_at, ${finished.columns}`)
      .eq('host_id', draft.host_id)
      .eq('settings->>createKey', request.key)
      .order('created_at', { ascending: false })
      .limit(5)
    if (readError) return { error: readError }
    // Generated types lack the relations of drafts (same cast as the join route).
    const rooms = (data ?? []) as unknown as (Row & RoomRow)[]
    const age = (room: RoomRow) => Date.now() - Date.parse(room.created_at)
    const mine = rooms.filter((room) => !room.deleted_at && room.status !== 'deleted' && (request.hasToken || (room.status === 'setup' && age(room) < RETRY_WINDOW_MS)))
    for (const room of mine) {
      const made = finished.answer(room)
      if (made !== null) return { made }
    }
    if (mine.some((room) => age(room) < ABANDONED_MS)) {
      if (Date.now() >= giveUp) return { pending: true }
      await new Promise((resolve) => setTimeout(resolve, 300))
      continue
    }

    inserts += 1
    // The last try takes any id, in case the computed one belongs to a row this read cannot find.
    const id = inserts < 5 ? roomId(request.key, rooms[0]?.id) : randomUUID()
    const roomCode = generateRoomCode()
    const room_code = roomCode.toLowerCase()
    const { data: saved, error } = await db.from('drafts').insert({ ...draft, id, room_code }).select('id').single()
    if (saved) return { room: { id: (saved as { id: string }).id, roomCode } }
    if (error?.code !== '23505') {
      // A timed-out insert may have been saved: remove it, or the host keeps an unfinished room. With the code,
      // because a copy of this request may have made the room with this id.
      await db.from('drafts').delete().eq('id', id).eq('room_code', room_code)
      return { error }
    }
    if (inserts === 5) return { error }
  }
}
