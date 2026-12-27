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
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/server-clock', () => ({ syncServerClockOffset: async () => 0 }))
vi.mock('@/lib/supabase', () => ({
  supabase: h.supabase,
  prepareRealtimeAuth: async () => ({ token: 't', signedIn: true }),
}))

import { useDraftAuction } from '@/hooks/useDraftAuction'
import { auctionNominatorTeamId } from '@/utils/draft'

const team = (n: number) => ({ id: `t${n}`, name: `Team P${n}`, userName: `p${n}`, draftOrder: n, picks: [], budgetRemaining: 100, pickCosts: [] })
const teams = [team(1), team(2), team(3)]
const sableye = { id: 'a5', pokemon_id: '302', pokemon_name: 'Sableye', nominated_by: 't1', current_bid: 10, current_bidder: 't1', auction_end: new Date(Date.now() + 30_000).toISOString(), status: 'active' as const }

const render = () => renderHook(() => useDraftAuction({
  isAuctionDraft: true, roomCode: 'ABCDEF', userId: 'u2', draftStatus: 'drafting', currentTurn: 7,
  teams, userTeam: teams[1], selectedPokemon: null, setSelectedPokemon: () => {},
}))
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
    let pending: Promise<void>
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

describe('auctionNominatorTeamId', () => {
  it('rotates in draft order every round (never snake)', () => {
    const shuffled = [teams[2], teams[0], teams[1]]
    expect([1, 2, 3, 4, 5, 6, 7].map(turn => auctionNominatorTeamId(turn, shuffled))).toEqual(['t1', 't2', 't3', 't1', 't2', 't3', 't1'])
    expect(auctionNominatorTeamId(1, [])).toBeNull()
  })
})
