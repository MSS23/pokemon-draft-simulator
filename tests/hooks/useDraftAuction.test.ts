import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

type Status = 'SUBSCRIBED' | 'CLOSED' | 'CHANNEL_ERROR' | 'TIMED_OUT'
interface FakeChannel {
  onChange: (payload: unknown) => void
  onStatus: (status: Status) => void
}

const h = vi.hoisted(() => {
  const channels: FakeChannel[] = []
  const removeChannel = vi.fn((ch: FakeChannel) => ch.onStatus?.('CLOSED'))
  return {
    channels,
    removeChannel,
    draft: {
      getDraftState: vi.fn(async () => ({ draft: { id: 'draft-uuid' } })),
      getCurrentAuction: vi.fn(async (): Promise<unknown> => null),
      placeBid: vi.fn(async () => {}),
      resolveAuction: vi.fn(async () => {}),
    },
    supabase: {
      channel: vi.fn(() => {
        const ch = {
          on(_e: string, _f: unknown, cb: (p: unknown) => void) { ch.onChange = cb; return ch },
          subscribe(cb: (s: Status) => void) { ch.onStatus = cb; return ch },
        } as unknown as FakeChannel & { on: unknown; subscribe: unknown }
        channels.push(ch)
        return ch
      }),
      removeChannel,
    },
  }
})

vi.mock('@/lib/draft-service', () => ({ DraftService: h.draft }))
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify }))
vi.mock('@/lib/server-clock', () => ({ syncServerClockOffset: async () => 0, getServerClockOffsetMs: () => 0 }))
vi.mock('@/lib/supabase', () => ({
  supabase: h.supabase,
  prepareRealtimeAuth: async () => ({ token: 't', signedIn: true }),
}))

import { useDraftAuction } from '@/hooks/useDraftAuction'
import { useLotClock } from '@/hooks/useLotClock'
import { auctionNominatorTeamId } from '@/utils/draft'

const team = (n: number) => ({ id: `t${n}`, name: `Team P${n}`, userName: `p${n}`, draftOrder: n, picks: [], budgetRemaining: 100, pickCosts: [] })
const teams = [team(1), team(2), team(3)]
const sableye = { id: 'a5', pokemon_id: '302', pokemon_name: 'Sableye', nominated_by: 't1', current_bid: 10, current_bidder: 't1', auction_end: new Date(Date.now() + 30_000).toISOString(), status: 'active' as const }

/** The lot and its clock, put together as RoomClock does. */
const useLot = (params: Parameters<typeof useDraftAuction>[0]) => {
  const auction = useDraftAuction(params)
  return { ...auction, auctionTimeRemaining: useLotClock(auction.currentAuction, auction.auctionPausedAt) }
}

const render = () => renderHook(({ draftStatus }) => useLot({
  isAuctionDraft: true, roomCode: 'ABCDEF', userId: 'u2', draftStatus, currentTurn: 7,
  teams, userTeam: teams[1], selectedPokemon: null, setSelectedPokemon: () => {},
}), { initialProps: { draftStatus: 'drafting' as 'drafting' | 'paused' } })
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })

