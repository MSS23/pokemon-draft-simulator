import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ConnectionStatus } from '@/lib/draft-realtime'

/** What a room says about its connection. Every pill, banner and hint reads this one value. */
export type RoomConnection = 'live' | 'connecting' | 'reconnecting' | 'offline'

/** A dropped socket often rejoins at once; do not announce that. */
const DROP_GRACE_MS = 1000

const subscribe = (onChange: () => void) => {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

/** `stale`: the browser is back, but the room has not refetched since it lost its network. */
export function useRoomConnection(channel: ConnectionStatus['status'], stale = false): RoomConnection {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true)
  const connected = channel === 'connected'
  const [seen, setSeen] = useState<'never' | 'up' | 'dropped'>('never')
  useEffect(() => {
    if (connected) {
      setSeen('up')
      return
    }
    const id = setTimeout(() => setSeen(s => (s === 'up' ? 'dropped' : s)), DROP_GRACE_MS)
    return () => clearTimeout(id)
  }, [connected])

  if (!online) return 'offline'
  if (stale) return 'reconnecting'
  if (connected || seen === 'up') return 'live'
  // The first connection is not a reconnect, unless it failed.
  return seen === 'never' && channel !== 'failed' ? 'connecting' : 'reconnecting'
}
