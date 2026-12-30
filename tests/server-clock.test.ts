import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getServerClockOffsetMs,
  isServerClockSynced,
  resetServerClockForTests,
  syncServerClockOffset,
} from '@/lib/server-clock'

function timeResponse(serverTime: number, ok = true) {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => ({ serverTime }),
  } as unknown as Response
}

describe('server clock cache', () => {
  beforeEach(() => {
    resetServerClockForTests()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-15T15:15:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('fetches /api/time once and shares the result with concurrent callers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(timeResponse(Date.now() + 30_000))
    vi.stubGlobal('fetch', fetchMock)

    const [a, b, c] = await Promise.all([
      syncServerClockOffset(),
      syncServerClockOffset(),
      syncServerClockOffset(),
    ])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/time', expect.objectContaining({ cache: 'no-store' }))
    expect(a).toBe(30_000)
    expect(b).toBe(30_000)
    expect(c).toBe(30_000)
    expect(getServerClockOffsetMs()).toBe(30_000)
  })

  it('reuses the cached offset until it is older than maxAgeMs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(timeResponse(Date.now() + 1_000))
    vi.stubGlobal('fetch', fetchMock)

    await syncServerClockOffset()
    // Simulate what the auction hooks do: re-sync on every bid.
    for (let i = 0; i < 50; i++) {
      await syncServerClockOffset()
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(5 * 60 * 1000 + 1)
    await syncServerClockOffset()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('honours force and a custom maxAgeMs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(timeResponse(Date.now()))
    vi.stubGlobal('fetch', fetchMock)

    await syncServerClockOffset()
    await syncServerClockOffset({ force: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(2_000)
    await syncServerClockOffset({ maxAgeMs: 1_000 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('keeps the previous offset when the sync fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(timeResponse(Date.now() - 5_000))
      .mockResolvedValueOnce(timeResponse(0, false))
      .mockRejectedValueOnce(new Error('network down'))
    vi.stubGlobal('fetch', fetchMock)

    expect(await syncServerClockOffset()).toBe(-5_000)
    expect(await syncServerClockOffset({ force: true })).toBe(-5_000)
    expect(await syncServerClockOffset({ force: true })).toBe(-5_000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(isServerClockSynced()).toBe(false)
  })

  /** A request that is answered `ms` later, with the server's time at the start of it. */
  const slow = (ms: number, ahead: number) => async () => {
    const serverTime = Date.now() + ahead
    vi.setSystemTime(Date.now() + ms)
    return timeResponse(serverTime)
  }

  it('rejects a slow first sample and asks again', async () => {
    const fetchMock = vi.fn().mockImplementationOnce(slow(60_000, 47_000)).mockImplementation(slow(100, 47_000))
    vi.stubGlobal('fetch', fetchMock)
    expect(Math.abs((await syncServerClockOffset()) - 47_000)).toBeLessThanOrEqual(1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(isServerClockSynced()).toBe(true)
  })

  it('trusts no sample over 2 s, says so, and does not cache the guess', async () => {
    const fetchMock = vi.fn().mockImplementation(slow(2_500, 47_000))
    vi.stubGlobal('fetch', fetchMock)
    expect(await syncServerClockOffset()).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(isServerClockSynced()).toBe(false)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(slow(0, 47_000)))
    expect(await syncServerClockOffset()).toBe(47_000)
  })

  it('asks again after a request that timed out', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new DOMException('late', 'TimeoutError')).mockImplementation(slow(0, 3_000))
    vi.stubGlobal('fetch', fetchMock)
    expect(await syncServerClockOffset()).toBe(3_000)
  })

  it('a forced sync replaces a request from before the phone slept, whose late reply changes nothing', async () => {
    let wakeOld!: (r: Response) => void
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { wakeOld = resolve }))
      .mockImplementation(async () => timeResponse(Date.now() + 5_000))
    vi.stubGlobal('fetch', fetchMock)
    const before = syncServerClockOffset()
    vi.setSystemTime(Date.now() + 90_000)
    // Several hooks wake at once: one new request.
    const [a, b] = await Promise.all([syncServerClockOffset({ force: true }), syncServerClockOffset({ force: true })])
    expect([a, b]).toEqual([5_000, 5_000])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    wakeOld(timeResponse(Date.now() - 90_000))
    expect(await before).toBe(5_000)
    expect(getServerClockOffsetMs()).toBe(5_000)
    expect(isServerClockSynced()).toBe(true)
  })
})