describe('useDraftAuction live channel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.channels.length = 0
    h.supabase.channel.mockClear()
    h.removeChannel.mockClear()
    h.draft.getCurrentAuction.mockReset().mockResolvedValue(null)
    h.draft.getDraftState.mockReset().mockResolvedValue({ draft: { id: 'draft-uuid' } })
  })
  afterEach(() => vi.useRealTimers())

  it('rejoins after the server closes the channel and loads the auction nominated meanwhile', async () => {
    const { result } = render()
    await flush()
    expect(h.channels).toHaveLength(1)
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    expect(result.current.currentAuction).toBeNull()

    // Realtime drops the private channel (Clerk token expired); a nomination follows with no event.
    h.draft.getCurrentAuction.mockResolvedValue(sableye)
    await act(async () => { h.channels[0].onStatus('CLOSED') })
    expect(result.current.currentAuction).toBeNull()

    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(h.channels).toHaveLength(2)
    await act(async () => { h.channels[1].onStatus('SUBSCRIBED') })
    await flush()
    expect(result.current.currentAuction?.pokemon_name).toBe('Sableye')
  })

  it('finds a bid whose event was lost, within 15 seconds', async () => {
    h.draft.getCurrentAuction.mockResolvedValue(sableye)
    const { result } = render()
    await flush()
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    h.draft.getCurrentAuction.mockResolvedValue({ ...sableye, current_bid: 11, current_bidder: 't2' })
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(result.current.currentAuction?.current_bid).toBe(11)
  })

  it('keeps retrying when the rejoin itself fails (network down), and shows the bid made meanwhile', async () => {
    const { result } = render()
    await flush()
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })

    // Offline: the socket drops and the draft lookup of the first rejoin fails.
    h.draft.getDraftState.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    h.draft.getCurrentAuction.mockResolvedValue({ ...sableye, current_bid: 11, current_bidder: 't2' })
    await act(async () => { h.channels[0].onStatus('CHANNEL_ERROR') })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(h.channels).toHaveLength(1) // that attempt failed
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(h.channels).toHaveLength(2) // the next one joined
    await act(async () => { h.channels[1].onStatus('SUBSCRIBED') })
    await flush()
    expect(result.current.currentAuction?.current_bid).toBe(11)
  })

  it('rejoins on the browser online event after the bounded retries ran out', async () => {
    render()
    await flush()
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    h.draft.getDraftState.mockRejectedValue(new TypeError('Failed to fetch'))
    await act(async () => { h.channels[0].onStatus('CHANNEL_ERROR') })
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(h.channels).toHaveLength(1)
    const calls = h.draft.getDraftState.mock.calls.length

    h.draft.getDraftState.mockResolvedValue({ draft: { id: 'draft-uuid' } })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(h.draft.getDraftState.mock.calls.length).toBe(calls + 1)
    expect(h.channels).toHaveLength(2)

    // A healthy channel is left alone by a later online event.
    await act(async () => { h.channels[1].onStatus('SUBSCRIBED') })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(h.channels).toHaveLength(2)
  })

  it('does not rejoin when the hook itself removes the channel', async () => {
    const { unmount } = render()
    await flush()
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(h.removeChannel).toHaveBeenCalledTimes(1)
    expect(h.channels).toHaveLength(1)
  })

  it('a fetch that started before a live event does not overwrite it', async () => {
    const { result } = render()
    await flush()
    let release: (v: unknown) => void = () => {}
    h.draft.getCurrentAuction.mockReturnValue(new Promise(r => { release = r }))
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    await act(async () => { h.channels[0].onChange({ eventType: 'INSERT', new: sableye }) })
    await act(async () => { release(null) })
    expect(result.current.currentAuction?.id).toBe('a5')
  })

  it('does not replace a newer refresh with an older response', async () => {
    const { result } = render()
    await flush()
    let release: (v: unknown) => void = () => {}
    h.draft.getCurrentAuction.mockReturnValueOnce(new Promise(r => { release = r }))
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    h.draft.getCurrentAuction.mockResolvedValue({ ...sableye, current_bid: 25 })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(result.current.currentAuction?.current_bid).toBe(25)
    await act(async () => { release(sableye) })
    expect(result.current.currentAuction?.current_bid).toBe(25)
  })

  it('keeps a live bid that arrives during the refresh after placing a bid', async () => {
    h.draft.getCurrentAuction.mockResolvedValue(sableye)
    const { result } = render()
    await flush()
    let release: (v: unknown) => void = () => {}
    h.draft.getCurrentAuction.mockReturnValueOnce(new Promise(r => { release = r }))
    let pending: Promise<boolean>
    await act(async () => { pending = result.current.handlePlaceBid(11) })
    await act(async () => {
      h.channels[0].onChange({ eventType: 'UPDATE', new: { ...sableye, current_bid: 12 } })
    })
    await act(async () => {
      release({ ...sableye, current_bid: 11 })
      await pending!
    })
    expect(result.current.currentAuction?.current_bid).toBe(12)
  })

  it('applies an older successful response when a newer refresh fails', async () => {
    const { result } = render()
    await flush()
    let release: (v: unknown) => void = () => {}
    h.draft.getCurrentAuction.mockReturnValueOnce(new Promise(r => { release = r }))
    await act(async () => { h.channels[0].onStatus('SUBSCRIBED') })
    h.draft.getCurrentAuction.mockRejectedValueOnce(new Error('Temporary network failure'))
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(h.draft.getCurrentAuction).toHaveBeenLastCalledWith('abcdef', { throwOnError: true })
    await act(async () => { release(sableye) })
    expect(result.current.currentAuction?.current_bid).toBe(10)
  })
})

