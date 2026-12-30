'use client'

import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** A dropped socket often rejoins at once; do not flash the banner for that. */
const DROP_GRACE_MS = 1000

/**
 * offline: the browser lost its network (or has not refetched since), so picks wait.
 * A dropped live channel does not block picks: the page refetches every 5 s meanwhile.
 * It lies over the room (its parent is positioned), so nothing moves when it comes and goes:
 * offline it covers the clock, which may be wrong; otherwise it hangs below the clock,
 * from md no taller than the presence row, so the buttons under that stay clear.
 */
export function ReconnectingBanner({ offline, connected, onRetry }: {
  offline: boolean
  connected: boolean
  onRetry: () => void
}) {
  const wasConnected = useRef(false)
  const [dropped, setDropped] = useState(false)
  useEffect(() => {
    if (connected) {
      wasConnected.current = true
      setDropped(false)
      return
    }
    // The first connection is not a reconnect.
    if (!wasConnected.current) return
    const id = setTimeout(() => setDropped(true), DROP_GRACE_MS)
    return () => clearTimeout(id)
  }, [connected])

  if (!offline && !dropped) return null
  return (
    <div role="alert" className={cn('absolute inset-x-0 z-10 flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-2 text-sm text-white shadow-lg ring-2 ring-amber-400', offline ? 'top-0' : 'top-full mt-1 md:mt-0 md:py-0')}>
      <RefreshCw className="h-4 w-4 shrink-0 text-amber-300 motion-safe:animate-spin" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <strong>Reconnecting…</strong>{' '}
        {offline ? 'The clock may be behind. You can pick again once the draft has refreshed.' : 'Picks still refresh every few seconds.'}
      </p>
      <Button size="sm" variant="secondary" className="h-11 shrink-0" onClick={onRetry}>Retry now</Button>
    </div>
  )
}
