import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { scoutingBookSchema } from '@/lib/prep/scouting-schema'
import { threatBookSchema } from '@/lib/prep/threat-schema'
import { trainerSchema } from '@/lib/prep/trainer-schema'
import { vodBookSchema } from '@/lib/prep/vod-schema'
import { notebooksFull } from '@/lib/prep/notebook-limit'
import { createServiceRoleClient } from '@/lib/supabase-server'

const stats = z.record(z.string(), z.number())
const set = z.object({
  name: z.string(), moves: z.array(z.string()), evs: stats, ivs: stats,
  item: z.string().optional(), nature: z.string().optional(), ability: z.string().optional(),
  nickname: z.string().optional(), teraType: z.string().optional(), statSystem: z.literal('sp').optional(),
  level: z.number().optional(), shiny: z.boolean().optional(), happiness: z.number().optional(),
  gender: z.enum(['M', 'F']).optional(),
})
// The Build and Damage editors validate their own versioned payloads with format-specific rules.
const editor = z.record(z.string(), z.unknown()).nullable()
const turn = z.object({
  field: z.array(z.string()).length(4),
  actions: z.array(z.object({ move: z.string().optional(), target: z.string().optional() })).length(4),
  note: z.string(),
})
const values = {
  practice: turn.extend({ history: z.array(turn.extend({ lines: z.array(z.string()) })) }),
  team: z.string(),
  opponent: z.string(),
  speed: z.record(z.string(), z.boolean()),
  sets: z.array(set),
  'doc-notes': z.object({ plan: z.string(), leads: z.string(), mons: z.record(z.string(), z.string()) }),
  build: editor,
  calc: editor,
  'speed-overrides': editor,
  scouting: scoutingBookSchema,
  threats: threatBookSchema,
  trainer: trainerSchema,
  vod: vodBookSchema,
}
const payload = z.strictObject({
  key: z.string(),
  version: z.int().min(0).max(2147483646),
  book: z.strictObject({ value: z.unknown() }),
})

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

function unavailable() {
  return reply({ error: 'Prep unavailable' }, 503)
}

async function handle(request: Request) {
  try {
    const { userId } = await auth()
    if (!userId) return reply({ error: 'Unauthorized' }, 401)

    let update: z.infer<typeof payload> | undefined
    if (request.method === 'PUT') {
      const raw = await request.text()
      if (raw.length > 128 * 1024) return reply({ error: 'Prep data too large' }, 413)
      const parsed = payload.safeParse(JSON.parse(raw))
      if (!parsed.success) return reply({ error: 'Invalid prep data' }, 400)
      update = parsed.data
    }

    const key = update?.key ?? new URL(request.url).searchParams.get('key') ?? ''
    const match = /^prep:(?:draft:)?[\w-]+:([\w-]+):(team|opponent|speed|trainer|(?:sets|vod):[\w-]+|(?:calc|build|doc-notes|practice|speed-overrides|scouting|threats):[\w-]+:[\w-]+)$/.exec(key)
    if (!match || key.length > 512) return reply({ error: 'Invalid key' }, 400)
    if (match[1] !== userId) return reply({ error: 'Forbidden' }, 403)

    if (update) {
      const kind = match[2].split(':')[0] as keyof typeof values
      const parsed = values[kind].safeParse(update.book.value)
      if (!parsed.success) return reply({ error: 'Invalid prep value' }, 400)
      update.book.value = parsed.data
    }

    const db = createServiceRoleClient()
    const owner = { user_id: userId, notebook_key: key }
    if (update) {
      if (update.version === 0 && await notebooksFull(db, userId)) return reply({ error: 'Too many saved prep records' }, 413)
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
