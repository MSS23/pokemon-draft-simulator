import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const said = vi.hoisted(() => ({ yourTurn: vi.fn(), yourTurnOver: vi.fn(), info: vi.fn(), play: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify: { yourTurn: said.yourTurn, yourTurnOver: said.yourTurnOver, info: said.info, warning: vi.fn() } }))
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play: said.play } }))

import { OnTheClockHero } from '@/components/draft/OnTheClockHero'
import { PickAlertsSwitch } from '@/components/draft/PickAlertsSwitch'
import { useDraftTimers } from '@/hooks/useDraftTimers'
import { usePickAlerts, usePickAlertSetting } from '@/hooks/usePickAlerts'
import { useVisualViewportTop } from '@/hooks/useVisualViewportTop'
import { savePickAlerts } from '@/lib/pick-alerts'
import { resetServerClockForTests, syncServerClockOffset } from '@/lib/server-clock'

beforeEach(() => { localStorage.clear(); vi.clearAllMocks() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('usePickAlerts', () => {
  const vibrate = vi.fn()
  const props = { on: true, live: true as boolean | undefined, turn: 1, picksUntilViewer: 3 as number | null }
  beforeEach(() => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { vibrate })))

  it('says up next, then on the clock, once per turn, and nothing on opening the page', () => {
    const { rerender } = renderHook((p: typeof props) => usePickAlerts(p), { initialProps: { ...props, live: undefined, picksUntilViewer: null } as typeof props })
    rerender({ ...props, picksUntilViewer: 0 })
    expect(said.play).not.toHaveBeenCalled()
    rerender({ ...props, turn: 2, picksUntilViewer: 1 })
    rerender({ ...props, turn: 2, picksUntilViewer: 1 })
    expect(said.info).toHaveBeenCalledTimes(1)
    expect(said.info.mock.calls[0][0]).toBe("You're up next")
    rerender({ ...props, turn: 3, picksUntilViewer: 0 })
    expect(said.yourTurn).toHaveBeenCalledWith() // never a time: the pinned clock shows it
    expect(said.play).toHaveBeenLastCalledWith('your-turn')
    expect(vibrate).toHaveBeenLastCalledWith([200, 100, 200])
  })

  it('tells the first team when the draft starts', () => {
    const { rerender } = renderHook((p: typeof props) => usePickAlerts(p), { initialProps: { ...props, live: false, picksUntilViewer: null } as typeof props })
    rerender({ ...props, picksUntilViewer: 0 })
    expect(said.yourTurn).toHaveBeenCalledTimes(1)
  })

  it('takes "Your Turn!" away when the confirm sheet opens or the turn passes', () => {
    const at = { ...props, turn: 2, picksUntilViewer: 0, confirming: false }
    const { rerender } = renderHook((p: typeof at) => usePickAlerts(p), { initialProps: { ...at, turn: 1, picksUntilViewer: 1 } })
    said.yourTurnOver.mockClear()
    rerender(at)
    expect(said.yourTurn).toHaveBeenCalledTimes(1)
    expect(said.yourTurnOver).not.toHaveBeenCalled()
    rerender({ ...at, confirming: true })
    expect(said.yourTurnOver).toHaveBeenCalledTimes(1)
    rerender(at)
    rerender({ ...at, turn: 3, picksUntilViewer: 2 })
    expect(said.yourTurnOver).toHaveBeenCalledTimes(2)
  })

  it('is silent when switched off, and the switch is kept per account', () => {
    const setting = renderHook(({ id }) => usePickAlertSetting(id), { initialProps: { id: 'a' } })
    act(() => setting.result.current[1](false))
    setting.rerender({ id: 'b' })
    expect(setting.result.current[0]).toBe(true)
    setting.rerender({ id: 'a' })
    expect(setting.result.current[0]).toBe(false)
    const { rerender } = renderHook((p: typeof props) => usePickAlerts(p), { initialProps: { ...props, on: false } })
    rerender({ ...props, on: false, turn: 2, picksUntilViewer: 0 })
    expect(said.yourTurn).not.toHaveBeenCalled()
    expect(said.play).not.toHaveBeenCalled()
  })
})