describe('closing a lot and pausing', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.draft.getDraftState.mockReset().mockResolvedValue({ draft: { id: 'draft-uuid' } })
    h.draft.getCurrentAuction.mockReset().mockResolvedValue(sableye)
    h.draft.placeBid.mockReset().mockResolvedValue(undefined)
    h.draft.resolveAuction.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())

  it('keeps asking the server to close the lot after a failed request', async () => {
    const { result } = render()
    await flush()
    h.draft.resolveAuction.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    let closing: Promise<void>
    await act(async () => { closing = result.current.handleAuctionTimeExpired() })
    h.draft.getCurrentAuction.mockResolvedValue(null)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); await closing! })
    expect(h.draft.resolveAuction).toHaveBeenCalledTimes(2)
    expect(notify.info).toHaveBeenCalledWith('Auction Ended', expect.any(String), expect.anything())
    expect(result.current.currentAuction).toBeNull()
  })

  it('a clock far ahead does not use up the requests before the lot really ends', async () => {
    const { result } = render()
    await flush()
    let closing: Promise<void>
    await act(async () => { closing = result.current.handleAuctionTimeExpired() })
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(h.draft.resolveAuction).toHaveBeenCalledTimes(5)
    h.draft.getCurrentAuction.mockResolvedValue(null)
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); await closing! })
    expect(result.current.currentAuction).toBeNull()
  })

  it('loads the lot again on resume, with its extended end', async () => {
    const { result, rerender } = render()
    await flush()
    rerender({ draftStatus: 'paused' })
    await flush()
    const extended = new Date(Date.now() + 300_000).toISOString()
    h.draft.getCurrentAuction.mockResolvedValue({ ...sableye, auction_end: extended })
    rerender({ draftStatus: 'drafting' })
    await flush()
    expect(result.current.currentAuction?.auction_end).toBe(extended)
    expect(result.current.auctionTimeRemaining).toBe(300)
  })

  it.each(['Draft is paused', 'The draft is not active'])('explains a bid refused with "%s"', async message => {
    const { result } = render()
    await flush()
    h.draft.placeBid.mockRejectedValue(new Error(message))
    await act(async () => { await result.current.handlePlaceBid(11) })
    expect(notify.warning).toHaveBeenCalledWith('Draft Paused', expect.stringContaining('host resumes'))
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('still shows other refusals as they are', async () => {
    const { result } = render()
    await flush()
    h.draft.placeBid.mockRejectedValue(new Error('Auction is not active'))
    await act(async () => { await result.current.handlePlaceBid(11) })
    expect(notify.error).toHaveBeenCalledWith('Bid Failed', 'Auction is not active')
  })
})

