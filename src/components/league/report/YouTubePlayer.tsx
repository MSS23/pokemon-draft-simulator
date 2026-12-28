'use client'

import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { embedUrl, thumbnailUrl, watchUrl, type YouTubeVideo } from '@/lib/match-video'

/**
 * Privacy-enhanced YouTube embed (youtube-nocookie.com). Uploaders can block
 * embedding and the iframe cannot tell us, so "Can't play it here?" swaps to
 * the thumbnail and the Open on YouTube link is always shown.
 */
/** `n` grows with every jump, so tapping the same bookmark twice reloads the player. */
export interface Seek { at: number; n: number }

export function YouTubePlayer({ video, seek }: { video: YouTubeVideo; seek?: Seek | null }) {
  const [thumbnailOnly, setThumbnailOnly] = useState(false)
  const start = seek?.at ?? video.startSeconds
  const open = watchUrl(video.videoId, start)
  return (
    <div className="space-y-1.5">
      <div className="relative aspect-video w-full overflow-hidden rounded-lg border bg-black">
        {thumbnailOnly ? (
          <a href={open} target="_blank" rel="noopener noreferrer" className="group block h-full w-full" aria-label="Open the video on YouTube">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={thumbnailUrl(video.videoId)} alt="" className="h-full w-full object-cover opacity-80 group-hover:opacity-100" />
            <span className="absolute inset-0 grid place-items-center">
              <span className="rounded-full bg-black/75 px-4 py-2 text-sm font-semibold text-white">Open on YouTube ↗</span>
            </span>
          </a>
        ) : (
          <iframe
            key={`${video.videoId}-${start ?? 0}-${seek?.n ?? 0}`}
            src={embedUrl(video.videoId, start, !!seek)}
            title="Match video"
            className="h-full w-full"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            loading="lazy"
            onError={() => setThumbnailOnly(true)}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs">
        <a href={open} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary sm:min-h-0">
          Open on YouTube <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
        {!thumbnailOnly && (
          <button type="button" className="min-h-11 text-muted-foreground underline-offset-2 hover:underline sm:min-h-0" onClick={() => setThumbnailOnly(true)}>
            Can&apos;t play it here?
          </button>
        )}
      </div>
    </div>
  )
}