describe('pick alerts switch', () => {
  const Room = ({ id }: { id: string }) => { const [on, set] = usePickAlertSetting(id); return <PickAlertsSwitch on={on} onChange={set} /> }
  const control = () => screen.getByRole('switch', { name: 'Pick alerts' })

  it('is on by default, and off survives leaving the room', () => {
    render(<Room id="u" />)
    expect(control()).toBeChecked()
    fireEvent.click(control())
    expect(control()).not.toBeChecked()
    expect(screen.getByText(/You still see when the server picks for you/)).toBeInTheDocument()
    cleanup()
    render(<Room id="u" />)
    expect(control()).not.toBeChecked()
    fireEvent.click(control())
    expect(control()).toBeChecked()
  })

  it('another open tab follows the switch', () => {
    render(<Room id="u" />)
    for (const on of [false, true]) {
      savePickAlerts('u', on)
      act(() => { window.dispatchEvent(new StorageEvent('storage')) })
      expect(control().getAttribute('aria-checked')).toBe(String(on))
    }
  })

  it('never renders the default for an account that said no', () => {
    savePickAlerts('b', false)
    const seen: boolean[] = []
    const { rerender } = renderHook(({ id }) => { const [on] = usePickAlertSetting(id); if (id === 'b') seen.push(on) }, { initialProps: { id: '' } })
    rerender({ id: 'b' })
    expect(seen).toContain(false)
    expect(seen).not.toContain(true)
  })
})

describe('draft room on a phone', () => {
  const room = readFileSync('src/app/draft/[id]/page.tsx', 'utf8')
  // Behaviour in a browser: e2e/pick-timer.gate.ts.
  it('no backdrop reaches under the clock', () => {
    for (const file of ['ui/sheet', 'ui/dialog', 'ui/alert-dialog', 'draft/DraftActivitySidebar', 'draft/MobileWishlistSheet', 'draft/DraftOrderReveal', 'tour/TourGuide']) {
      expect(readFileSync(`src/components/${file}.tsx`, 'utf8'), file).not.toMatch(/fixed inset-0/)
    }
  })
  it('publishes what the keyboard hides below the visible page, but not a pinch zoom', () => {
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 844, scale: 1 })
    vi.stubGlobal('visualViewport', viewport)
    const root = document.documentElement
    const height = vi.spyOn(root, 'clientHeight', 'get').mockReturnValue(844)
    const { unmount } = renderHook(() => useVisualViewportTop())
    const hidden = (to: object) => {
      Object.assign(viewport, to)
      viewport.dispatchEvent(new Event('resize'))
      return ['--vv-top', '--vv-bottom'].map((name) => root.style.getPropertyValue(name))
    }
    expect(hidden({})).toEqual(['0px', '0px'])
    expect(hidden({ offsetTop: 260, height: 480 })).toEqual(['260px', '104px'])
    expect(hidden({ scale: 2 })).toEqual(['0px', '0px'])
    unmount()
    expect(root.style.getPropertyValue('--vv-bottom')).toBe('')
    height.mockRestore()
  })
  it('the reconnect banner uses the same bottom edge as the clock', () => {
    expect(room).toMatch(/data-connection-slot[^\n]*sticky top-\[var\(--pinned-top\)\]/)
  })
})

describe('pinned pick timer', () => {
  const teams = [{ id: 'a', name: 'Ember Knights', draftOrder: 1, picks: [] }, { id: 'b', name: 'Moss Giants', draftOrder: 2, picks: [] }]
  const bar = (props: object) => {
    cleanup()
    render(<OnTheClockHero compact teams={teams} currentTeamId="a" currentTurn={1} maxRounds={6} timeRemaining={45} timeLimit={60} draftStatus="drafting" {...props} />)
    return screen.getByTestId('on-the-clock-compact')
  }

  it('turns amber for the last 10 seconds and red for the last 5', () => {
    expect(bar({ timeRemaining: 11 }).dataset.tone).toBe('calm')
    expect(bar({ timeRemaining: 10 }).dataset.tone).toBe('amber')
    expect(bar({ timeRemaining: 5 }).dataset.tone).toBe('red')
    expect(bar({ timeRemaining: 5, draftStatus: 'paused' }).dataset.tone).toBe('calm')
    expect(bar({ timeRemaining: 0, timeLimit: 0 }).dataset.tone).toBe('calm')
  })

  it('says it is your pick in words and still names the team', () => {
    const mine = bar({ userTeamId: 'a' })
    expect(mine.dataset.tone).toBe('yours')
    expect(mine.textContent).toContain('Your pick')
    expect(mine.textContent).toContain('Ember Knights')
    expect(bar({ userTeamId: 'b' }).textContent).not.toContain('Your pick')
  })
})

