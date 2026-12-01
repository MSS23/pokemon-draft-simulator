/**
 * MEMOIZED SELECTORS FOR DRAFT STORE
 *
 * These selectors use closure-based memoization to prevent unnecessary recalculations.
 * Import and use these selectors in components for optimal performance.
 *
 * Usage:
 * const currentTeam = useDraftStore(selectCurrentTeam)
 * const userTeam = useDraftStore(selectUserTeam(userId))
 */

import { Team, Participant, Pick, WishlistItem, Pokemon } from '@/types'

// Import the store type (not the hook)
import { useDraftStore } from './draftStore'
import { teamIdForTurn } from '@/utils/draft'

type DraftState = ReturnType<typeof useDraftStore.getState>

// ============================================
// CLOSURE-BASED MEMOIZATION PATTERN
// ============================================

/**
 * Create a memoized selector with closure-based caching
 */
function createMemoizedSelector<T>(
  selector: (state: DraftState) => T,
  equalityFn: (prev: T, next: T) => boolean = Object.is
) {
  let lastState: DraftState | null = null
  let lastResult: T | null = null

  return (state: DraftState): T => {
    // Short-circuit: if Zustand passes the exact same state object, return the
    // cached result without recomputing. This is the critical guard against the
    // React #185 infinite loop: selectors that return new array/object references
    // (e.g. .map().filter().sort()) would otherwise always look "changed" to
    // Zustand, triggering a re-render → selector re-runs with same state →
    // new reference → re-render → ... forever.
    if (lastState === state && lastResult !== null) {
      return lastResult
    }

    const newResult = selector(state)

    // If the value hasn't meaningfully changed, return the stable old reference
    // so Zustand's Object.is check passes and no re-render is scheduled.
    if (lastResult !== null && equalityFn(lastResult, newResult)) {
      lastState = state
      return lastResult
    }

    // Update cache with genuinely new result
    lastState = state
    lastResult = newResult
    return newResult
  }
}

// ============================================
// DRAFT SELECTORS
// ============================================

/**
 * Get current draft
 */
export const selectDraft = (state: DraftState) => state.draft

/**
 * Get draft status
 */
export const selectDraftStatus = (state: DraftState) => state.draft?.status || 'setup'

/**
 * Get current turn
 */
export const selectCurrentTurn = (state: DraftState) => state.draft?.currentTurn || 0

/**
 * Get draft settings
 */
export const selectDraftSettings = (state: DraftState) => state.draft?.settings

// ============================================
// TEAM SELECTORS
// ============================================

/**
 * Get all teams as array (sorted by draft order)
 */
export const selectTeams = createMemoizedSelector((state: DraftState): Team[] => {
  return state.teamIds
    .map(id => state.teamsById[id])
    .filter(Boolean)
    .sort((a, b) => a.draftOrder - b.draftOrder)
})

/**
 * Get team by ID
 */
export const selectTeamById = (teamId: string) =>
  (state: DraftState): Team | null => state.teamsById[teamId] || null

/**
 * Get team by draft order
 */
export const selectTeamByOrder = (order: number) =>
  createMemoizedSelector((state: DraftState): Team | null => {
    return Object.values(state.teamsById).find(team => team.draftOrder === order) || null
  })

/**
 * Current team for a given make-up queue (fetchMakeupQueue), exactly as
 * get_current_team_id: snake order, except that in a wishlist_then_skip draft
 * turns after teams x maxPokemonPerTeam belong to the make-up queue. Create it
 * once per queue (useMemo) so the memo cache is reused.
 */
export const selectCurrentTeamWithMakeup = (makeupQueue: string[] | null | undefined) =>
  createMemoizedSelector((state: DraftState): Team | null => {
    if (!state.draft?.currentTurn || state.teamIds.length === 0) return null
    const settings = state.draft.settings ?? {}
    const maxPicks = Number(settings.pokemonPerTeam ?? settings.maxPokemonPerTeam ?? 6)
    const skipDraft = settings.timeoutAction === 'wishlist_then_skip'
    const teamId = teamIdForTurn({
      turn: state.draft.currentTurn,
      teams: Object.values(state.teamsById),
      maxPicks,
      // Unknown queue in a skip draft: a make-up turn resolves to null, never the snake team.
      makeupQueue: skipDraft ? (makeupQueue ?? []) : null,
    })
    return teamId ? state.teamsById[teamId] || null : null
  })

/**
 * Get current team (snake order; make-up turns of a wishlist_then_skip draft
 * return null here because the queue is not in the store; use
 * selectCurrentTeamWithMakeup(queue) for those).
 */
export const selectCurrentTeam = selectCurrentTeamWithMakeup(null)

/**
 * Get user's team by userId
 * NOW O(1) instead of O(n) - uses participantsByUserId index
 */