describe('the clock while the draft is paused', () => {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString()
  type Props = { draftStatus: 'drafting' | 'paused'; turnPausedAt?: string }
  const open = (initialProps: Props) => renderHook((p: Props) => useLot({
    isAuctionDraft: true, roomCode: 'ABCDEF', userId: 'u2', currentTurn: 7, ...p,
    teams, userTeam: teams[1], selectedPokemon: null, setSelectedPokemon: () => {},
  }), { initialProps })
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const event = (row: unknown) => act(async () => { h.channels.at(-1)!.onChange({ eventType: 'UPDATE', new: row }) })

  beforeEach(() => {
    vi.useFakeTimers()
    h.channels.length = 0
    h.draft.getDraftState.mockReset().mockResolvedValue({ draft: { id: 'draft-uuid' } })
  })
  afterEach(() => vi.useRealTimers())

  it('freezes and resumes whichever of the draft row and the lot row arrives first', async () => {
    for (const lotFirst of [true, false]) {
      const lot = { ...sableye, auction_end: at(30_000), paused_at: null as string | null, updated_at: at(-1000) }
      h.draft.getCurrentAuction.mockReset().mockResolvedValue(lot)
      const { result, rerender, unmount } = open({ draftStatus: 'drafting' })
      await flush()
      await wait(10_000)
      expect(result.current.auctionTimeRemaining).toBe(20)

      const pausedAt = at(0)
      const frozen = { ...lot, paused_at: pausedAt, updated_at: pausedAt }
      // The saved lot changes before its event is sent.
      if (lotFirst) h.draft.getCurrentAuction.mockResolvedValue(frozen)
      if (lotFirst) await event(frozen)
      else rerender({ draftStatus: 'paused', turnPausedAt: pausedAt })
      await wait(5000)
      expect(result.current.auctionPausedAt).toBe(pausedAt)
      expect(result.current.auctionTimeRemaining).toBe(20)
      h.draft.getCurrentAuction.mockResolvedValue(frozen)
      if (lotFirst) rerender({ draftStatus: 'paused', turnPausedAt: pausedAt })
      else await event(frozen)
      await wait(55_000)
      expect(result.current.auctionTimeRemaining).toBe(20)

      const resumed = { ...lot, auction_end: at(20_000), updated_at: at(0) }
      if (lotFirst) await event(resumed)
      else rerender({ draftStatus: 'drafting' })
      await flush()
      expect(result.current.auctionTimeRemaining).toBe(20)
      h.draft.getCurrentAuction.mockResolvedValue(resumed)
      if (lotFirst) rerender({ draftStatus: 'drafting' })
      else await event(resumed)
      await wait(4000)
      expect(result.current.auctionPausedAt).toBeNull()
      expect(result.current.auctionTimeRemaining).toBe(16)
      unmount()
    }
  })

  it('shows the frozen time on a page opened during the pause', async () => {
    h.draft.getCurrentAuction.mockReset().mockResolvedValue({ ...sableye, auction_end: at(-3_588_000), paused_at: at(-3_600_000) })
    const { result } = open({ draftStatus: 'paused' })
    await wait(3000)
    expect(result.current.auctionTimeRemaining).toBe(12)
  })

  it('without the paused_at column the clock runs on, because the server still sells the lot', async () => {
    h.draft.getCurrentAuction.mockReset().mockResolvedValue({ ...sableye, auction_end: at(30_000) })
    const live = open({ draftStatus: 'drafting' })
    await flush()
    await wait(10_000)
    live.rerender({ draftStatus: 'paused', turnPausedAt: at(10_000) })
    await wait(9000)
    expect(live.result.current.auctionTimeRemaining).toBe(11)
    expect(live.result.current.auctionPausedAt).toBeNull()
  })

  it('a viewer who missed the host adding time during a pause sees it within 15 seconds', async () => {
    const lot = { ...sableye, auction_end: at(10_000), paused_at: at(0) }
    h.draft.getCurrentAuction.mockReset().mockResolvedValue(lot)
    const { result } = open({ draftStatus: 'paused' })
    await wait(1000)
    expect(result.current.auctionTimeRemaining).toBe(10)
    h.draft.getCurrentAuction.mockResolvedValue({ ...lot, auction_end: at(69_000) })
    await wait(15_000)
    expect(result.current.auctionTimeRemaining).toBe(70)
  })
})

describe('auctionNominatorTeamId', () => {
  it('rotates in draft order every round (never snake)', () => {
    const shuffled = [teams[2], teams[0], teams[1]]
    expect([1, 2, 3, 4, 5, 6, 7].map(turn => auctionNominatorTeamId(turn, shuffled))).toEqual(['t1', 't2', 't3', 't1', 't2', 't3', 't1'])
    expect(auctionNominatorTeamId(1, [])).toBeNull()
  })
})