describe('countdown after the phone was locked', () => {
  const T0 = Date.parse('2026-12-01T12:00:00Z')
  const show = (state: string) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state as DocumentVisibilityState)
    document.dispatchEvent(new Event('visibilitychange'))
  }
  let ahead = 0
  beforeEach(() => {
    resetServerClockForTests()
    ahead = 0
    vi.useFakeTimers({ now: T0 })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ serverTime: Date.now() + ahead }) })))
  })

  it('is right at once and follows a corrected clock', async () => {
    const { result } = renderHook(() => useDraftTimers({ turnStartedAt: new Date(T0 - 300).toISOString(), timeLimit: 60, isDrafting: true, isUserTurn: false, roomCode: 'r' }))
    await act(async () => {})
    expect(result.current.pickTimeRemaining).toBe(60)
    // Turns over on the deadline's own second (0.7 s from now), not a full second after mounting.
    act(() => { vi.advanceTimersByTime(720) })
    expect(result.current.pickTimeRemaining).toBe(59)
    // Locked for 30 s: timers did not run, only the clock moved.
    vi.setSystemTime(T0 + 30_000)
    ahead = 5000
    await act(async () => { show('visible') })
    expect(result.current.pickTimeRemaining).toBe(25)
  })

  it('makes no nomination-clock sound during a live auction lot, but still ticks the server', async () => {
    const { rerender } = renderHook(({ muted }) => useDraftTimers({ turnStartedAt: new Date(T0).toISOString(), timeLimit: 5, isDrafting: true, isUserTurn: true, muted, draftId: 'lot', roomCode: 'r' }), { initialProps: { muted: true } })
    // Two steps: the tick is only scheduled once React has shown 0:00.
    await act(async () => { await vi.advanceTimersByTimeAsync(5100) })
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(said.play).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledWith('/api/draft/lot/tick', { method: 'POST' })
    // The lot closes before the next turn arrives: the old clock must not buzz then either.
    rerender({ muted: false })
    await act(async () => {})
    expect(said.play).not.toHaveBeenCalled()
  })

  it('asks the server again at the real end when a wrong clock reached 0 too early', async () => {
    ahead = 60_000
    const { result } = renderHook(() => useDraftTimers({ turnStartedAt: new Date(T0).toISOString(), timeLimit: 60, isDrafting: true, isUserTurn: true, draftId: 'early', roomCode: 'r' }))
    const ticks = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/draft/early/tick').length
    for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(ticks()).toBeGreaterThan(0)
    ahead = 0
    await act(async () => { show('visible') })
    expect(result.current.pickTimeRemaining).toBe(58)
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    vi.mocked(fetch).mockClear()
    await act(async () => { await vi.advanceTimersByTimeAsync(50_000) })
    expect(ticks()).toBe(0)
    for (let i = 0; i < 9; i++) await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(result.current.pickTimeRemaining).toBe(0)
    expect(ticks()).toBeGreaterThan(0)
  })

  it('does not trust a reply that slept in the phone', async () => {
    await syncServerClockOffset()
    vi.stubGlobal('fetch', vi.fn(async () => {
      const serverTime = Date.now()
      vi.setSystemTime(Date.now() + 60_000)
      return { ok: true, json: async () => ({ serverTime }) }
    }))
    expect(await syncServerClockOffset({ force: true })).toBe(0)
  })
})
