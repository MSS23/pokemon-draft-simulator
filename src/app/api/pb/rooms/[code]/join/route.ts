import { z } from 'zod'
import { casUpdate, fail, handle, hashToken, loadRoom, newToken, playerName, readBody, reply, roomsDb, roomView, seatFor } from '@/lib/picks-bans/rooms-server'

const body = z.strictObject({ name: playerName })

/** Take seat 1 with a name, or reclaim your seat with its token (reconnect). */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return handle(async () => {
    const input = await readBody(request, body)
    if (input instanceof Response) return input
    const db = roomsDb()
    const row = await loadRoom(db, code)
    if (row instanceof Response) return row
    const seat = seatFor(row, request)
    if (seat !== null) return reply(roomView(row, seat))
    if (row.seat1_token_hash) return fail('room_full', 409)

    const token = newToken()
    const state = { ...row.state, players: [row.state.players[0], { name: input.name }] as typeof row.state.players }
    const updated = await casUpdate(db, row, { state, seat1_token_hash: hashToken(token) })
    // Only a join changes a room before seat 1 is taken, so losing the race means someone else joined.
    if (!updated) return fail('room_full', 409)
    return reply({ ...roomView(updated, 1), token })
  })
}
