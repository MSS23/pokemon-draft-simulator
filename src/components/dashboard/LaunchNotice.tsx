'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Eye, Play, X } from 'lucide-react'

export function LaunchNotice({ userId }: { userId: string }) {
  const key = 'draftpokemon:launch:watch-prep-v1:' + userId
  const [visibleFor, setVisibleFor] = useState<string | null>(null)

  useEffect(() => {
    try {
      setVisibleFor(localStorage.getItem(key) === 'dismissed' ? null : key)
    } catch {
      setVisibleFor(key)
    }
  }, [key])

  if (!userId || visibleFor !== key) return null

  function dismiss() {
    setVisibleFor(null)
    try {
      localStorage.setItem(key, 'dismissed')
    } catch {
      // Dismiss for this visit even when the browser blocks storage.
    }
  }

  return (
    <section aria-label="What’s new" className="relative rounded-xl border bg-card px-4 pb-2 pt-3 text-sm">
      <h2 className="pr-10 font-semibold">Ready to play again?</h2>
      <button type="button" onClick={dismiss} aria-label="Dismiss launch notice"
        className="absolute right-1 top-1 grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        <X className="size-4" aria-hidden />
      </button>
      <p className="mt-1 max-w-prose pr-5 text-muted-foreground">
        Watch a public draft or practice against seven bots. In matchup prep, check moves and track leads, backups and KOs for each game.
      </p>
      <div className="mt-1 flex flex-wrap gap-x-5 font-semibold text-primary">
        <Link href="/spectate" className="inline-flex min-h-11 items-center gap-2 hover:underline">
          <Eye className="size-4" aria-hidden />Watch drafts
        </Link>
        <Link href="/mock-draft?slot=1&start=1" prefetch={false} className="inline-flex min-h-11 items-center gap-2 hover:underline">
          <Play className="size-4" aria-hidden />Practice
        </Link>
      </div>
    </section>
  )
}
