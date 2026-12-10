import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { debounce } from '@/hooks/useDraftRealtime'

describe('realtime refresh debounce', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('fires the first event at once, without waiting', () => {
    const fn = vi.fn()
    debounce(fn, 300)()
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('coalesces a burst into one trailing refresh', () => {
    const fn = vi.fn()
    const d = debounce(fn, 300)
    d(); d(); d()
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(300)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('is leading again after the window closes', () => {
    const fn = vi.fn()
    const d = debounce(fn, 300)
    d()
    vi.advanceTimersByTime(300)
    d()
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
