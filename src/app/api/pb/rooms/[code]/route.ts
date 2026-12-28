import { handle, loadRoom, reply, roomsDb, roomView, seatFor } from '@/lib/picks-bans/rooms-server'

/** Room state for anyone with the code; `seat` is set when the request carries that seat's token. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  return handle(async () => {
    const row = await loadRoom(roomsDb(), code)
    if (row instanceof Response) return row
    return reply(roomView(row, seatFor(row, request)))
  })
}
