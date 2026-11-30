import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// No Supabase: the hook's load/subscribe effects are skipped, so the store is the only state.
vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const service = vi.hoisted(() => ({
  addToWishlist: vi.fn(),
  removeFromWishlist: vi.fn(),
  removeManyFromWishlist: vi.fn(),
  updateWishlistOrder: vi.fn(),
  getNextAutoPickPokemon: vi.fn(),
  markPokemonDrafted: vi.fn(),
}))
vi.mock('@/lib/wishlist-service', () => ({ WishlistService: service }))

import { useWishlistSync } from '@/hooks/useWishlistSync'
import { useDraftStore } from '@/stores/draftStore'
import type { WishlistItem } from '@/types'

const P = 'participant-1'
const row = (id: string, pokemonId: string, pokemonName: string, priority: number): WishlistItem => ({
  id, draftId: 'd', participantId: P, pokemonId, pokemonName, priority,
  isAvailable: true, cost: 10, createdAt: '', updatedAt: '',
})

const order = () => useDraftStore.getState().wishlistItemsByParticipantId[P]

describe('useWishlistSync queue operations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useDraftStore.getState().setWishlistItems([
      row('a', '6', 'charizard', 1),
      row('b', '10035', 'charizard-mega-y', 2),
      row('c', '25', 'pikachu', 3),
    ])
  })

  it('applies a reorder optimistically and persists the new priorities', async () => {
    let resolveSave: (ok: boolean) => void = () => {}
    service.updateWishlistOrder.mockReturnValue(new Promise<boolean>(r => { resolveSave = r }))
    const { result } = renderHook(() => useWishlistSync({ draftId: 'd', participantId: P }))

    const [a, b, c] = result.current.userWishlist
    let saved: Promise<boolean> = Promise.resolve(false)
    act(() => { saved = result.current.reorderWishlist([c, a, b]) })

    expect(order()).toEqual(['c', 'a', 'b']) // before the server answers
    await act(async () => { resolveSave(true); await saved })
    expect(await saved).toBe(true)
    expect(service.updateWishlistOrder).toHaveBeenCalledWith('d', P, [
      expect.objectContaining({ id: 'c', priority: 1 }),
      expect.objectContaining({ id: 'a', priority: 2 }),
      expect.objectContaining({ id: 'b', priority: 3 }),
    ])
    expect(order()).toEqual(['c', 'a', 'b'])
  })

  it('rolls the order back when the save fails', async () => {
    service.updateWishlistOrder.mockResolvedValue(false)
    const { result } = renderHook(() => useWishlistSync({ draftId: 'd', participantId: P }))
    const [a, b, c] = result.current.userWishlist

    let ok = true
    await act(async () => { ok = await result.current.reorderWishlist([c, b, a]) })

    expect(ok).toBe(false)
    expect(order()).toEqual(['a', 'b', 'c'])
    expect(result.current.userWishlist.map(i => i.id)).toEqual(['a', 'b', 'c'])
  })

  it('de-dupes adds by form-aware entry id', async () => {
    const { result } = renderHook(() => useWishlistSync({ draftId: 'd', participantId: P }))

    // Mega Charizard Y is already queued: no server call
    await act(async () => {
      await result.current.addToWishlist({ id: '10035', name: 'charizard-mega-y', cost: 10 } as never)
    })
    expect(service.addToWishlist).not.toHaveBeenCalled()

    // Mega Charizard X is a different entry: added
    service.addToWishlist.mockResolvedValue(row('x', '10034', 'charizard-mega-x', 4))
    await act(async () => {
      await result.current.addToWishlist({ id: '10034', name: 'charizard-mega-x', cost: 10 } as never)
    })
    expect(service.addToWishlist).toHaveBeenCalledTimes(1)
    expect(order()).toEqual(['a', 'b', 'c', 'x'])
  })

  it('removes optimistically and restores on failure', async () => {
    service.removeManyFromWishlist.mockResolvedValue(false)
    const { result } = renderHook(() => useWishlistSync({ draftId: 'd', participantId: P }))

    let ok = true
    await act(async () => { ok = await result.current.removeManyFromWishlist(['6', '25']) })
    expect(ok).toBe(false)
    expect(service.removeManyFromWishlist).toHaveBeenCalledWith('d', P, ['6', '25'])
    expect(result.current.userWishlist.map(i => i.id)).toEqual(['a', 'b', 'c'])
  })
})
