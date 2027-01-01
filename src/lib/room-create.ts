import { createHmac, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'
import { generateRoomCode } from '@/lib/room-utils'

/** A host who sends exactly the same setup again within this time gets the room the first request made. */
const RETRY_WINDOW_MS = 2 * 60_000

/**
 * Names one create request; stored in `settings.createKey`. Keyed (HMAC), because settings are readable in the
 * room and the body can hold the password.
 */
export const createRequestKey = (userId: string, body: unknown) =>
  createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(JSON.stringify([userId, body])).digest('hex')

/**
 * Rooms an earlier copy of this request made: the browser may have lost the answer. Half-made ones are included,
 * so the caller checks for the row it writes last. Throws when the read fails.
 * shortcut: two identical requests in flight at once still make two rooms; a unique index would stop that.
 */
export async function findEarlierRooms<Made>(db: SupabaseClient<Database>, userId: string, createKey: string, columns: string): Promise<Made[]> {
  const { data, error } = await db
    .from('drafts')
    .select(columns)
    .eq('host_id', userId)
    .eq('status', 'setup')
    .eq('settings->>createKey', createKey)
    .is('deleted_at', null)
    .gte('created_at', new Date(Date.now() - RETRY_WINDOW_MS).toISOString())
    .limit(5)
  if (error) throw new Error(error.message)
  // Generated types lack the relations of drafts (same cast as the join route).
  return (data ?? []) as unknown as Made[]
}

/** Inserts the draft row under a free room code (stored in lower case, returned in upper case). */
export async function insertRoom(
  db: SupabaseClient<Database>,
  draft: Omit<Database['public']['Tables']['drafts']['Insert'], 'room_code'> & { host_id: string },
): Promise<{ room: { id: string; roomCode: string }; error: null } | { room: null; error: { message?: string; code?: string } | null }> {
  let error: { message?: string; code?: string } | null = null
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = randomUUID()
    const roomCode = generateRoomCode()
    const room_code = roomCode.toLowerCase()
    const result = await db.from('drafts').insert({ ...draft, id, room_code }).select('id').single()
    if (result.data) return { room: { id: (result.data as { id: string }).id, roomCode }, error: null }
    error = result.error
    if (error?.code !== '23505') {
      // A timed-out insert may have been saved: remove it, or the host keeps an unfinished room.
      await db.from('drafts').delete().eq('id', id)
      break
    }
  }
  return { room: null, error }
}
