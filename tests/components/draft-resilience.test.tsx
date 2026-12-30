/** Live draft room: presence, reconnect banner, tab title, auto-pick notices, resync and the phone team strip. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'

const { notify } = vi.hoisted(() => ({ notify: { info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/notifications', () => ({ notify }))
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play: vi.fn() } }))
vi.mock('@/lib/server-clock', () => ({ getServerClockOffsetMs: () => 0, isServerClockSynced: () => true, syncServerClockOffset: async () => 0, SERVER_CLOCK_MAX_AGE_MS: 300000 }))

import { PresenceRow } from '@/components/draft/room/PresenceRow'
import { ReconnectingBanner } from '@/components/draft/room/ReconnectingBanner'
import { TeamsStrip } from '@/components/draft/room/TeamsStrip'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { createMockDraft, type MockPokemon } from '@/lib/mock-draft/engine'
import { ConnectionPill } from '@/components/draft/ConnectionStatus'
import { useDraftTimers } from '@/hooks/useDraftTimers'
import { useRoomConnection } from '@/hooks/useRoomConnection'
import { AUTO_PICK_CHECKS_MS, useOwnAutoPicks } from '@/hooks/useOwnAutoPicks'
import { useTurnTitleFlash } from '@/hooks/useTurnTitleFlash'
import { announceAutoPick, autoPickNotice, autoPickToastId, claimAutoPickNotice, pickFromTick } from '@/lib/auto-pick-notice'
import type { OwnAutoPick } from '@/lib/auto-pick-reason'
import { presenceRows, uniquePicks } from '@/lib/draft-resync'

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); localStorage.clear() })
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

describe('room connection', () => {
  type Channel = Parameters<typeof useRoomConnection>[0]
  const start = (channel: Channel) => renderHook(({ channel, stale }) => useRoomConnection(channel, stale), { initialProps: { channel, stale: false } })
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

  it('says connecting on the first connection, waits a second on a drop, and is live again on rejoin', () => {
    const { result, rerender } = start('disconnected')
    wait(5000)
    expect(result.current).toBe('connecting')
    rerender({ channel: 'connected', stale: false })
    expect(result.current).toBe('live')
    rerender({ channel: 'reconnecting', stale: false })
    wait(900)
    expect(result.current).toBe('live')
    wait(100)
    expect(result.current).toBe('reconnecting')
    rerender({ channel: 'failed', stale: false })
    expect(result.current).toBe('reconnecting')
    rerender({ channel: 'connected', stale: false })
    expect(result.current).toBe('live')
  })

  it('a first connection that failed is not "connecting" for ever', () => {
    expect(start('failed').result.current).toBe('reconnecting')
  })

  it('is offline at once without a network, and reconnecting until the room has refetched', () => {
    const { result, rerender } = start('connected')
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(result.current).toBe('offline')
    rerender({ channel: 'connected', stale: true })
    online.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(result.current).toBe('reconnecting')
    rerender({ channel: 'connected', stale: false })
    expect(result.current).toBe('live')
  })

  it('the banner says whether picks wait, and retries', () => {
    const onRetry = vi.fn()
    const view = render(<ReconnectingBanner state="reconnecting" picksWait={false} onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting… You can still pick.')
    fireEvent.click(screen.getByRole('button', { name: 'Retry now' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    view.rerender(<ReconnectingBanner state="offline" picksWait onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Offline. Picks wait for a refresh.')
  })

  it('the pill has one label per state', () => {
    const states = { live: 'Live', connecting: 'Connecting…', reconnecting: 'Reconnecting…', offline: 'Offline' } as const
    for (const [state, label] of Object.entries(states)) {
      const { container, unmount } = render(<ConnectionPill state={state as keyof typeof states} />)
      expect(container).toHaveTextContent(new RegExp(`^${label}$`))
      unmount()
    }
  })
})

describe('tab title', () => {
  it('flashes while the tab is in the background and comes back after the pick', () => {
    document.title = 'Draft ABC123'
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const { rerender, unmount } = renderHook(({ on }) => useTurnTitleFlash(on), { initialProps: { on: false } })
    expect(document.title).toBe('Draft ABC123')
    rerender({ on: true })
    expect(document.title).toBe('(!) Your pick – DraftPokemon')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(document.title).toBe('Draft ABC123')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(document.title).toContain('Your pick')
    focus.mockReturnValue(true)
    act(() => { vi.advanceTimersByTime(3000) })
    expect(document.title).toContain('Your pick')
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
    expect(autoPickNotice({ name: 'garchomp', source: 'queue', own: false }).message).toBe('Garchomp was auto-picked.')
  })
  it('names the actual team to everyone else', () => {
    expect(autoPickNotice({ name: 'garchomp', own: false, teamName: 'Ember Knights' }).message).toBe('Garchomp was auto-picked for Ember Knights.')
  })
  it('announces a pick once, however long ago, and an undone turn again because its new pick has a new id', () => {
    expect(claimAutoPickNotice('d4')).toBe(true)
    act(() => { vi.advanceTimersByTime(3_600_000) })
    expect(claimAutoPickNotice('d4')).toBe(false)
    expect(claimAutoPickNotice('d4-redo')).toBe(true)
  })
  it('guesses no source: without one the message is neutral', () => {
    expect(autoPickNotice({ name: 'garchomp', own: true }).message).toBe('Time ran out before you picked.')
    expect(autoPickNotice({ name: 'garchomp', own: true, reason: 'auto_draft' }).message).toBe('Instant queue picks are on.')
    expect(autoPickNotice({ name: 'garchomp', source: 'queue', own: true, reason: 'auto_draft' }).message).toContain('your queue')
  })
  it('lets the reply that knows the source through after a neutral notice, never the other way round', () => {
    expect(claimAutoPickNotice('e1')).toBe(true)
    expect(claimAutoPickNotice('e1', true)).toBe(true)
    expect(claimAutoPickNotice('e1', true)).toBe(false)
    expect(claimAutoPickNotice('e2', true)).toBe(true)
    expect(claimAutoPickNotice('e2')).toBe(false)
  })
  it('replaces the neutral notice when the room saw the pick before the tick reply', async () => {
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => {
      claimAutoPickNotice('race-7') // the room's own-team watcher wins the race
      return { ok: true, json: async () => ({ action: 'auto_picked', detail: 'garchomp', source: 'queue', turn: 7, pickId: 'race-7', teamId: 'a' }) }
    }))
    renderHook(() => useDraftTimers({ turnStartedAt: '2026-12-29T11:59:00Z', timeLimit: 30, isDrafting: true, isUserTurn: true, viewerTeamId: 'a', draftId: 'race', roomCode: 'ABC' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(notify.info).toHaveBeenCalledWith('Garchomp was auto-picked for you', expect.stringContaining('your queue'), expect.objectContaining({ duration: 10000, id: autoPickToastId('race-7') }))
  })

  it('says what the server picked once, and never posts two ticks in parallel', async () => {
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ action: 'auto_picked', detail: 'garchomp', source: 'best_available', turn: 7, pickId: 'timer-7', teamId: 'a' }) }))
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useDraftTimers({
      turnStartedAt: '2026-12-29T11:59:00Z', timeLimit: 30, isDrafting: true, isUserTurn: true, viewerTeamId: 'a', draftId: 'timer-draft', roomCode: 'ABC',
    }))
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    // A second trigger for the same turn neither posts in parallel nor repeats the toast.
    await act(async () => { await Promise.all([result.current.handleAutoSkip(), result.current.handleAutoSkip()]) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(notify.info).toHaveBeenCalledTimes(1)
    expect(notify.info).toHaveBeenCalledWith('Garchomp was auto-picked for you', expect.stringContaining('best available'), expect.objectContaining({ duration: 10000, id: autoPickToastId('timer-7') }))
  })
})

describe('auto-pick notices when ticks race', () => {
  // Alpha times out, then Beta at once: two committed picks, whoever asked for the tick.
  const first = { action: 'auto_picked', detail: 'garchomp', turn: 7, pickId: 'x7', teamId: 'a', pokemonId: '445' }
  const second = { action: 'auto_picked', detail: 'eevee', turn: 8, pickId: 'x8', teamId: 'b', pokemonId: '133' }
  const row = (p: typeof first) => ({ id: p.pickId, team_id: p.teamId, pokemon_id: p.pokemonId, pokemon_name: p.detail })
  const names = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]
  /** The server's private record, as /api/draft/[id]/auto-picks answers it. null = the request fails. */
  let records: OwnAutoPick[] | null = []
  const serveRecords = () => {
    const mock = vi.fn(async (_url: string) => ({ ok: records !== null, json: async () => ({ picks: records }) }))
    vi.stubGlobal('fetch', mock)
    return mock
  }
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  beforeEach(() => { records = [] })
  const personal = () => notify.info.mock.calls.filter(c => String(c[0]).includes('for you')).map(c => c[0])

  // The reply can name a pick for the other team, because the draft moved on before this client's tick ran.
  it.each(['a', 'b'])('gives team %s exactly one personal notice, its own, out of order and across a reconnect', async viewerTeamId => {
    const tag = (p: typeof first) => ({ ...p, pickId: `${viewerTeamId}-${p.pickId}` })
    const [one, two] = [tag(first), tag(second)]
    const reply = (p: typeof first) => announceAutoPick(
      pickFromTick({ ...p, ...(p.teamId === viewerTeamId && { source: 'queue' as const }) })!,
      { viewerTeamId, teamName: names.find(t => t.id === p.teamId)!.name })
    records = [one, two].filter(p => p.teamId === viewerTeamId).map(p => ({ pickId: p.pickId, reason: 'timeout', source: 'queue' }))
    serveRecords()
    const room = renderHook(({ picks }) => useOwnAutoPicks({ picks, teamId: viewerTeamId, draftId: 'd1', connected: true }), { initialProps: { picks: [] as ReturnType<typeof row>[] } })

    reply(two) // the later pick's reply lands first
    room.rerender({ picks: [row(one), row(two)] }) // then the refreshed draft, with both
    await wait(AUTO_PICK_CHECKS_MS[0])
    reply(one)
    room.rerender({ picks: [] }) // reconnect: a stale snapshot, then the full one again
    room.rerender({ picks: [row(one), row(two)] })
    reply(one); reply(two)
    await wait(30_000)

    const mine = viewerTeamId === 'a' ? 'Garchomp' : 'Eevee'
    expect(new Set(personal())).toEqual(new Set([`${mine} was auto-picked for you`]))
    // At most the neutral notice and the sourced one that replaces it, under one toast id.
    const ids = notify.info.mock.calls.filter(c => String(c[0]).includes('for you')).map(c => c[2].id)
    expect(new Set(ids).size).toBe(1)
    const rival = viewerTeamId === 'a' ? 'Eevee was auto-picked for Beta.' : 'Garchomp was auto-picked for Alpha.'
    expect(notify.info.mock.calls.filter(c => c[1] === rival)).toHaveLength(1)
  })

  it('does not tell the player on the clock that they got a pick committed for another team', async () => {
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ...second, pickId: 'late-8' }) })))
    renderHook(() => useDraftTimers({ turnStartedAt: '2026-12-29T11:59:00Z', timeLimit: 30, isDrafting: true, isUserTurn: true, viewerTeamId: 'a', teams: names, draftId: 'late', roomCode: 'ABC' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(notify.info).toHaveBeenCalledExactlyOnceWith('Auto-pick', 'Eevee was auto-picked for Beta.', expect.objectContaining({ duration: 4000, id: autoPickToastId('late-8') }))
  })

  type Row = ReturnType<typeof row>
  const watch = (picks: Row[], draftId: string | undefined = 'd1') => renderHook((p: { picks: Row[]; connected?: boolean }) => useOwnAutoPicks({ connected: true, ...p, teamId: 'a', draftId }), { initialProps: { picks } as { picks: Row[]; connected?: boolean } })
  const made = (pickId: string, detail = 'garchomp') => row({ ...first, pickId, detail })

  it('calls a pick an auto-pick only when the server recorded it, whatever this clock says', async () => {
    const fetchMock = serveRecords()
    const room = watch([])
    room.rerender({ picks: [made('own-1')] })
    await wait(60_000)
    expect(notify.info).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls).toEqual(AUTO_PICK_CHECKS_MS.map(() => ['/api/draft/d1/auto-picks'])) // and it stops asking
    // The record can land after the pick.
    room.rerender({ picks: [made('own-1'), made('srv-1', 'eevee')] })
    await wait(AUTO_PICK_CHECKS_MS[0])
    expect(notify.info).not.toHaveBeenCalled()
    records = [{ pickId: 'srv-1', reason: 'auto_draft', source: 'queue' }]
    await wait(AUTO_PICK_CHECKS_MS[1])
    expect(notify.info).toHaveBeenCalledExactlyOnceWith('Eevee was auto-picked for you', expect.stringContaining('Instant queue picks are on'), expect.objectContaining({ id: autoPickToastId('srv-1') }))
  })

  it('reports what was picked while offline, and an empty snapshot never turns old picks into news', async () => {
    records = [{ pickId: 'old-1', reason: 'timeout' }, { pickId: 'gone-1', reason: 'timeout' }]
    serveRecords()
    const room = watch([made('old-1')])
    room.rerender({ picks: [] })
    room.rerender({ picks: [made('old-1'), made('gone-1', 'eevee')] })
    await wait(60_000)
    expect(personal()).toEqual(['Eevee was auto-picked for you'])
  })

  it('asks again after a failed request instead of losing the notice', async () => {
    records = null
    serveRecords()
    const room = watch([])
    room.rerender({ picks: [made('net-1')] })
    await wait(60_000)
    records = [{ pickId: 'net-1', reason: 'timeout' }]
    room.rerender({ picks: [made('net-1')] })
    await wait(AUTO_PICK_CHECKS_MS[0])
    expect(personal()).toHaveLength(1)
  })

  it('finishes the checks after a reconnect that brings the same picks back', async () => {
    records = null // offline: every request fails
    const fetchMock = serveRecords()
    const picks = [made('same-1')]
    const room = watch([])
    room.rerender({ picks, connected: false })
    await wait(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(AUTO_PICK_CHECKS_MS.length)
    records = [{ pickId: 'same-1', reason: 'timeout' }]
    room.rerender({ picks, connected: true })
    await wait(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(AUTO_PICK_CHECKS_MS.length + 1)
    expect(personal()).toEqual(['Garchomp was auto-picked for you'])
    // Answered: later drops ask nothing.
    room.rerender({ picks, connected: false })
    room.rerender({ picks, connected: true })
    await wait(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(AUTO_PICK_CHECKS_MS.length + 1)
  })

  it('asks nothing for a guest, whose record has no reader, or about a rival\'s pick', async () => {
    const fetchMock = serveRecords()
    renderHook((p: { picks: Row[] }) => useOwnAutoPicks({ ...p, teamId: 'a', draftId: undefined, connected: true }), { initialProps: { picks: [] as Row[] } }).rerender({ picks: [made('guest-1')] })
    watch([]).rerender({ picks: [row({ ...second, pickId: 'rival-1' })] })
    await wait(60_000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never brings back a closed notice: not for a late reply, a reconnect or a reload', async () => {
    records = [{ pickId: 'shut-1', reason: 'timeout' }]
    serveRecords()
    const room = watch([])
    room.rerender({ picks: [made('shut-1')] })
    await wait(AUTO_PICK_CHECKS_MS[0])
    notify.info.mock.calls[0][2].onClose()
    announceAutoPick(pickFromTick({ ...first, pickId: 'shut-1', source: 'queue' })!, { viewerTeamId: 'a' })
    room.rerender({ picks: [] })
    room.rerender({ picks: [made('shut-1')] })
    await wait(60_000)
    expect(notify.info).toHaveBeenCalledTimes(1)
    // A reload starts with empty memory.
    vi.resetModules()
    const reloaded = await import('@/lib/auto-pick-notice')
    expect(reloaded.claimAutoPickNotice('shut-1', true)).toBe(false)
    expect(reloaded.claimAutoPickNotice('shut-2', true)).toBe(true)
  })

  it('keeps a notice closed when storage is full: old ids still read, new ones no longer save', () => {
    localStorage.setItem('draft:auto-pick-closed', JSON.stringify(['earlier-1']))
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    announceAutoPick(pickFromTick({ ...first, pickId: 'full-1' })!, { viewerTeamId: 'a' }) // the neutral notice
    notify.info.mock.calls[0][2].onClose()
    // Without the closed id, the sourced reply would replace the neutral notice and open it again.
    announceAutoPick(pickFromTick({ ...first, pickId: 'full-1', source: 'queue' })!, { viewerTeamId: 'a' })
    expect(notify.info).toHaveBeenCalledTimes(1)
    expect(claimAutoPickNotice('earlier-1', true)).toBe(false)
  })

  it('takes the reason from the committed pick in the reply', () => {
    announceAutoPick(pickFromTick({ ...first, pickId: 'why-1', source: 'queue', reason: 'auto_draft' })!, { viewerTeamId: 'a' })
    expect(notify.info.mock.calls[0][1]).toContain('Instant queue picks are on')
  })
})

describe('mock draft timer', () => {
  const pool: MockPokemon[] = [['1', 'bulbasaur', 5], ['2', 'garchomp', 20], ['3', 'eevee', 8], ...Array.from({ length: 40 }, (_, i) => [String(i + 10), `filler${i}`, 4] as const)]
    .map(([id, name, cost]) => ({ id, name, cost, types: ['normal'], bst: 400 }) as MockPokemon)
  const start = (queue: string[]) => {
    const state = createMockDraft({ formatId: 'vgc-reg-md', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, timerSeconds: 5, userSeat: 0, difficulty: 'normal', seed: 1 } as Parameters<typeof createMockDraft>[0], pool)
    const onStateChange = vi.fn()
    render(<MockBoard state={{ ...state, queue, clock: { turn: 1, deadline: Date.now() + 5000 } }} onStateChange={onStateChange} />)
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
  it('puts NEXT first on the line under the name, at the card edge that is always in view', () => {
    render(<TeamsStrip variant="chips" teams={strip} maxPicks={6} currentTeamId="t1" nextUpIds={['t2', 't3']} picksUntilViewer={null} pokemonById={new Map()} />)
    const badge = within(screen.getByTestId('team-chip-t2')).getByText('Next')
    expect(badge.nextElementSibling).toHaveAttribute('data-testid', 'team-slots')
    expect(badge.className).toContain('shrink-0')
  })
  it.each(['Lagoon Lancers', 'Emerald Lightning Riders'])('keeps the whole name, You and Now for %s', name => {
    render(<TeamsStrip variant="chips" teams={[{ ...strip[0], name }, strip[1]]} maxPicks={6} currentTeamId="t1" viewerTeamId="t1" nextUpIds={['t2']} picksUntilViewer={0} pokemonById={new Map()} />)
    const chip = within(screen.getByTestId('team-chip-t1'))
    // The name has the first line to itself: no avatar and no status beside it.
    expect(chip.getByText(name).parentElement).toHaveTextContent(new RegExp(`^${name}$`))
    expect(chip.getByText('You')).toBeInTheDocument()
    expect(chip.getByText('Now')).toBeInTheDocument()
    // The top banner already says it is your turn.
    expect(screen.queryByText("You're on the clock")).toBeNull()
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
