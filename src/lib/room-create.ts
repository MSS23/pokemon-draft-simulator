import { createHmac, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'
import { generateRoomCode } from '@/lib/room-utils'

/** A host who sends exactly the same setup again within this time gets the room the first request made. */
const RETRY_WINDOW_MS = 2 * 60_000
/** A room still unfinished after this long belongs to a request that died, and the host gets a new one. */
const FINISH_MS = 15_000

interface RoomRow { id: string; created_at: string; status: string; deleted_at: string | null }
type DbError = { message?: string; code?: string } | null

/**
 * Names one create request; stored in `settings.createKey`. Keyed (HMAC), because settings are readable in the
 * room and the body can hold the password.
 */
export const createRequestKey = (userId: string, body: unknown) =>
  createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(JSON.stringify([userId, body])).digest('hex')

/** Keyed with the secret: `createKey` can be read in the room, and nobody may work out the id of a later private room from it. */
function roomId(createKey: string, previousId = ''): string {
  const hex = createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(`${createKey}:${previousId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Inserts the draft row under a free room code (stored in lower case, returned in upper case), once per create request.
 * The browser may send a request again because it lost the answer, or twice at the same moment. Copies in flight
 * together work out the same row id, so the primary key lets one insert through; the others wait for that room and
 * answer with it (`made`). `finished` gives the answer for a room that has the row its route writes last, else null.
 * shortcut: a first request that needs over FINISH_MS still gets a second room next to it.
 */
export async function createRoomOnce<Row, Made>(
  db: SupabaseClient<Database>,
  createKey: string,
  draft: Omit<Database['public']['Tables']['drafts']['Insert'], 'room_code'> & { host_id: string },
  columns: string,
  finished: (room: Row & RoomRow) => Made | null,
): Promise<{ room: { id: string; roomCode: string } } | { made: Made } | { error: DbError }> {
  let inserts = 0
  for (;;) {
    const { data, error: readError } = await db
      .from('drafts')
      .select(`id, created_at, status, deleted_at, ${columns}`)
      .eq('host_id', draft.host_id)
      .eq('settings->>createKey', createKey)
      .order('created_at', { ascending: false })
      .limit(5)
    if (readError) return { error: readError }
    // Generated types lack the relations of drafts (same cast as the join route).
    const rooms = (data ?? []) as unknown as (Row & RoomRow)[]
    const age = (room: RoomRow) => Date.now() - Date.parse(room.created_at)
    const recent = rooms.filter((room) => room.status === 'setup' && !room.deleted_at && age(room) < RETRY_WINDOW_MS)
    for (const room of recent) {
      const made = finished(room)
      if (made !== null) return { made }
    }
    if (recent.some((room) => age(room) < FINISH_MS)) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      continue
    }

    inserts += 1
    // The last try takes any id, in case the computed one belongs to a row this read cannot find.
    const id = inserts < 5 ? roomId(createKey, rooms[0]?.id) : randomUUID()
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