export const selectUserTeam = (userId: string) =>
  createMemoizedSelector((state: DraftState): Team | null => {
    // O(1) lookup: userId -> participantId
    const participantId = state.participantsByUserId[userId]
    if (!participantId) return null

    // O(1) lookup: participantId -> teamId
    const teamId = state.teamsByParticipantId[participantId]
    if (!teamId) return null

    // O(1) lookup: teamId -> team
    return state.teamsById[teamId] || null
  })

/**
 * Check if it's user's turn
 */
export const selectIsUserTurn = (userId: string) =>
  createMemoizedSelector((state: DraftState): boolean => {
    const userTeam = selectUserTeam(userId)(state)
    const currentTeam = selectCurrentTeam(state)
    return userTeam?.id === currentTeam?.id
  })

/**
 * Get team pick count
 * NOW O(1) instead of O(n) - uses picksByTeamId index
 */
export const selectTeamPickCount = (teamId: string) =>
  (state: DraftState): number => {
    return state.picksByTeamId[teamId]?.length || 0
  }

/**
 * Get team budget used
 * NOW O(n) where n = team's picks, not all picks
 */
export const selectTeamBudgetUsed = (teamId: string) =>
  createMemoizedSelector((state: DraftState): number => {
    const pickIds = state.picksByTeamId[teamId] || []
    return pickIds.reduce((sum, pickId) => {
      const pick = state.picksById[pickId]
      return sum + (pick?.cost || 0)
    }, 0)
  })

// ============================================
// PICK SELECTORS
// ============================================

/**
 * Get all picks as array
 */
export const selectPicks = createMemoizedSelector((state: DraftState): Pick[] => {
  return state.pickIds.map(id => state.picksById[id]).filter(Boolean)
})

/**
 * Get picks for a specific team
 * NOW O(1) to get array, O(n) to map picks
 */
export const selectTeamPicks = (teamId: string) =>
  createMemoizedSelector((state: DraftState): Pick[] => {
    const pickIds = state.picksByTeamId[teamId] || []
    return pickIds.map(id => state.picksById[id]).filter(Boolean)
  })

/**
 * Get all drafted Pokemon IDs
 */
export const selectDraftedPokemonIds = createMemoizedSelector((state: DraftState): string[] => {
  return Object.values(state.picksById).map(pick => pick.pokemonId)
})

/**
 * Check if a Pokemon is drafted
 */
export const selectIsPokemonDrafted = (pokemonId: string) =>
  (state: DraftState): boolean => {
    return Object.values(state.picksById).some(pick => pick.pokemonId === pokemonId)
  }

// ============================================
// PARTICIPANT SELECTORS
// ============================================

/**
 * Get all participants as array
 */
export const selectParticipants = createMemoizedSelector((state: DraftState): Participant[] => {
  return state.participantIds.map(id => state.participantsById[id]).filter(Boolean)
})

/**
 * Get participant by ID
 */
export const selectParticipantById = (participantId: string) =>
  (state: DraftState): Participant | null => state.participantsById[participantId] || null

/**
 * Get participant by user ID
 * NOW O(1) instead of O(n)
 */
export const selectParticipantByUserId = (userId: string) =>
  (state: DraftState): Participant | null => {
    const participantId = state.participantsByUserId[userId]
    return participantId ? state.participantsById[participantId] || null : null
  }

// ============================================
// WISHLIST SELECTORS
// ============================================

/**
 * Get all wishlist items for a participant
 * NOW O(1) to get array, O(n) to map items
 */
export const selectUserWishlist = (participantId: string) =>
  createMemoizedSelector((state: DraftState): WishlistItem[] => {
    const itemIds = state.wishlistItemsByParticipantId[participantId] || []
    return itemIds
      .map(id => state.wishlistItemsById[id])
      .filter(Boolean)
      .sort((a, b) => a.priority - b.priority)
  })

/**
 * Get available wishlist items (not drafted)
 */
export const selectAvailableWishlistItems = (participantId: string) =>
  createMemoizedSelector((state: DraftState): WishlistItem[] => {
    const itemIds = state.wishlistItemsByParticipantId[participantId] || []
    return itemIds
      .map(id => state.wishlistItemsById[id])
      .filter(item => item && item.isAvailable)
      .sort((a, b) => a.priority - b.priority)
  })

/**
 * Get next auto-pick Pokemon
 */
export const selectNextAutoPickPokemon = (participantId: string) =>
  createMemoizedSelector((state: DraftState): WishlistItem | null => {
    const availableItems = selectAvailableWishlistItems(participantId)(state)
    return availableItems.length > 0 ? availableItems[0] : null
  })

/**
 * Check if Pokemon is in wishlist
 */
