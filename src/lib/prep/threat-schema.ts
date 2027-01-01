/** Server-side shape and bounds of a stored threat book (PUT /api/user/prep). The browser reads with readThreatBook. */
import { z } from 'zod'
import { oneLine } from '@/lib/one-line'
import { PAIR_KEY, RATINGS, THREAT_LIMITS as MAX } from './threat-limits'

const line = (max: number) => z.string().max(max).refine(s => s === oneLine(s, max), 'One line only')

export const threatBookSchema = z.strictObject({
  v: z.literal(1),
  pairs: z.record(z.string().regex(PAIR_KEY), z.strictObject({
    rating: z.enum(RATINGS).optional(),
    note: line(MAX.note),
    pins: z.array(line(MAX.line).min(1)).max(MAX.pinsPerPair),
  }))
    .refine(p => Object.keys(p).length <= MAX.pairs, 'Too many pairs')
    .refine(p => Object.values(p).reduce((n, x) => n + x.pins.length, 0) <= MAX.pins, 'Too many pinned calcs'),
})
