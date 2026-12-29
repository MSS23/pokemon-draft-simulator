/** Live draft room: presence, reconnect banner, tab title, auto-pick notices, resync and the phone team strip. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'

const { notify } = vi.hoisted(() => ({ notify: { info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/notifications', () => ({ notify }))
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play: vi.fn() } }))
vi.mock('@/lib/server-clock', () => ({ getServerClockOffsetMs: () => 0, syncServerClockOffset: async () => 0, SERVER_CLOCK_MAX_AGE_MS: 300000 }))

import { PresenceRow } from '@/components/draft/room/PresenceRow'
import { ReconnectingBanner } from '@/components/draft/room/ReconnectingBanner'
import { TeamsStrip } from '@/components/draft/room/TeamsStrip'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { createMockDraft, type MockPokemon } from '@/lib/mock-draft/engine'
import { useDraftTimers } from '@/hooks/useDraftTimers'
import { useTurnTitleFlash } from '@/hooks/useTurnTitleFlash'
import { autoPickNotice, autoPickToastId, claimAutoPickNotice } from '@/lib/auto-pick-notice'
import { presenceRows, uniquePicks } from '@/lib/draft-resync'

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const teams = [{ id: 'b', name: 'Beta', draftOrder: 2 }, { id: 'a', name: 'Alpha', draftOrder: 1 }, { id: 'c', name: 'Gamma', draftOrder: 3 }]
const participants = [{ userId: 'u1', team_id: 'a' }, { userId: 'u2', team_id: 'b' }, { userId: 'u3', team_id: 'c' }]
const base = { teams, participants, onlineUsers: new Set(['u1', 'u2']), connected: true, browserOnline: true, viewerTeamId: 'a', currentTeamId: 'b' }

describe('presence', () => {
  it('shows online, away, you and who is on the clock in draft order', () => {
    render(<PresenceRow rows={presenceRows(base)} />)
    expect(screen.getByText('2/3 online')).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(rows.map(r => r.getAttribute('data-presence'))).toEqual(['online', 'online', 'away'])
    expect(rows[0]).toHaveTextContent('Alpha(you)')
    expect(rows[1]).toHaveTextContent('On the clock')
    expect(rows[2]).toHaveTextContent('Gammaaway')
  })

  it('claims nothing about the others while the live channel is down', () => {
    const rows = presenceRows({ ...base, connected: false })
    expect(rows.map(r => r.presence)).toEqual(['online', 'unknown', 'unknown'])
    render(<PresenceRow rows={rows} />)
    expect(screen.getByText('Checking who is online')).toBeInTheDocument()
    expect(presenceRows({ ...base, connected: false, browserOnline: false })[0].presence).toBe('away')
  })
})

describe('reconnecting banner', () => {
  it('stays quiet on the first connection, shows on a drop and clears on rejoin', () => {
    const onRetry = vi.fn()
    const view = render(<ReconnectingBanner offline={false} connected={false} onRetry={onRetry} />)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.queryByRole('alert')).toBeNull()
    view.rerender(<ReconnectingBanner offline={false} connected onRetry={onRetry} />)
    view.rerender(<ReconnectingBanner offline={false} connected={false} onRetry={onRetry} />)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting…')
    fireEvent.click(screen.getByRole('button', { name: 'Retry now' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    view.rerender(<ReconnectingBanner offline={false} connected onRetry={onRetry} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows at once when the browser is offline', () => {
    render(<ReconnectingBanner offline connected onRetry={() => {}} />)
    expect(screen.getByRole('alert')).toHaveTextContent('You can pick again once the draft has refreshed')
  })
})

describe('tab title', () => {
  it('flashes while the tab is in the background and comes back after the pick', () => {
    document.title = 'Draft ABC123'
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const { rerender, unmount } = renderHook(({ on }) => useTurnTitleFlash(on), { initialProps: { on: false } })
    expect(document.title).toBe('Draft ABC123')
    rerender({ on: true })
    expect(document.title).toBe('● Your pick! Draft ABC123')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(document.title).toBe('Draft ABC123')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(document.title).toContain('Your pick!')
    focus.mockReturnValue(true)
    act(() => { vi.advanceTimersByTime(3000) })
    expect(document.title).toContain('Your pick!')
    rerender({ on: false })
    expect(document.title).toBe('Draft ABC123')
    rerender({ on: true })
    unmount()
    expect(document.title).toBe('Draft ABC123')
    act(() => { vi.advanceTimersByTime(3000) })
    expect(document.title).toBe('Draft ABC123')
  })
})

describe('resync', () => {
  const pick = (id: string, pokemon_id: string, pick_order: number) => ({ id, pokemon_id, pick_order })
  it('never shows a pick, a Pokemon or a turn twice, and is idempotent', () => {
    const once = uniquePicks([pick('p2', '6', 2), pick('p1', '3', 1), pick('p1', '3', 1), pick('p9', '3', 3), pick('p1', '3', 1)])
    expect(once.map(p => p.id)).toEqual(['p1', 'p2'])
    expect(uniquePicks([...once, ...once])).toEqual(once)
  })
  it('keeps imported picks that share order 0', () => {
    expect(uniquePicks([pick('a', '1', 0), pick('b', '2', 0)])).toHaveLength(2)
  })
  it('keeps two different picks that got the same order', () => {
    expect(uniquePicks([pick('a', '1', 7), pick('b', '2', 7), pick('a', '1', 7)]).map(p => p.id)).toEqual(['a', 'b'])
  })
})

describe('auto-pick notice', () => {
  it('names the source for the viewer and keeps a rival queue private', () => {
    expect(autoPickNotice({ name: 'charizard-mega-y', source: 'queue', own: true })).toEqual({
      title: 'Mega Charizard Y was auto-picked for you', message: 'Time ran out, so we took the first available Pokémon in your queue.' })
    expect(autoPickNotice({ name: 'garchomp', source: 'best_available', own: true }).message).toContain('best available you can afford, by points')
    expect(autoPickNotice({ name: 'garchomp', source: 'queue', own: false }).message).toBe('Time ran out. Garchomp was auto-picked.')
  })
  it('announces a turn once', () => {
    expect(claimAutoPickNotice('d', 4, { now: 0 })).toBe(true)
    expect(claimAutoPickNotice('d', 4, { now: 1000 })).toBe(false)
    expect(claimAutoPickNotice('d', 5, { now: 1000 })).toBe(true)
    expect(claimAutoPickNotice('d', 4, { now: 31_000 })).toBe(true)
  })
  it('guesses no source: without one the message is neutral', () => {
    expect(autoPickNotice({ name: 'garchomp', own: true }).message).toBe('Time ran out before you picked.')
    expect(autoPickNotice({ name: 'garchomp', own: true, reason: 'auto_draft' }).message).toBe('Auto-draft is on.')
    expect(autoPickNotice({ name: 'garchomp', source: 'queue', own: true, reason: 'auto_draft' }).message).toContain('your queue')
  })
  it('lets the reply that knows the source through after a neutral notice, never the other way round', () => {
    expect(claimAutoPickNotice('e', 1, { now: 0 })).toBe(true)
    expect(claimAutoPickNotice('e', 1, { sourced: true, now: 100 })).toBe(true)
    expect(claimAutoPickNotice('e', 1, { sourced: true, now: 200 })).toBe(false)
    expect(claimAutoPickNotice('e', 2, { sourced: true, now: 0 })).toBe(true)
    expect(claimAutoPickNotice('e', 2, { now: 100 })).toBe(false)
  })
  it('replaces the neutral notice when the room saw the pick before the tick reply', async () => {
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => {
      claimAutoPickNotice('race', 7) // the room's own-team watcher wins the race
      return { ok: true, json: async () => ({ action: 'auto_picked', detail: 'garchomp', source: 'queue', turn: 7 }) }
    }))
    renderHook(() => useDraftTimers({ turnStartedAt: '2026-12-29T11:59:00Z', timeLimit: 30, isDrafting: true, isUserTurn: true, draftId: 'race', roomCode: 'ABC' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(notify.info).toHaveBeenCalledWith('Garchomp was auto-picked for you', expect.stringContaining('your queue'), { duration: 10000, id: autoPickToastId('race', 7) })
  })

  it('says what the server picked once, and never posts two ticks in parallel', async () => {
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ action: 'auto_picked', detail: 'garchomp', source: 'best_available', turn: 7 }) }))
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useDraftTimers({
      turnStartedAt: '2026-12-29T11:59:00Z', timeLimit: 30, isDrafting: true, isUserTurn: true, draftId: 'timer-draft', roomCode: 'ABC',
    }))
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    // A second trigger for the same turn neither posts in parallel nor repeats the toast.
    await act(async () => { await Promise.all([result.current.handleAutoSkip(), result.current.handleAutoSkip()]) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(notify.info).toHaveBeenCalledTimes(1)
    expect(notify.info).toHaveBeenCalledWith('Garchomp was auto-picked for you', expect.stringContaining('best available'), { duration: 10000, id: autoPickToastId('timer-draft', 7) })
  })
})

describe('mock draft timer', () => {
  const pool: MockPokemon[] = [['1', 'bulbasaur', 5], ['2', 'garchomp', 20], ['3', 'eevee', 8], ...Array.from({ length: 40 }, (_, i) => [String(i + 10), `filler${i}`, 4] as const)]
    .map(([id, name, cost]) => ({ id, name, cost, types: ['normal'], bst: 400 }) as MockPokemon)
  const start = (queue: string[]) => {
    const state = createMockDraft({ formatId: 'vgc-reg-md', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, timerSeconds: 5, userSeat: 0, difficulty: 'normal', seed: 1 } as Parameters<typeof createMockDraft>[0], pool)
    const onStateChange = vi.fn()
    render(<MockBoard state={{ ...state, queue }} onStateChange={onStateChange} />)
    act(() => { vi.advanceTimersByTime(5500) })
    return onStateChange.mock.calls[0][0].picks[0].pokemonId
  }
  it('drafts the first queued Pokemon and says so', () => {
    expect(start(['3', '2'])).toBe('3')
    expect(notify.info).toHaveBeenCalledWith('Eevee was auto-picked for you', expect.stringContaining('your queue'), expect.anything())
  })
  it('falls back to the best available by points', () => {
    expect(start([])).toBe('2')
    expect(notify.info).toHaveBeenCalledWith('Garchomp was auto-picked for you', expect.stringContaining('best available'), expect.anything())
  })
})

describe('team strip on phones', () => {
  const strip = Array.from({ length: 6 }, (_, i) => ({ id: `t${i + 1}`, name: `A Very Long Team Name ${i + 1}`, draftOrder: i + 1, picks: [], pickTurns: [], pickCosts: [], budgetRemaining: 100 }))
  it('puts NEXT straight after the team name', () => {
    render(<TeamsStrip variant="chips" teams={strip} maxPicks={6} currentTeamId="t1" nextUpIds={['t2', 't3']} picksUntilViewer={null} pokemonById={new Map()} />)
    const badge = within(screen.getByTestId('team-chip-t2')).getByText('Next')
    expect(badge.previousElementSibling).toHaveTextContent('A Very Long Team Name 2')
    expect(badge.className).toContain('shrink-0')
    expect(badge.previousElementSibling?.className).not.toContain('flex-1')
  })
  it('scrolls so the team on the clock and the next one are both in view', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.parentElement ? [...this.parentElement.children].indexOf(this) * 172 : 0
    })
    const props = { variant: 'chips' as const, teams: strip, maxPicks: 6, picksUntilViewer: null, pokemonById: new Map() }
    const { container, rerender } = render(<TeamsStrip {...props} currentTeamId="t4" nextUpIds={['t5']} />)
    const list = container.querySelector('ol') as HTMLElement
    expect(list.scrollLeft).toBe(3 * 172)
    // The snake turned back: the next team is on the left.
    rerender(<TeamsStrip {...props} currentTeamId="t4" nextUpIds={['t3']} />)
    expect(list.scrollLeft).toBe(2 * 172)
    expect(screen.queryByTestId('next-team')).toBeNull()
    // Team 5 is full, so 6 is next: its card is off screen and the header names it.
    rerender(<TeamsStrip {...props} currentTeamId="t4" nextUpIds={['t6', 't1']} />)
    expect(list.scrollLeft).toBe(3 * 172)
    expect(screen.getByTestId('next-team')).toHaveTextContent('Next: A Very Long Team Name 6')
    expect(screen.getByTestId('next-team').className).not.toMatch(/truncate|line-clamp/)
    // The same with the full teams on the left.
    rerender(<TeamsStrip {...props} currentTeamId="t4" nextUpIds={['t1']} />)
    expect(list.scrollLeft).toBe(3 * 172)
    expect(screen.getByTestId('next-team')).toHaveTextContent('Next: A Very Long Team Name 1')
  })
  it('says the team on the clock is also next at the end of a snake round', () => {
    const props = { variant: 'chips' as const, teams: strip, maxPicks: 6, picksUntilViewer: null, pokemonById: new Map() }
    render(<TeamsStrip {...props} currentTeamId="t6" nextUpIds={['t6', 't5']} />)
    const chip = within(screen.getByTestId('team-chip-t6'))
    expect(chip.getByText('Now')).toBeInTheDocument()
    expect(chip.getByText('Next')).toBeInTheDocument()
    expect(within(screen.getByTestId('team-chip-t5')).getByText('2nd')).toBeInTheDocument()
    expect(screen.queryByTestId('next-team')).toBeNull()
  })
})
