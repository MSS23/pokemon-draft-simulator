import { z } from 'zod'
import { applyAction } from '@/lib/picks-bans/engine'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { casUpdate, fail, handle, loadRoom, readBody, reply, roomsDb, roomView, seatFor } from '@/lib/picks-bans/rooms-server'

const pokemonId = z.string().regex(/^\d{1,5}$/)
const body = z.strictObject({
  version: z.int().min(0),
  action: z.union([
    z.strictObject({ type: z.literal('ban'), pokemonId }),
    z.strictObject({ type: z.literal('pick'), pokemonId }),
    z.strictObject({ type: z.literal('reportWinner'), winner: z.union([z.literal(0), z.literal(1)]) }),
    z.strictObject({ type: z.literal('nextGame') }),
  ]),
})

/**
 * One ban, pick, winner report or next game. The seat comes from the token,
 * never the body; the engine checks turn order and the regulation's server
 * pool; the write is compare-and-set on `version`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return handle(async () => {
    const input = await readBody(request, body)
    if (input instanceof Response) return input
    const db = roomsDb()
    const row = await loadRoom(db, code)
    if (row instanceof Response) return row
    const seat = seatFor(row, request)
    if (seat === null) return fail('bad_token', 403)
    if (!row.seat1_token_hash) return fail('waiting_for_opponent', 409)
    if (input.version !== row.version) return fail('stale_version', 409, { room: roomView(row, seat) })

    const legal = new Set((await getServerFormatPool(row.state.config.formatId)).ids)
    const result = applyAction(row.state, { ...input.action, seat }, legal)
    if (!result.ok) return fail(result.error, 422, { room: roomView(row, seat) })

    const updated = await casUpdate(db, row, { state: result.state })
    if (updated) return reply(roomView(updated, seat))
    const fresh = await loadRoom(db, code)
    return fail('stale_version', 409, fresh instanceof Response ? {} : { room: roomView(fresh, seat) })
  })
}
