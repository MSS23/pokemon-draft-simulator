import { RefreshCw, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * One line under the clock while the room is not live. It takes the presence row's slot (the page
 * gives both the same height), so it covers nothing and nothing moves when it comes and goes.
 * `picksWait`: the network was lost and the room has not refetched since. A dropped live channel
 * alone does not block picks: the page refetches every 5 s meanwhile.
 */
export function ReconnectingBanner({ state, picksWait, onRetry }: {
  state: 'reconnecting' | 'offline'
  picksWait: boolean
  onRetry: () => void
}) {
  const Icon = state === 'offline' ? WifiOff : RefreshCw
  return (
    <div role="alert" className="flex h-full items-center gap-2 rounded-lg bg-slate-900 pl-3 pr-1 text-xs text-white ring-1 ring-inset ring-amber-400 sm:text-sm">
      <Icon className={state === 'offline' ? 'h-4 w-4 shrink-0 text-slate-300' : 'h-4 w-4 shrink-0 text-amber-300 motion-safe:animate-spin'} aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate">
        <strong>{state === 'offline' ? 'Offline.' : 'Reconnecting…'}</strong>{' '}
        {picksWait ? 'Picks wait for a refresh.' : 'You can still pick.'}
      </p>
      {/* 28 px tall to fit the line; the ::after makes the touch target 44 px. */}
      <Button size="sm" variant="secondary" className="relative h-7 shrink-0 px-2.5 text-xs after:absolute after:-inset-x-1 after:-inset-y-2 after:content-['']" onClick={onRetry}>Retry now</Button>
    </div>
  )
}
