import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { notebooksFull } from '@/lib/prep/notebook-limit'
import { createServiceRoleClient } from '@/lib/supabase-server'

const side = z.record(z.string(), z.strictObject({
  role: z.enum(['lead', 'back']),
  kos: z.int().min(0).max(4).nullable(),
  position: z.int().min(0).max(1).optional(),
}))
const moves = z.array(z.string()).max(4)
const items = z.record(z.string(), z.string())
const payload = z.strictObject({
  key: z.string(),
  version: z.int().min(0).max(2147483646),
  book: z.strictObject({
    format: z.union([z.literal(1), z.literal(3)]),
    games: z.array(z.strictObject({
      mine: side, theirs: side, result: z.enum(['win', 'loss', '']),
      notes: z.string(), changes: z.string(),
    })).length(3),
    openSheet: z.boolean().optional(),
    revealed: items.optional(),
    sheet: items.optional(),
    moves: z.record(z.string(), moves).optional(),
    own: z.record(z.string(), z.strictObject({ item: z.string(), moves })).optional(),
  }),
})

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function unavailable() {
  return reply({ error: 'Game notes unavailable' }, 503)
}

async function handle(request: Request) {
  try {
    const { userId } = await auth()
    if (!userId) return reply({ error: 'Unauthorized' }, 401)

    let update: z.infer<typeof payload> | undefined
    if (request.method === 'PUT') {
      const raw = await request.text()
      if (raw.length > 128 * 1024) return reply({ error: 'Notebook too large' }, 413)
      const parsed = payload.safeParse(JSON.parse(raw))
      if (!parsed.success) return reply({ error: 'Invalid notebook' }, 400)
      update = parsed.data
    }

    const key = update?.key ?? new URL(request.url).searchParams.get('key') ?? ''
    const match = /^prep:(?:draft:)?[\w-]+:([\w-]+):games:[\w-]+:[\w-]+:[\w-]+$/.exec(key)
    if (!match || key.length > 512) return reply({ error: 'Invalid key' }, 400)
    if (match[1] !== userId) return reply({ error: 'Forbidden' }, 403)

    const db = createServiceRoleClient()
    const owner = { user_id: userId, notebook_key: key }
    if (update) {
      if (update.version === 0 && await notebooksFull(db, userId)) return reply({ error: 'Too many saved notebooks' }, 413)
      // A unique key protects concurrent creates. Later writes compare and increment atomically.
      const row = { book: update.book, version: update.version + 1 }
      const write = update.version === 0
        ? db.from('private_game_notes').insert({ ...owner, ...row })
        : db.from('private_game_notes').update(row).match(owner).eq('version', update.version)
      const { data, error } = await write.select('book,version').maybeSingle()
      if (error && error.code !== '23505') return unavailable()
      if (data) return reply(data)
    }

    const { data, error } = await db.from('private_game_notes').select('book,version').match(owner).maybeSingle()
    if (error) return unavailable()
    return reply(data ?? { book: null, version: 0 }, update ? 409 : 200)
  } catch (error) {
    return error instanceof SyntaxError ? reply({ error: 'Invalid JSON' }, 400) : unavailable()
  }
}

export { handle as GET, handle as PUT }
