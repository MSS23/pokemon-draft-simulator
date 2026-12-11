/**
 * Keeps Realtime's token ahead of its expiry.
 *
 * realtime-js only asks for a token on its 25 s heartbeat. Clerk hands out the
 * cached template token (60 s lifetime) until it has about 15 s left, so a
 * heartbeat that lands just before that still gets the old token, and the next
 * one comes after it expired: Realtime then closes every private channel
 * ("Token has expired", seen about 150 s into a room). This timer asks again
 * REALTIME_REFRESH_LEAD_S before `exp`, and every second after that until
 * Clerk returns a newer token.
 */
export const REALTIME_REFRESH_LEAD_S = 12
const RETRY_MS = 1000

/** Milliseconds until `token` must be replaced: the lead before its `exp`, never under one second. null when it has no readable `exp`. */
export function realtimeRefreshDelayMs(token: string | null, nowMs: number): number | null {
  try {
    const exp = JSON.parse(atob(token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp
    return typeof exp === 'number' ? Math.max(RETRY_MS, (exp - REALTIME_REFRESH_LEAD_S) * 1000 - nowMs) : null
  } catch {
    return null
  }
}

export function createRealtimeTokenRefresher(deps: {
  getToken: () => Promise<string | null>
  /** Makes Realtime read the token again and push it to joined channels when it changed. */
  setAuth: () => Promise<void>
  hasChannels: () => boolean
}) {
  let timer: ReturnType<typeof setTimeout> | null = null
  /** (Re)starts the timer for this token. Stops by itself when no channel is left or no token comes back. */
  const arm = (token: string | null) => {
    if (timer) clearTimeout(timer)
    timer = null
    const delay = realtimeRefreshDelayMs(token, Date.now())
    if (delay === null) return
    timer = setTimeout(async () => {
      timer = null
      if (!deps.hasChannels()) return
      try {
        const next = await deps.getToken()
        await deps.setAuth()
        // Not rescheduled after a failed mint: the channels' own rejoin calls arm() again.
        if (next && !timer) arm(next)
      } catch { /* the heartbeat and the rejoin logic remain */ }
    }, delay)
  }
  // A hidden tab throttles timers, so the refresh can be late: catch up when the tab is shown again.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !deps.hasChannels()) return
      void deps.getToken().then(async (token) => { await deps.setAuth(); arm(token) }).catch(() => {})
    })
  }
  return arm
}
