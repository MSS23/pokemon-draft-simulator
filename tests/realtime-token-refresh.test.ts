import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRealtimeTokenRefresher, realtimeRefreshDelayMs, REALTIME_REFRESH_LEAD_S } from '@/lib/realtime-token-refresh'

const NOW_S = 1_800_000_000
const jwt = (exp: number) => `h.${Buffer.from(JSON.stringify({ iat: exp - 60, exp })).toString('base64url')}.s`

describe('realtimeRefreshDelayMs', () => {
  it('fires the lead time before exp', () => {
    expect(realtimeRefreshDelayMs(jwt(NOW_S + 60), NOW_S * 1000)).toBe((60 - REALTIME_REFRESH_LEAD_S) * 1000)
  })
  it('retries after one second when the token is already inside the lead or expired', () => {
    expect(realtimeRefreshDelayMs(jwt(NOW_S + 5), NOW_S * 1000)).toBe(1000)
    expect(realtimeRefreshDelayMs(jwt(NOW_S - 30), NOW_S * 1000)).toBe(1000)
  })
  it('returns null for no token or an unreadable one', () => {
    expect(realtimeRefreshDelayMs(null, 0)).toBeNull()
    expect(realtimeRefreshDelayMs('not-a-jwt', 0)).toBeNull()
  })
})

describe('createRealtimeTokenRefresher', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW_S * 1000) })
  afterEach(() => { vi.useRealTimers() })

  /** Clerk's cache: the same token until it has 15 s left, then a new 60 s one. */
  function setup() {
    let current = jwt(NOW_S + 60)
    const exp = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).exp as number
    const sent: Array<{ token: string; secondsLeftOnOld: number }> = []
    let onRealtime = current
    let channels = true
    const getToken = vi.fn(async () => {
      if (exp(current) - Date.now() / 1000 <= 15) current = jwt(Math.floor(Date.now() / 1000) + 60)
      return current
    })
    const arm = createRealtimeTokenRefresher({
      getToken,
      setAuth: async () => {
        const t = await getToken()
        if (t !== onRealtime) { sent.push({ token: t, secondsLeftOnOld: exp(onRealtime) - Date.now() / 1000 }); onRealtime = t }
      },
      hasChannels: () => channels,
    })
    return { arm, sent, getToken, first: current, stop: () => { channels = false } }
  }

  it('sends every new token before the old one expires, for many lifetimes', async () => {
    const { arm, sent, first } = setup()
    arm(first)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    // The heartbeat-only refresh (every 25 s) lost about 6 s per token and missed the third one.
    expect(sent.length).toBeGreaterThanOrEqual(10)
    for (const s of sent) expect(s.secondsLeftOnOld).toBeGreaterThan(5)
  })

  it('keeps asking every second while Clerk still returns the old token', async () => {
    // A cache that only lets go of the old token 5 s before exp, later than the lead.
    const old = jwt(NOW_S + 60)
    const fresh = jwt(NOW_S + 115)
    const getToken = vi.fn(async () => (Date.now() / 1000 >= NOW_S + 55 ? fresh : old))
    const setAuthAt: number[] = []
    const arm = createRealtimeTokenRefresher({
      getToken,
      setAuth: async () => { if ((await getToken()) === fresh) setAuthAt.push(Date.now() / 1000 - NOW_S) },
      hasChannels: () => true,
    })
    arm(old)
    await vi.advanceTimersByTimeAsync(54_500)
    expect(getToken.mock.calls.length).toBeGreaterThanOrEqual(6) // 48 s, then once a second
    expect(setAuthAt).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(setAuthAt).toEqual([55]) // 5 s before the old token expires
  })

  it('stops when no channel is left, and does nothing without a token', async () => {
    const { arm, getToken, first, stop } = setup()
    arm(null)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(getToken).not.toHaveBeenCalled()
    arm(first)
    stop()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(getToken).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('hidden tab catch-up', () => {
  it('refreshes at once when the tab becomes visible again', async () => {
    const getToken = vi.fn(async () => jwt(Math.floor(Date.now() / 1000) + 60))
    const setAuth = vi.fn(async () => {})
    let channels = true
    createRealtimeTokenRefresher({ getToken, setAuth, hasChannels: () => channels })

    const show = (state: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    show('hidden')
    expect(setAuth).not.toHaveBeenCalled()

    show('visible')
    await vi.waitFor(() => expect(setAuth).toHaveBeenCalledTimes(1))
    expect(getToken).toHaveBeenCalledTimes(1)

    // No channel left: nothing to refresh.
    channels = false
    show('visible')
    await Promise.resolve()
    expect(setAuth).toHaveBeenCalledTimes(1)
  })
})