export const selectIsInWishlist = (participantId: string, pokemonId: string) =>
  (state: DraftState): boolean => {
    const itemIds = state.wishlistItemsByParticipantId[participantId] || []
    return itemIds.some(id => {
      const item = state.wishlistItemsById[id]
      return item?.pokemonId === pokemonId
    })
  }

// ============================================
// AUCTION SELECTORS
// ============================================

/**
 * Get current auction
 */
export const selectCurrentAuction = (state: DraftState) => state.currentAuction

/**
 * Get all auctions
 */
export const selectAuctions = createMemoizedSelector((state: DraftState) => {
  return state.auctionIds.map(id => state.auctionsById[id]).filter(Boolean)
})

/**
 * Get active auction
 */
export const selectActiveAuction = createMemoizedSelector((state: DraftState) => {
  return Object.values(state.auctionsById).find(auction => auction.status === 'active') || null
})

// ============================================
// POKEMON SELECTORS
// ============================================

/**
 * Get available Pokemon
 */
export const selectAvailablePokemon = (state: DraftState): Pokemon[] => state.availablePokemon

/**
 * Get undrafted Pokemon
 */
export const selectUndraftedPokemon = createMemoizedSelector((state: DraftState): Pokemon[] => {
  const draftedIds = new Set(selectDraftedPokemonIds(state))
  return state.availablePokemon.filter(p => !draftedIds.has(p.id))
})

// ============================================
// DERIVED STATE SELECTORS
// ============================================

/**
 * Get draft progress (percentage)
 */
export const selectDraftProgress = createMemoizedSelector((state: DraftState): number => {
  if (!state.draft) return 0

  const maxPokemonPerTeam = state.draft.settings?.maxPokemonPerTeam || 6
  const totalTeams = state.teamIds.length
  const totalPicks = Object.keys(state.picksById).length
  const maxPicks = maxPokemonPerTeam * totalTeams

  return maxPicks > 0 ? (totalPicks / maxPicks) * 100 : 0
})

/**
 * Check if draft is complete
 */
export const selectIsDraftComplete = createMemoizedSelector((state: DraftState): boolean => {
  if (!state.draft) return false

  const maxPokemonPerTeam = state.draft.settings?.maxPokemonPerTeam || 6

  // Check if all teams have max picks
  return state.teamIds.every(teamId => {
    const pickCount = state.picksByTeamId[teamId]?.length || 0
    return pickCount >= maxPokemonPerTeam
  })
})

/**
 * Get round number from current turn
 */
export const selectCurrentRound = createMemoizedSelector((state: DraftState): number => {
  if (!state.draft?.currentTurn) return 1

  const totalTeams = state.teamIds.length
  if (totalTeams === 0) return 1

  return Math.floor((state.draft.currentTurn - 1) / totalTeams) + 1
})

/**
 * Check if user can pick
 */
export const selectCanUserPick = (userId: string) =>
  createMemoizedSelector((state: DraftState): boolean => {
    if (state.draft?.status !== 'active') return false

    const isUserTurn = selectIsUserTurn(userId)(state)
    if (!isUserTurn) return false

    const userTeam = selectUserTeam(userId)(state)
    if (!userTeam) return false

    // Check if team has budget remaining
    return userTeam.budgetRemaining > 0
  })

// ============================================
// LOADING & ERROR SELECTORS
// ============================================

/**
 * Get loading state
 */
export const selectIsLoading = (state: DraftState): boolean => state.isLoading

/**
 * Get error state
 */
export const selectError = (state: DraftState): string | null => state.error

// ============================================
// EXPORT ALL SELECTORS
// ============================================

export const selectors = {
  // Draft
  selectDraft,
  selectDraftStatus,
  selectCurrentTurn,
  selectDraftSettings,

  // Teams
  selectTeams,
  selectTeamById,
  selectTeamByOrder,
  selectCurrentTeam,
  selectUserTeam,
  selectIsUserTurn,
  selectTeamPickCount,
  selectTeamBudgetUsed,

  // Picks
  selectPicks,
  selectTeamPicks,
  selectDraftedPokemonIds,
  selectIsPokemonDrafted,

  // Participants
  selectParticipants,
  selectParticipantById,
  selectParticipantByUserId,

  // Wishlist
  selectUserWishlist,
  selectAvailableWishlistItems,
  selectNextAutoPickPokemon,
  selectIsInWishlist,

  // Auctions
  selectCurrentAuction,
  selectAuctions,
  selectActiveAuction,

  // Pokemon
  selectAvailablePokemon,
  selectUndraftedPokemon,

  // Derived state
  selectDraftProgress,
  selectIsDraftComplete,
  selectCurrentRound,
  selectCanUserPick,

  // Loading & Error
  selectIsLoading,
  selectError
}
