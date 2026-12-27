import { z } from 'zod'
import { createSeries, VGC_STANDARD } from '@/lib/picks-bans/engine'
import { isPbFormat } from '@/lib/picks-bans/catalog'
import { generateRoomCode } from '@/lib/room-utils'
import { fail, handle, hashToken, insertRoom, newSeed, newToken, playerName, readBody, reply, roomsDb, roomView } from '@/lib/picks-bans/rooms-server'

const body = z.strictObject({
  name: playerName,
  formatId: z.string().max(40).refine(isPbFormat),
  bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]),
  mode: z.enum(['standard', 'fearless']),
})

/** Create a room; the caller takes seat 0 and gets its token once. */
export async function POST(request: Request) {
  return handle(async () => {
    const input = await readBody(request, body)
    if (input instanceof Response) return input
    const db = roomsDb()
    // Housekeeping: nothing reads an expired room again.
    await db.from('pb_rooms').delete().lt('expires_at', new Date().toISOString())

    const token = newToken()
    const state = createSeries(
      { formatId: input.formatId, bestOf: input.bestOf, mode: input.mode, sequence: VGC_STANDARD },
      [{ name: input.name }, { name: '' }],
      newSeed(),
    )
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await insertRoom(db, { code: generateRoomCode(), state, seat0_token_hash: hashToken(token) })
      if (error?.code === '23505') continue // code taken: draw another
      if (error) throw error
      if (data) return reply({ ...roomView(data, 0), token }, 201)
    }
    return fail('rooms_unavailable', 503)
  })
}
