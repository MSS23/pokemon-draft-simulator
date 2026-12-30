/**
 * Shared, page-wide estimate of (server time - device time).
 *
 * COST: several timer hooks/components need the same offset. Before this
 * module each of them called /api/time independently, and the auction hooks
 * re-synced on EVERY auction change — so each bid that extended an auction
 * made every connected client hit the function twice. During a busy auction
 * draft that was thousands of Vercel function invocations per hour.
 *
 * Now the offset is fetched at most once per `maxAgeMs` (default 5 minutes)
 * across all callers, concurrent callers share one in-flight request, and a
 * failed sync keeps the previous estimate (the database enforces expiry; the
 * offset only drives the visible countdown).
 */
import { estimateServerClockOffset } from '@/lib/draft-timer'
import { createLogger } from '@/lib/logger'

const log = createLogger('ServerClock')

export const SERVER_CLOCK_MAX_AGE_MS = 5 * 60 * 1000
// The offset assumes the server answered halfway through the request, so a slow request is off by
// up to half its length: 2 s keeps it within 1 s. A phone that slept during one makes it minutes long.
const MAX_ROUND_TRIP_MS = 2000
const MAX_ATTEMPTS = 3
// Forced callers of one wake event share a request; an older one may have been asleep with the phone.
const SHARE_FORCED_MS = 1000

interface Sync { startedAt: number; done: Promise<number> }

let cachedOffsetMs = 0
let cachedAtMs = 0
let synced = false
let inFlight: Sync | null = null

export interface SyncServerClockOptions {
  /** Reuse a cached offset younger than this. Defaults to 5 minutes. */
  maxAgeMs?: number
  /** Ignore the cache and fetch now. Replaces a request that is already running, unless it just started. */
  force?: boolean
}

/** Last known offset in ms (0 until the first successful sync). */
export function getServerClockOffsetMs(): number {
  return cachedOffsetMs
}

/** Best estimate of the current server time in ms. */
export function estimateServerNowMs(): number {
  return Date.now() + cachedOffsetMs
}

/** False until a sync succeeds, and again while the last one brought no reply that can be trusted. */
export function isServerClockSynced(): boolean {
  return synced
}

/**
 * Resolve the server clock offset, hitting /api/time only when the cached
 * value is older than `maxAgeMs`. Safe to call from many hooks at once.
 */
export async function syncServerClockOffset(options: SyncServerClockOptions = {}): Promise<number> {
  const maxAgeMs = options.maxAgeMs ?? SERVER_CLOCK_MAX_AGE_MS
  const now = Date.now()

  if (!options.force && cachedAtMs > 0 && now - cachedAtMs < maxAgeMs) {
    return cachedOffsetMs
  }
  if (inFlight) {
    const age = now - inFlight.startedAt
    if (!options.force || (age >= 0 && age < SHARE_FORCED_MS)) return inFlight.done
  }

  const sync: Sync = { startedAt: now, done: Promise.resolve(cachedOffsetMs) }
  inFlight = sync
  synced = false
  sync.done = runSync(sync)
  return sync.done
}

async function runSync(sync: Sync): Promise<number> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS && inFlight === sync; attempt++) {
    const requestStartedAt = sync.startedAt = Date.now()
    try {
      const response = await fetch('/api/time', { cache: 'no-store', signal: AbortSignal.timeout(MAX_ROUND_TRIP_MS) })
      if (!response.ok) throw new Error(`Clock sync failed (${response.status})`)
      const payload = await response.json() as { serverTime?: number }
      if (!Number.isFinite(payload.serverTime)) throw new Error('Clock sync returned invalid time')
      if (inFlight !== sync) break // a newer request took over
      const responseReceivedAt = Date.now()
      const roundTrip = responseReceivedAt - requestStartedAt
      if (roundTrip < 0 || roundTrip > MAX_ROUND_TRIP_MS) {
        log.warn('Clock sync was too slow to trust', { roundTrip })
        continue
      }
      cachedOffsetMs = estimateServerClockOffset(requestStartedAt, responseReceivedAt, payload.serverTime as number)
      cachedAtMs = responseReceivedAt
      synced = true
      break
    } catch (error) {
      log.warn('Clock sync failed; keeping previous offset', error)
      if ((error as Error | undefined)?.name !== 'TimeoutError') break
    }
  }
  if (inFlight && inFlight !== sync) return inFlight.done
  inFlight = null
  return cachedOffsetMs
}

/** Test helper: forget the cached offset and any in-flight request. */
export function resetServerClockForTests(): void {
  cachedOffsetMs = 0
  cachedAtMs = 0
  synced = false
  inFlight = null
}
