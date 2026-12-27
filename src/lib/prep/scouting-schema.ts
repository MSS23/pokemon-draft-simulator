/** Server-side shape and bounds of a stored scouting book (PUT /api/user/prep). The browser reads with readScoutingBook. */
import { z } from 'zod'
import { NOTE_LIMITS as MAX } from './scouting-book'

const text = z.string().max(MAX.text)
const id = z.string().min(1).max(80)
const few = <T extends z.ZodType>(value: T) =>
  z.record(id, value).refine(r => Object.keys(r).length <= MAX.mons, 'Too many Pokémon')

const note = z.strictObject({
  item: text, ability: text, tera: text,
  moves: z.array(text).max(MAX.moves),
  weeks: z.record(z.string().regex(/^[1-9]\d?$/).refine(w => Number(w) <= MAX.maxWeek), z.strictObject({ brought: z.boolean(), note: z.string().max(MAX.weekNote) })),
})
const set = z.strictObject({
  item: text.optional(), ability: text.optional(), tera: text.optional(),
  moves: z.array(text).max(MAX.moves),
  seen: z.strictObject({ moves: z.array(text).max(MAX.seen), abilities: z.array(text).max(MAX.seen) }),
})
const applied = set.extend({ previous: z.array(set).max(MAX.undo).optional() })

export const scoutingBookSchema = z.strictObject({ v: z.literal(1), notes: few(note), applied: few(applied) })
