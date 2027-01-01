import { RefreshCw, Wifi, WifiOff } from 'lucide-react'
import type { RoomConnection } from '@/hooks/useRoomConnection'
import { cn } from '@/lib/utils'

const LOOK = {
  live: { label: 'Live', Icon: Wifi, className: 'border-green-600/40 bg-green-500/10 text-green-800 dark:text-green-400' },
  connecting: { label: 'Connecting…', Icon: RefreshCw, className: 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300' },
  reconnecting: { label: 'Reconnecting…', Icon: RefreshCw, className: 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300' },
  offline: { label: 'Offline', Icon: WifiOff, className: 'border-gray-500/40 bg-gray-500/10 text-gray-700 dark:text-gray-300' },
} as const

/** The room's one connection pill: Live (green), Reconnecting (amber) or Offline (grey). */
export function ConnectionPill({ state, onReconnect }: { state: RoomConnection; onReconnect?: () => void }) {
  const { label, Icon, className } = LOOK[state]
  const look = cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', className)
  const content = (
    <>
      <Icon className={cn('h-3 w-3', Icon === RefreshCw && 'motion-safe:animate-spin')} aria-hidden="true" />
      {label}
    </>
  )
  return onReconnect && state !== 'live'
    ? <button type="button" data-connection={state} className={cn(look, 'min-h-11 sm:min-h-0')} title="Reconnect now" onClick={onReconnect}>{content}</button>
    : <span data-connection={state} className={look}>{content}</span>
}
