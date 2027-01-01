import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

const h = vi.hoisted(() => ({
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), yourTurn: vi.fn() },
  wishlist: {
    addToWishlist: vi.fn(),
    removeFromWishlist: vi.fn(),
    markPokemonDrafted: vi.fn(),
  },
  inviteCopied: vi.fn(),
  refreshRoom: vi.fn(async () => {}),
  draft: {
    joinDraft: vi.fn(),
    pauseDraft: vi.fn(async () => {}),
    skipNomination: vi.fn(),
    makePick: vi.fn(),
    getDraftState: vi.fn(async () => null),
    invalidateDraftStateCache: vi.fn(),
  },
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/lib/notifications', () => ({ notify: h.notify }))
vi.mock('@/lib/wishlist-service', () => ({ WishlistService: h.wishlist }))
vi.mock('@/lib/draft-service', () => ({ DraftService: h.draft }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/lib/analytics', () => ({ analytics: { inviteCopied: h.inviteCopied } }))

import { useDraftActions } from '@/hooks/useDraftActions'
import { useDraftStore } from '@/stores/draftStore'
import type { Pokemon } from '@/types'

const pokemon = { id: '25', name: 'Pikachu', cost: 5 } as Pokemon

function makeState() {
  const team = { id: 'team-1', name: 'A', userName: 'a', draftOrder: 1, picks: [], budgetRemaining: 100, pickCosts: [], pickTiers: [], pickTurns: [], pickTimes: [], penaltyPending: false }
  return {
    recordedPicks: [],
    roomCode: 'ABCDEF',
    status: 'drafting' as const,
    currentTurn: 1,
    currentTeam: 'team-1',
    userTeamId: 'team-1',
    teams: [team],
    participants: [{ id: 'part-uuid-1', userId: 'user_clerk', team_id: 'team-1', display_name: 'a', last_seen: '' }],
    draftSettings: { maxTeams: 2, timeLimit: 60, pokemonPerTeam: 6, draftType: 'points' as const },
    timeRemaining: 60,
    draft: { id: 'draft-uuid', status: 'active' },
  }
}

type Feasibility = Parameters<typeof useDraftActions>[0]['budgetFeasibility']
function renderActions(budgetFeasibility: Feasibility = null) {
  const state = makeState()
  return renderHook(() => useDraftActions({
    draftState: state,
    setDraftState: vi.fn(),
    userId: 'user_clerk',
    roomCode: 'ABCDEF',
    isHost: false,
    isSpectator: false,
    isUserTurn: true,
    isAuctionDraft: false,
    userTeam: state.teams[0],
    currentTeam: state.teams[0],
    budgetFeasibility,
    shouldShowNotification: () => true,
    transformDraftState: vi.fn(() => state),
    refreshRoom: h.refreshRoom,
    requestBrowserNotificationPermission: vi.fn(),
    authUser: { id: 'user_clerk' },
  }))
}

describe('useDraftActions', () => {
  beforeEach(() => {
    useDraftStore.getState().setWishlistItems([])
  })

  it('opens no confirmation for a forme whose cheaper sibling the reserve counted on', () => {
    const { result } = renderActions({ maxAffordableCost: 10, remainingSlots: 2, unsafeIds: new Set(['25']) })
    act(() => result.current.handleInitiateDraft(pokemon))
    expect(h.notify.error).toHaveBeenCalledWith('Pick Blocked', expect.stringContaining('cheaper formes'), expect.anything())
    expect(result.current.isConfirmationOpen).toBe(false)
    act(() => result.current.handleInitiateDraft({ ...pokemon, id: '26' }))
    expect(result.current.isConfirmationOpen).toBe(true)
  })

  it('writes the wishlist row with participants.id, not the user id (H-02)', async () => {
    h.wishlist.addToWishlist.mockResolvedValue({ id: 'w1' })
    const { result } = renderActions()
    await act(async () => { await result.current.handleAddToWishlist(pokemon) })
    expect(h.wishlist.addToWishlist).toHaveBeenCalledWith('abcdef', 'part-uuid-1', pokemon)
    expect(h.notify.success).toHaveBeenCalled()
  })

  it('treats a null insert result as failure and rolls back (H-02)', async () => {
    h.wishlist.addToWishlist.mockResolvedValue(null)
    const { result } = renderActions()
    await act(async () => { await result.current.handleAddToWishlist(pokemon) })
    expect(h.notify.success).not.toHaveBeenCalled()
    expect(h.notify.error).toHaveBeenCalled()
    expect(Object.keys(useDraftStore.getState().wishlistItemsById)).toHaveLength(0)
  })

  it('does not mark the wishlist drafted when the pick is rejected (H-04)', async () => {
    h.draft.makePick.mockRejectedValue(new Error('Insufficient budget'))
    const { result } = renderActions()
    await act(async () => { await result.current.handleDraftPokemon(pokemon) })
    await act(async () => { await Promise.resolve() })
    expect(h.wishlist.markPokemonDrafted).not.toHaveBeenCalled()
  })

  it('replays a realtime refresh that was skipped during the pick (H-08)', async () => {
    h.draft.makePick.mockImplementation(async () => {
      result.current.pendingRefreshRef.current = true
    })
    const { result } = renderActions()
    await act(async () => { await result.current.handleDraftPokemon(pokemon) })
    // one post-pick refetch, then the replay through the page's sequenced refresh
    expect(h.draft.getDraftState).toHaveBeenCalledTimes(1)
    expect(h.refreshRoom).toHaveBeenCalledTimes(1)
    expect(result.current.pendingRefreshRef.current).toBe(false)
  })

  it('refetches after a host action only through the page, which orders the answers', async () => {
    const { result } = renderActions()
    await act(async () => { await result.current.handlePauseDraft() })
    expect(h.refreshRoom).toHaveBeenCalledTimes(1)
    expect(h.draft.getDraftState).not.toHaveBeenCalled()
  })

  it('says "copied" only once the clipboard took the link, and records the invite', async () => {
    let done: () => void = () => {}
    const writeText = vi.fn(() => new Promise<void>(r => { done = r }))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { result } = renderActions()
    const share = result.current.shareRoom()
    expect(h.notify.success).not.toHaveBeenCalled()
    done()
    await share
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/join-draft?code=ABCDEF`)
    expect(h.notify.success).toHaveBeenCalledTimes(1)
    expect(h.inviteCopied).toHaveBeenCalledWith({ draftId: 'draft-uuid', roomCode: 'ABCDEF', channel: 'link' })
  })

  it('shows the room code when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) }, configurable: true })
    const { result } = renderActions()
    await act(async () => { await result.current.copyRoomCode() })
    expect(h.notify.success).not.toHaveBeenCalled()
    expect(h.notify.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('ABCDEF'), expect.anything())
  })

  it('shows the link when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) }, configurable: true })
    const { result } = renderActions()
    await act(async () => { await result.current.shareRoom() })
    expect(h.notify.success).not.toHaveBeenCalled()
    expect(h.inviteCopied).not.toHaveBeenCalled()
    expect(h.notify.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('/join-draft?code=ABCDEF'), expect.anything())
  })

  it.each([[true, 'info', "You're watching as a spectator."], [false, 'success', "You've joined as Rockets"]] as const)(
    'joining from the lobby with asSpectator=%s says what happened', async (asSpectator, kind, text) => {
      h.draft.joinDraft.mockResolvedValue({ draftId: 'abcdef', teamId: '', asSpectator })
      const { result } = renderActions()
      act(() => result.current.setJoinTeamName('Rockets'))
      await act(async () => { await result.current.handleJoinFromLink() })
      expect(h.notify[kind]).toHaveBeenCalledWith(expect.any(String), expect.stringContaining(text))
      expect(h.notify[kind === 'info' ? 'success' : 'info']).not.toHaveBeenCalled()
    })

  it('shows why a nomination was not skipped, and rethrows so no success toast follows', async () => {
    const message = 'Skipping a nomination is not available yet. Set a turn timer instead: an absent nominator is then skipped when it runs out.'
    h.draft.skipNomination.mockRejectedValue(new Error(message))
    const { result } = renderActions()
    await act(async () => { await expect(result.current.handleSkipNomination(1)).rejects.toThrow() })
    expect(h.notify.error).toHaveBeenCalledWith('Nomination Not Skipped', message, expect.anything())
  })
})
