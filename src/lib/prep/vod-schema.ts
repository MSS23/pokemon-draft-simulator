/** Server-side shape and bounds of stored video bookmarks (PUT /api/user/prep). The browser reads with readVodBook. */
import { z } from 'zod'
import { MAX_VIDEO_SECONDS, VIDEO_ID } from '@/lib/match-video'
import { oneLine } from '@/lib/one-line'
import { VOD_LIMITS as MAX } from './vod-bookmarks'

export const vodBookSchema = z.strictObject({
  v: z.literal(1),
  videos: z.record(z.string().regex(VIDEO_ID), z.array(z.strictObject({
    at: z.int().min(0).max(MAX_VIDEO_SECONDS),
    note: z.string().max(MAX.note).refine(s => s === oneLine(s, MAX.note), 'One line only'),
  })).min(1).max(MAX.marks))
    .refine(v => Object.keys(v).length <= MAX.videos, 'Too many videos'),
})
