/** /draft/[id]: a failed load, a room the viewer may not see, the refetch order and the lobby. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({
  id: 'abc123',
  user: { id: 'user-b' } as { id: string } | null,
  push: vi.fn(),
  poll: vi.fn(),
  getDraftState: vi.fn(),
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), yourTurn: vi.fn(), yourTurnOver: vi.fn(), pickMade: vi.fn() },
  refresh: { current: async () => {} },
  controls: { current: {} as Record<string, unknown> },
  results: { current: {} as Record<string, unknown> },
  lots: {} as { bidding?: Record<string, unknown>; timer?: Record<string, unknown> },
  auction: null as Record<string, unknown> | null,
}))
vi.mock('next/navigation', () => {
  const router = { push: h.push, replace: vi.fn(), refresh: vi.fn() }
  const search = new URLSearchParams()
  return { useParams: () => ({ id: h.id }), useRouter: () => router, useSearchParams: () => search, usePathname: () => '/draft' }
})
// Every lazy panel renders the props it was given; only the host controls are looked at.
vi.mock('next/dynamic', () => ({
  default: () => function Lazy(props: Record<string, unknown>) {
    if ('onEndDraft' in props) h.controls.current = props
    if ('onShare' in props) h.results.current = props
    if ('onPlaceBid' in props) h.lots.bidding = props
    return null
  },
}))
vi.mock('@/components/draft/AuctionTimer', () => ({ default: (props: Record<string, unknown>) => { h.lots.timer = props; return null } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }))
vi.mock('@/lib/supabase', () => ({ supabase: null, prepareRealtimeAuth: async () => ({ token: null, signedIn: true }) }))
vi.mock('@/lib/notifications', () => ({ notify: h.notify }))
vi.mock('@/lib/draft-service', () => ({
  DraftService: { getDraftState: h.getDraftState, invalidateDraftStateCache: vi.fn(), getCurrentAuction: vi.fn(async () => h.auction) },
}))
vi.mock('@/hooks/usePokemon', () => {
  const byId = { data: new Map(), isLoading: true }
  return { usePokemonListByFormat: () => ({ data: undefined, isLoading: true }), usePokemonIndexById: () => byId }
})
vi.mock('@/hooks/useDraftChat', () => {
  const chat = { messages: [], unreadCount: 0, mutedSenders: [], isLoading: false, isSending: false, error: null, send: vi.fn(), remove: vi.fn(), toggleMute: vi.fn(), markRead: vi.fn(), clearError: vi.fn() }
  return { useDraftChat: () => chat }
})
vi.mock('@/hooks/useDraftRealtime', () => {
  const live = { connectionStatus: { status: 'connected' }, reconnect: vi.fn(), refresh: h.poll, onlineUsers: new Set<string>() }
  return {
    useDraftRealtime: (_d: unknown, _u: unknown, o: { onRefreshNeeded: () => Promise<void> }) => {
      h.refresh.current = o.onRefreshNeeded
      return live
    },
  }
})

import DraftRoomPage from '@/app/draft/[id]/page'

const team = (n: number) => ({ id: `t${n}`, name: `Team ${n}`, draft_order: n, budget_remaining: 100, owner_id: `user-${n}` })
const room = (teams: number, over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
  draft: { id: 'uuid-1', name: 'Friday', status: 'setup', format: 'snake', current_turn: 1, max_teams: 4, host_id: 'user-a', settings: { timeLimit: 0, ...settings }, ...over },
  teams: Array.from({ length: teams }, (_, i) => team(i + 1)),
  participants: [
    { id: 'p-a', user_id: 'user-a', team_id: 't1', display_name: 'Ann', last_seen: '', is_host: true },
    { id: 'p-b', user_id: 'user-b', team_id: 't2', display_name: 'Bea', last_seen: '', is_host: false },
  ],
  picks: [], auctions: [],
})
const ui = () => <QueryClientProvider client={new QueryClient()}><DraftRoomPage /></QueryClientProvider>

beforeEach(() => {
  h.id = 'abc123'
  h.user = { id: 'user-b' }
  h.controls.current = {}
  h.auction = null
  h.lots = {}
  h.getDraftState.mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
})
afterEach(() => vi.unstubAllGlobals())

describe('a room that does not load', () => {
  it('offers Try again after a failure, and shows the room once it loads', async () => {
    h.getDraftState.mockRejectedValueOnce(new Error('down')).mockResolvedValue(room(2))
    render(ui())
    expect(await screen.findByText('Could not load the draft room')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Join with this code' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('2/4 Teams')).toBeVisible()
    expect(screen.queryByText('Could not load the draft room')).toBeNull()
  })

  it('clears the message when the signed-in load finds the room', async () => {
    h.user = null
    h.getDraftState.mockResolvedValueOnce(null).mockResolvedValue(room(2))
    const view = render(ui())
    await screen.findByText('Draft room not found')
    h.user = { id: 'user-b' }
    view.rerender(ui())
    expect(await screen.findByText('2/4 Teams')).toBeVisible()
  })

  it('sends an invitee of a hidden room to the join page with the code', async () => {
    h.getDraftState.mockResolvedValue(null)
    render(ui())
    expect(await screen.findByText(/This room is private or doesn't exist/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Go Home' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Join with this code' }))
    expect(h.push).toHaveBeenCalledWith('/join-draft?code=ABC123')
  })

  it('offers no code for an address that is not a room code', async () => {
    h.id = '11111111-2222-3333-4444-555555555555'
    h.getDraftState.mockResolvedValue(null)
    render(ui())
    await screen.findByText('Draft room not found')
    expect(screen.queryByRole('button', { name: 'Join with this code' })).toBeNull()
  })
})

describe('lobby', () => {
  it('survives a browser that refuses new Notification(), and says 2 teams are enough', async () => {
    const Refuses = vi.fn(function () { throw new TypeError('Illegal constructor') })
    vi.stubGlobal('Notification', Object.assign(Refuses, { permission: 'granted' }))
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    h.getDraftState.mockResolvedValueOnce(room(2)).mockResolvedValue(room(3))
    render(ui())
    await screen.findByText('2/4 Teams')
    expect(screen.getByText('The host can start the draft any time once 2 or more teams have joined.')).toBeVisible()
    await act(async () => { await h.refresh.current() })
    expect(await screen.findByText('3/4 Teams')).toBeVisible()
    expect(Refuses).toHaveBeenCalled()
  })

  it.each([
    ['answers', (r: (v: unknown) => void) => r(room(3))],
    ['finds no room', (r: (v: unknown) => void) => r(null)],
    ['fails', (r: (v: unknown) => void) => r(Promise.reject(new Error('down')))],
  ])('drops the reload after sign-in when it %s after a newer refetch', async (_, settle) => {
    h.user = null
    h.getDraftState.mockResolvedValueOnce(room(2))
    const view = render(ui())
    await screen.findByText('2/4 Teams')
    let release: (v: unknown) => void = () => {}
    h.getDraftState.mockReturnValueOnce(new Promise(r => { release = r })).mockResolvedValue(room(4))
    h.user = { id: 'user-b' }
    view.rerender(ui())
    await waitFor(() => expect(h.getDraftState).toHaveBeenCalledTimes(2))
    await act(async () => { await h.refresh.current() })
    await screen.findByText('4/4 Teams')
    await act(async () => { settle(release) })
    expect(screen.getByText('4/4 Teams')).toBeVisible()
  })

  it('drops an older refetch that answers after a newer one', async () => {
    h.getDraftState.mockResolvedValueOnce(room(2))
    render(ui())
    await screen.findByText('2/4 Teams')
    let release: (v: unknown) => void = () => {}
    h.getDraftState.mockReturnValueOnce(new Promise(r => { release = r })).mockResolvedValue(room(4))
    const older = h.refresh.current()
    await act(async () => { await h.refresh.current() })
    await screen.findByText('4/4 Teams')
    await act(async () => { release(room(3)); await older })
    expect(screen.getByText('4/4 Teams')).toBeVisible()
  })
})

describe('a room that missed something', () => {
  afterEach(() => vi.useRealTimers())
  it('asks once more after a failed refetch', async () => {
    h.getDraftState.mockResolvedValueOnce(room(2))
    render(ui())
    await screen.findByText('2/4 Teams')
    h.getDraftState.mockRejectedValueOnce(new Error('down')).mockResolvedValue(room(3))
    await act(async () => { await h.refresh.current() })
    expect(await screen.findByText('3/4 Teams')).toBeVisible()
  })

  it('checks every 30 seconds while connected', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    h.getDraftState.mockResolvedValue(room(2))
    render(ui())
    await screen.findByText('2/4 Teams')
    h.poll.mockClear()
    vi.advanceTimersByTime(29_000)
    expect(h.poll).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(h.poll).toHaveBeenCalledOnce()
  })
})

describe('Skip nomination', () => {
  const shown = async (user: string, over: Record<string, unknown>, settings?: Record<string, unknown>) => {
    h.user = { id: user }
    h.getDraftState.mockResolvedValue(room(2, { status: 'active', ...over }, settings))
    const view = render(ui())
    await waitFor(() => expect(h.controls.current).toHaveProperty('onEndDraft'))
    const { onSkipNomination, onAdvanceTurn } = h.controls.current
    view.unmount()
    return { nomination: !!onSkipNomination, turn: !!onAdvanceTurn }
  }
  it('is only for the host of an untimed auction; snake drafts keep Skip', async () => {
    expect(await shown('user-a', { format: 'auction' })).toEqual({ nomination: true, turn: false })
    expect(await shown('user-a', { format: 'auction' }, { timeLimit: 60 })).toEqual({ nomination: false, turn: false })
    expect(await shown('user-a', { format: 'snake' })).toEqual({ nomination: false, turn: true })
  })
})

describe('a paused auction', () => {
  it('keeps the lot on the page with its frozen time and closed bids', async () => {
    h.auction = { id: 'lot', pokemon_id: '302', pokemon_name: 'Sableye', nominated_by: 't1', current_bid: 1, current_bidder: 't1', status: 'active',
      auction_end: '2026-01-01T10:00:17Z', paused_at: '2026-01-01T10:00:00Z' }
    h.getDraftState.mockResolvedValue(room(2, { status: 'paused', format: 'auction' }))
    render(ui())
    await waitFor(() => expect(h.lots.bidding).toMatchObject({ paused: true, timeRemaining: 17 }))
    expect(h.lots.timer).toMatchObject({ pausedAt: '2026-01-01T10:00:00Z' })
  })
})

describe('Share after the draft', () => {
  it('shows the link when the clipboard refuses, and claims nothing', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
    h.getDraftState.mockResolvedValue(room(2, { status: 'completed' }))
    render(ui())
    await waitFor(() => expect(h.results.current).toHaveProperty('onShare'))
    h.notify.success.mockClear()
    await act(async () => { await (h.results.current.onShare as () => Promise<void>)() })
    expect(h.notify.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('/draft/'), expect.anything())
    expect(h.notify.success).not.toHaveBeenCalled()
  })
})
