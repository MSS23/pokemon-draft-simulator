'use client'

import { useId, useState, type FormEvent } from 'react'
import { ExternalLink, Play, Trash2 } from 'lucide-react'
import { PrepSyncStatus } from '@/components/prep/PrepSyncStatus'
import type { VodBookState } from '@/components/prep/useVodBook'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatTimestamp, parseClock, watchUrl, type YouTubeVideo } from '@/lib/match-video'
import { oneLine } from '@/lib/one-line'
import { VOD_LIMITS, vodFull } from '@/lib/prep/vod-bookmarks'
import { YouTubePlayer, type Seek } from './YouTubePlayer'

/**
 * A match video with my private bookmarks under it. A tap on a time jumps the player there.
 * `vods` null (signed out) shows the video alone. The player loads on request unless `playerOpen`.
 */
export function VodPanel({ video, vods, playerOpen = false }: { video: YouTubeVideo; vods?: VodBookState | null; playerOpen?: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(playerOpen)
  const [seek, setSeek] = useState<Seek | null>(null)
  const [time, setTime] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const marks = vods?.book.videos[video.videoId] ?? []

  const jump = (at: number) => {
    setOpen(true)
    setSeek(s => ({ at, n: (s?.n ?? 0) + 1 }))
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!vods) return
    const at = parseClock(time)
    const problem = at === null ? 'Type the time as MM:SS or H:MM:SS, for example 12:34.' : vodFull(vods.book, video.videoId)
    setError(problem)
    if (problem || at === null) return
    vods.add(video.videoId, { at, note })
    setTime('')
    setNote('')
  }

  return (
    <div data-vod={video.videoId} className="min-w-0 space-y-2">
      {open ? <YouTubePlayer video={video} seek={seek} /> : (
        <p className="flex flex-wrap items-center gap-x-4">
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setOpen(true)}><Play className="mr-1.5 h-3.5 w-3.5" aria-hidden />Watch here</Button>
          <a href={watchUrl(video.videoId, video.startSeconds)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline sm:min-h-8">
            Video<ExternalLink className="h-3 w-3" aria-hidden /><span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
      {vods && (
        <section aria-labelledby={`${id}-title`} className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h6 id={`${id}-title`} className="text-sm font-semibold">My bookmarks</h6>
            <PrepSyncStatus sync={vods.sync} label="Bookmarks" />
          </div>
          {marks.length > 0 && (
            <ul className="max-h-64 divide-y overflow-y-auto">
              {marks.map(m => {
                const clock = formatTimestamp(m.at)
                return (
                  <li key={`${m.at}-${m.note}`} data-vod-mark={m.at} className="flex items-center gap-2 py-1">
                    <Button variant="secondary" size="sm" className="min-h-11 shrink-0 tabular-nums sm:min-h-8" aria-label={`Play from ${clock}`} onClick={() => jump(m.at)}>
                      <Play className="mr-1 h-3 w-3" aria-hidden />{clock}
                    </Button>
                    <span className="min-w-0 flex-1 break-words text-sm">{m.note}</span>
                    <a href={watchUrl(video.videoId, m.at)} target="_blank" rel="noopener noreferrer" aria-label={`Open on YouTube at ${clock}`} className="grid h-11 w-9 shrink-0 place-items-center rounded-md text-primary hover:bg-muted sm:h-8">
                      <ExternalLink className="h-4 w-4" aria-hidden />
                    </a>
                    <button type="button" aria-label={`Remove the bookmark at ${clock}`} className="grid h-11 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted sm:h-8" onClick={() => vods.remove(video.videoId, m)}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <form className="grid grid-cols-[6rem_1fr] gap-2 sm:grid-cols-[6rem_1fr_auto]" onSubmit={add}>
            <Input id={`${id}-time`} name="bookmark-time" aria-label="Time, MM:SS" placeholder="MM:SS" autoComplete="off" maxLength={8} value={time}
              aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
              onChange={e => { setTime(e.target.value); setError(null) }} className="min-h-11 tabular-nums sm:min-h-9" />
            <Input id={`${id}-note`} name="bookmark-note" aria-label="Note" placeholder="What happens here?" autoComplete="off" maxLength={VOD_LIMITS.note} value={note}
              onChange={e => setNote(oneLine(e.target.value, VOD_LIMITS.note))} className="min-h-11 sm:min-h-9" />
            <Button type="submit" className="col-span-2 min-h-11 sm:col-span-1 sm:min-h-9" disabled={!time.trim()}>Add bookmark</Button>
          </form>
          {error && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
        </section>
      )}
    </div>
  )
}
