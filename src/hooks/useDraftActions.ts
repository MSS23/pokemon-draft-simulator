import { useState, useCallback, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import type { QuietHours, TurnClockState } from '@/lib/draft-clock'
import type { PriceCap } from '@/lib/draft-feasibility'
import { Pokemon } from '@/types'
import { DraftService, type DraftState as DBDraftState } from '@/lib/draft-service'
import { UserSessionService } from '@/lib/user-session'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import { useLatest } from '@/hooks/useLatest'
import { useDraftStore } from '@/stores/draftStore'
import { formatPokemonName } from '@/utils/pokemon'
import { teamIdForTurn } from '@/utils/draft'
import { getPokemonTier, getTierUsage } from '@/lib/tier-utils'
import { createLogger } from '@/lib/logger'
import { analytics } from '@/lib/analytics'

const log = createLogger('useDraftActions')

export interface DraftUIState {
  recordedPicks: DBDraftState['picks']
  roomCode: string
  status: 'waiting' | 'drafting' | 'completed' | 'paused'
  currentTurn: number
  currentTeam: string
  userTeamId: string | null
  teams: Array<{
    id: string
    name: string
    userName: string
    draftOrder: number
    picks: string[]
    budgetRemaining: number
    pickCosts: number[]
    pickTiers: Array<string | null>
    /** picks.pick_order (the turn each pick was made on). */
    pickTurns: number[]
    pickTimes: string[]
    logoUrl?: string | null
    /** teams.timeout_penalty_pending: next turn uses settings.skipPenaltySeconds. */
    penaltyPending: boolean
  }>
  participants: Array<{
    id?: string
    userId: string | null
    team_id: string | null
    display_name: string
    last_seen: string
    is_admin?: boolean
    is_host?: boolean
  }>
  draftSettings: {
    maxTeams: number
    timeLimit: number
    pokemonPerTeam: number
    draftType: 'tiered' | 'points' | 'auction'
    formatId?: string
    customFormatId?: string
    scoringSystem?: 'budget' | 'tiered'
    tierConfig?: { tiers: import('@/types').TierDefinition[] }
    allowUndos?: boolean
    /** Clock left on the current turn when the host paused (settings.pausedRemainingSeconds). */
    pausedRemainingSeconds?: number
    quietHours?: QuietHours | null
    skipPenaltySeconds?: number
    timeoutAction?: 'autopick' | 'wishlist_then_skip'
    priceCaps?: PriceCap[]
    /** Server-owned pause/resume segments for the current turn (056). */
    turnClock?: TurnClockState | null
  }
  timeRemaining: number
  draft: {
    id: string
    name?: string
    custom_format_id?: string
    turn_started_at?: string
    status: string
    host_id?: string | null
  }
}

export interface DraftActionsResult {
  handleDraftPokemon: (pokemon: Pokemon) => Promise<void>
  handleInitiateDraft: (pokemon: Pokemon) => void
  handleViewDetails: (pokemon: Pokemon) => void
  handleSetPreDraft: (pokemon: Pokemon) => void
  handleClearPreDraft: () => void
  startDraft: () => Promise<void>
  handlePauseDraft: () => Promise<void>
  handleResumeDraft: () => Promise<void>
  handleEndDraft: () => Promise<void>
  handleResetDraft: () => Promise<void>
  handleDeleteDraft: () => Promise<void>
  handleShuffleDraftOrder: () => Promise<void>
  handleAdvanceTurn: () => Promise<void>
  handleRemoveTeam: (teamId: string) => Promise<void>
  handleSetTimer: (seconds: number) => Promise<void>
  handleUndoLastPick: () => Promise<void>
  handlePingCurrentPlayer: () => Promise<void>
  handleViewResults: () => void
  handleJoinFromLink: () => Promise<void>
  handleAddToWishlist: (pokemon: Pokemon) => Promise<void>
  handleRemoveFromWishlist: (pokemon: Pokemon) => Promise<void>
  copyRoomCode: () => void
  shareRoom: () => void
  handleRequestNotificationPermission: () => void
  noopCallback: () => Promise<void>
  // UI state exposed for page
  isDrafting: boolean
  isShuffling: boolean
  isStarting: boolean
  showOrderReveal: boolean
  setShowOrderReveal: (v: boolean) => void
  selectedPokemon: Pokemon | null
  setSelectedPokemon: (p: Pokemon | null) => void
  detailsPokemon: Pokemon | null
  isDetailsOpen: boolean
  setIsDetailsOpen: (v: boolean) => void
  confirmationPokemon: Pokemon | null
  isConfirmationOpen: boolean
  setIsConfirmationOpen: (v: boolean) => void
  preDraftPokemonId: string | null
  joinTeamName: string
  setJoinTeamName: (v: string) => void
  /** Ref for suppressing realtime refreshes during pick */
  pickInFlightRef: React.MutableRefObject<boolean>
  /** Set when a realtime refresh was skipped during a pick; replayed once the pick settles */
  pendingRefreshRef: React.MutableRefObject<boolean>
  /** Bumped when a pick starts; a refresh fetched before it must not be applied after it. */
  pickSeqRef: React.MutableRefObject<number>
  /** The Pokemon this tab last tried to draft, so its own picks are never called auto-picks. */
  attemptedPickRef: React.MutableRefObject<string | null>
}

interface UseDraftActionsParams {
  draftState: DraftUIState | null
  setDraftState: React.Dispatch<React.SetStateAction<DraftUIState | null>>
  userId: string
  roomCode: string
  isHost: boolean
  isSpectator: boolean
  isUserTurn: boolean
  isAuctionDraft: boolean
  userTeam: DraftUIState['teams'][number] | null
  currentTeam: DraftUIState['teams'][number] | null
  budgetFeasibility: { maxAffordableCost: number; remainingSlots: number; unsafeIds: ReadonlySet<string> } | null
  shouldShowNotification: (key: string, dedupWindowMs?: number) => boolean
  transformDraftState: (dbState: DBDraftState, currentUserId: string) => DraftUIState
  requestBrowserNotificationPermission: () => void
  authUser: { id: string } | null
}

export function useDraftActions({
  draftState,
  setDraftState,
  userId,
  roomCode,
  isHost: _isHost,
  isSpectator,
  isUserTurn,
  isAuctionDraft: _isAuctionDraft,
  userTeam,
  currentTeam,
  budgetFeasibility,
  shouldShowNotification,
  transformDraftState,
  requestBrowserNotificationPermission,
  authUser,
}: UseDraftActionsParams): DraftActionsResult {
  const router = useRouter()

  const [selectedPokemon, setSelectedPokemon] = useState<Pokemon | null>(null)
  const [detailsPokemon, setDetailsPokemon] = useState<Pokemon | null>(null)
  const [isDetailsOpen, setIsDetailsOpen] = useState(false)
  const [confirmationPokemon, setConfirmationPokemon] = useState<Pokemon | null>(null)
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false)
  const [isDrafting, setIsDrafting] = useState(false)
  const [isShuffling, setIsShuffling] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [showOrderReveal, setShowOrderReveal] = useState(false)
  const [preDraftPokemonId, setPreDraftPokemonId] = useState<string | null>(null)
  const [joinTeamName, setJoinTeamName] = useState('')

  const pickInFlightRef = useRef(false)
  const pendingRefreshRef = useRef(false)
  const pickSeqRef = useRef(0)
  const attemptedPickRef = useRef<string | null>(null)

  // Show draft order reveal when transitioning to drafting
  const prevStatusRef = useRef<string | null>(null)
  useEffect(() => {
    const currentStatus = draftState?.status
    if (prevStatusRef.current === 'waiting' && currentStatus === 'drafting') {
      setShowOrderReveal(true)
    }
    // Live transition only (not loading an already-finished draft); players and host, not spectators.
    const prevStatus = prevStatusRef.current
    if ((prevStatus === 'drafting' || prevStatus === 'paused') && currentStatus === 'completed' && userId && !isSpectator && draftState) {
      try {
        analytics.draftCompleted({
          draftId: roomCode.toLowerCase(),
          userId,
          totalPicks: draftState.teams.reduce((sum, t) => sum + t.picks.length, 0),
          teamCount: draftState.teams.length,
          isHost: _isHost,
        })
      } catch { /* analytics failure is non-fatal */ }
    }
    prevStatusRef.current = currentStatus || null
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire on status change only
  }, [draftState?.status])

  // Stable ref for draftState to avoid callback recreation
  const draftStateRef = useRef(draftState)
  const userIdRef = useLatest(userId)
  const isSpectatorRef = useLatest(isSpectator)
  const notifyRef = useLatest(notify)

  useEffect(() => {
    draftStateRef.current = draftState
  }, [draftState])

  // Stable handleViewDetails
  const handleViewDetails = useCallback((pokemon: Pokemon) => {
    setDetailsPokemon(pokemon)
    setIsDetailsOpen(true)
  }, [])

  // wishlist_items.participant_id is participants.id (uuid), not the Clerk/guest user id.
  const participantIdCacheRef = useRef<{ key: string; id: string } | null>(null)
  const resolveParticipantId = useCallback(async (state: DraftUIState, uid: string): Promise<string | null> => {
    const fromState = state.participants.find(p => p.userId === uid)?.id
    if (fromState) return fromState
    const key = `${state.draft.id}:${uid}`
    if (participantIdCacheRef.current?.key === key) return participantIdCacheRef.current.id
    const { supabase } = await import('@/lib/supabase')
    if (!supabase) return null
    const { data, error } = await supabase
      .from('participants')
      .select('id')
      .eq('draft_id', state.draft.id)
      .eq('user_id', uid)
      .limit(1)
    const id = (!error && data?.[0]?.id) || null
    if (id) participantIdCacheRef.current = { key, id }
    return id
  }, [])

  // handleAddToWishlist
  const handleAddToWishlist = useCallback(async (pokemon: Pokemon) => {
    const currentDraftState = draftStateRef.current
    const currentUserId = userIdRef.current
    const currentIsSpectator = isSpectatorRef.current
    const currentNotify = notifyRef.current

    if (!currentDraftState?.userTeamId || !currentUserId || currentIsSpectator) return

    const participant = currentDraftState.teams.find(t => t.id === currentDraftState.userTeamId)
    if (!participant) {
      currentNotify.warning('Cannot Add to Wishlist', 'You must be part of a team to use wishlist')
      return
    }

    const participantId = await resolveParticipantId(currentDraftState, currentUserId)
    if (!participantId) {
      currentNotify.error('Failed to Add', 'Could not add Pokémon to wishlist')
      return
    }

    const existingItems = useDraftStore.getState().wishlistItemsByParticipantId[participantId] || []
    // Already queued (or an optimistic insert is pending): a second insert would duplicate the row.
    if (existingItems.some(id => useDraftStore.getState().wishlistItemsById[id]?.pokemonId === pokemon.id)) return

    const optimisticId = `optimistic-${Date.now()}`
    const maxPriority = existingItems.reduce((max, id) => {
      const item = useDraftStore.getState().wishlistItemsById[id]
      return item ? Math.max(max, item.priority) : max
    }, 0)
    useDraftStore.getState().addWishlistItem({
      id: optimisticId,
      draftId: roomCode.toLowerCase(),
      participantId,
      pokemonId: pokemon.id,
      pokemonName: pokemon.name,
      priority: maxPriority + 1,
      isAvailable: true,
      cost: pokemon.cost,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    })

    try {
      const { WishlistService } = await import('@/lib/wishlist-service')
      // addToWishlist reports failure as null rather than throwing
      const added = await WishlistService.addToWishlist(roomCode.toLowerCase(), participantId, pokemon)
      if (!added) throw new Error('Wishlist insert failed')
      currentNotify.success('Added to Wishlist', `${pokemon.name} added to your wishlist`, { duration: 2000 })
    } catch (error) {
      useDraftStore.getState().removeWishlistItem(optimisticId)
      log.error('Error adding to wishlist:', error)
      currentNotify.error('Failed to Add', 'Could not add Pokémon to wishlist')
    }
  }, [roomCode, draftStateRef, userIdRef, isSpectatorRef, notifyRef, resolveParticipantId])

  // handleRemoveFromWishlist
  const handleRemoveFromWishlist = useCallback(async (pokemon: Pokemon) => {
    const currentDraftState = draftStateRef.current
    const currentUserId = userIdRef.current
    const currentIsSpectator = isSpectatorRef.current
    const currentNotify = notifyRef.current

    if (!currentDraftState?.userTeamId || !currentUserId || currentIsSpectator) return

    const participantId = await resolveParticipantId(currentDraftState, currentUserId)
    if (!participantId) {
      currentNotify.error('Failed to Remove', 'Could not remove Pokémon from wishlist')
      return
    }

    const itemIds = useDraftStore.getState().wishlistItemsByParticipantId[participantId] || []
    const itemToRemove = itemIds.find(id => {
      const item = useDraftStore.getState().wishlistItemsById[id]
      return item && item.pokemonId === pokemon.id
    })
    let removedItem: import('@/types').WishlistItem | null = null
    if (itemToRemove) {
      removedItem = useDraftStore.getState().wishlistItemsById[itemToRemove] || null
      useDraftStore.getState().removeWishlistItem(itemToRemove)
    }

    try {
      const { WishlistService } = await import('@/lib/wishlist-service')
      const removed = await WishlistService.removeFromWishlist(roomCode.toLowerCase(), participantId, pokemon.id)
      if (!removed) throw new Error('Wishlist delete failed')
      currentNotify.success('Removed from Wishlist', `${pokemon.name} removed from your wishlist`, { duration: 2000 })
    } catch (error) {
      if (removedItem) {
        useDraftStore.getState().addWishlistItem(removedItem)
      }
      log.error('Error removing from wishlist:', error)
      currentNotify.error('Failed to Remove', 'Could not remove Pokémon from wishlist')
    }
  }, [roomCode, draftStateRef, userIdRef, isSpectatorRef, notifyRef, resolveParticipantId])

  // handleInitiateDraft - show confirmation modal
  const handleInitiateDraft = useCallback((pokemon: Pokemon) => {
    const isTieredDraft = draftState?.draftSettings?.scoringSystem === 'tiered'

    if (isTieredDraft) {
      const tierConfig = draftState?.draftSettings?.tierConfig
      if (tierConfig) {
        const tier = getPokemonTier(pokemon.cost, tierConfig.tiers)
        if (!tier) {
          notify.error('Unknown Tier', `${pokemon.name} doesn't fit any tier in your configuration.`, { duration: 5000 })
          return
        }
        const usage = getTierUsage(userTeam?.pickTiers || [])
        const used = usage[tier.name.toUpperCase()] || 0
        if (used >= tier.slotsPerTeam) {
          notify.error(
            'Tier Cap Reached',
            `${tier.label} is full (${used}/${tier.slotsPerTeam}). Choose a Pokemon from a tier with an open slot.`,
            { duration: 5000 }
          )
          return
        }
      }
    } else {
      if (budgetFeasibility?.unsafeIds.has(pokemon.id)) {
        notify.error(
          'Pick Blocked',
          `${formatPokemonName(pokemon.name)} (${pokemon.cost} pts) also takes its cheaper formes out of the pool, and without them you could not fill your remaining ${budgetFeasibility.remainingSlots} slots.`,
          { duration: 6000 }
        )
        return
      }
      if (budgetFeasibility && pokemon.cost > budgetFeasibility.maxAffordableCost) {
        const minReserve = (userTeam?.budgetRemaining ?? 0) - budgetFeasibility.maxAffordableCost
        notify.error(
          'Pick Blocked',
          `${pokemon.name} (${pokemon.cost} pts) would leave you unable to fill your remaining ${budgetFeasibility.remainingSlots} slots. Max you can spend: ${budgetFeasibility.maxAffordableCost} pts (need ${minReserve} reserved).`,
          { duration: 6000 }
        )
        return
      }
    }

    setConfirmationPokemon(pokemon)
    setIsConfirmationOpen(true)
    setIsDetailsOpen(false)
  }, [budgetFeasibility, userTeam?.budgetRemaining, userTeam?.pickTiers, draftState?.draftSettings?.scoringSystem, draftState?.draftSettings?.tierConfig])

  // handleDraftPokemon
  const handleDraftPokemon = useCallback(async (pokemon: Pokemon) => {
    const canDraft = isUserTurn && draftState?.status === 'drafting'
    if (!canDraft) {
      if (draftState?.status !== 'drafting') {
        notify.warning('Draft Not Active', 'The draft is not currently active')
      } else if (!isUserTurn) {
        notify.warning('Not Your Turn', `Please wait for your turn. ${currentTeam?.name} is currently picking.`)
      }
      return
    }

    if (pickInFlightRef.current) return
    setIsDrafting(true)
    pickInFlightRef.current = true
    pickSeqRef.current++
    attemptedPickRef.current = pokemon.id

    const targetTeam = userTeam
    const targetUserId = userId
    if (!targetTeam) { setIsDrafting(false); pickInFlightRef.current = false; return }

    // Optimistic update
    const previousState = draftState
    if (draftState) {
      const optimisticTeams = draftState.teams.map(t =>
        t.id === targetTeam.id
          ? {
              ...t,
              picks: [...t.picks, pokemon.id],
              // Keep the per-pick arrays aligned so the board places the pick on this turn.
              pickCosts: [...t.pickCosts, pokemon.cost || 1],
              pickTurns: [...t.pickTurns, draftState.currentTurn],
              pickTimes: [...t.pickTimes, new Date().toISOString()],
              pickTiers: [
                ...t.pickTiers,
                draftState.draftSettings?.scoringSystem === 'tiered'
                  ? getPokemonTier(pokemon.cost, draftState.draftSettings.tierConfig?.tiers || [])?.name || null
                  : null,
              ],
              budgetRemaining: draftState.draftSettings?.scoringSystem === 'tiered'
                ? t.budgetRemaining
                : t.budgetRemaining - (pokemon.cost || 1),
            }
          : t
      )
      const nextTurn = draftState.currentTurn + 1

      // Regular rounds follow the snake. Past them (make-up round or the draft
      // is complete) nobody is shown on the clock until the server state lands.
      const maxRounds = draftState.draftSettings?.pokemonPerTeam || 10
      const nextTeamId = nextTurn <= draftState.teams.length * maxRounds
        ? teamIdForTurn({ turn: nextTurn, teams: draftState.teams, maxPicks: maxRounds }) ?? ''
        : ''

      setDraftState({
        ...draftState,
        teams: optimisticTeams,
        currentTurn: nextTurn,
        currentTeam: nextTeamId,
      })
    }

    // Wishlist rows are marked drafted by useWishlistSync on the picks INSERT
    // event, i.e. only once the server has accepted the pick.

    try {
      const pickCost = pokemon.cost || 1
      if (!pokemon.cost) {
        log.warn(`Pokemon "${pokemon.name}" (id: ${pokemon.id}) has no cost data. Using minimum cost of 1.`)
      }

      await DraftService.makePick(roomCode.toLowerCase(), targetUserId, pokemon.id, pokemon.name, pickCost)

      try {
        DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
        const freshState = await DraftService.getDraftState(roomCode.toLowerCase())
        if (freshState) {
          setDraftState(transformDraftState(freshState, userId))
        }
      } catch (refreshErr) {
        log.warn('Failed to refresh state after pick:', refreshErr)
      }
      pickInFlightRef.current = false

      notify.success(`${pokemon.name} Drafted!`, `Successfully added ${pokemon.name} to ${targetTeam.name}`, { duration: 3000 })

      setSelectedPokemon(null)
      setIsDetailsOpen(false)
      setPreDraftPokemonId(null)
    } catch (err) {
      log.error('Error making pick:', err)

      if (previousState) {
        setDraftState(previousState)
      }

      const errorMessage = err instanceof Error ? err.message : 'Failed to make pick'
      const errorKey = `pick-error-${errorMessage.substring(0, 50)}`

      if (!shouldShowNotification(errorKey, 3000)) {
        setIsDrafting(false)
        return
      }

      try {
        DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
        const freshState = await DraftService.getDraftState(roomCode.toLowerCase())
        if (freshState) {
          setDraftState(transformDraftState(freshState, userId))
        }
      } catch (refreshErr) {
        log.warn('Failed to refresh state after pick error:', refreshErr)
      }

      if (errorMessage.includes('not part of this draft') || errorMessage.includes('not found')) {
        notify.error('Session Error', 'Your session may have expired. Please refresh the page and rejoin the draft.', { duration: 8000 })
      } else if (errorMessage.toLowerCase().includes('not your turn')) {
        notify.warning('Turn Changed', 'The turn has advanced. Refreshing your view...', { duration: 3000 })
      } else if (errorMessage.includes('Insufficient budget')) {
        notify.error('Insufficient Budget', errorMessage, { duration: 5000 })
      } else if (errorMessage.includes('not legal in this format')) {
        notify.error('Invalid Pokemon', errorMessage, { duration: 5000 })
      } else if (errorMessage.includes('maximum number')) {
        notify.error('Team Full', errorMessage, { duration: 5000 })
      } else {
        notify.error('Draft Failed', friendlyError(err, 'The pick did not go through. Please try again.'), { duration: 5000 })
      }
    } finally {
      setIsDrafting(false)
      pickInFlightRef.current = false
      // Another team's pick or a server tick may have landed while realtime
      // refreshes were suppressed; catch up once.
      if (pendingRefreshRef.current) {
        pendingRefreshRef.current = false
        try {
          DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
          const freshState = await DraftService.getDraftState(roomCode.toLowerCase())
          if (freshState) {
            setDraftState(transformDraftState(freshState, userId))
          }
        } catch (refreshErr) {
          log.warn('Failed to replay skipped refresh after pick:', refreshErr)
        }
      }
    }
  }, [isUserTurn, draftState, currentTeam, userTeam, userId, roomCode, shouldShowNotification, transformDraftState, setDraftState])

  const handleSetPreDraft = useCallback((pokemon: Pokemon) => {
    const state = draftStateRef.current
    if (!state?.userTeamId || isSpectator) return
    if (state.status !== 'drafting' || state.userTeamId === state.currentTeam) return
    setPreDraftPokemonId(prev => prev === pokemon.id ? null : pokemon.id)
  }, [isSpectator])

  const handleClearPreDraft = useCallback(() => {
    setPreDraftPokemonId(null)
  }, [])

  const copyRoomCode = useCallback(() => {
    navigator.clipboard.writeText(roomCode)
    notify.success('Room Code Copied!', `${roomCode} copied to clipboard`)
  }, [roomCode])

  const shareRoom = useCallback(() => {
    const shareUrl = `${window.location.origin}/join-draft?code=${roomCode}`
    navigator.clipboard.writeText(shareUrl)
    notify.success('Share Link Copied!', 'Invite link copied to clipboard')
  }, [roomCode])

  const startDraft = useCallback(async () => {
    if (!draftState || !draftState.teams || draftState.teams.length < 2) {
      notify.warning('Cannot Start Draft', 'Need at least 2 teams to start the draft')
      return
    }

    if (isStarting) return

    setIsStarting(true)
    try {
      await DraftService.startDraft(roomCode.toLowerCase())
      // Don't rely on the realtime echo of our own write: the postgres_changes
      // subscription can still be registering right after page load, and a
      // missed event leaves the host stuck on "Waiting".
      try {
        DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
        const freshState = await DraftService.getDraftState(roomCode.toLowerCase())
        if (freshState) setDraftState(transformDraftState(freshState, userId))
      } catch (refreshErr) {
        log.warn('Failed to refresh state after start:', refreshErr)
      }
      setShowOrderReveal(true)
      setTimeout(() => { setIsStarting(false) }, 1000)
    } catch (err) {
      log.error('Error starting draft:', err)
      notify.error('Failed to Start Draft', friendlyError(err, 'Failed to start draft. Please try again.'))
      setIsStarting(false)
    }
  }, [draftState, roomCode, isStarting, setDraftState, transformDraftState, userId])

  // Host controls re-read state after a write so the button/badge flip even if
  // realtime is down, and rethrow so DraftControls only toasts success on success.
  const refreshDraftState = useCallback(async () => {
    try {
      DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
      const fresh = await DraftService.getDraftState(roomCode.toLowerCase())
      if (fresh) setDraftState(transformDraftState(fresh, userId))
    } catch (err) {
      log.warn('Failed to refresh state after host action:', err)
    }
  }, [roomCode, setDraftState, transformDraftState, userId])

  const handlePauseDraft = useCallback(async () => {
    try {
      await DraftService.pauseDraft(roomCode.toLowerCase())
    } catch (err) {
      log.error('Error pausing draft:', err)
      notify.error('Failed to Pause', friendlyError(err, 'Failed to pause draft'))
      throw err
    } finally {
      await refreshDraftState()
    }
  }, [roomCode, refreshDraftState])

  const handleResumeDraft = useCallback(async () => {
    try {
      await DraftService.unpauseDraft(roomCode.toLowerCase())
    } catch (err) {
      log.error('Error resuming draft:', err)
      notify.error('Failed to Resume', friendlyError(err, 'Failed to resume draft'))
      throw err
    } finally {
      await refreshDraftState()
    }
  }, [roomCode, refreshDraftState])

  const handleEndDraft = useCallback(async () => {
    try {
      await DraftService.endDraft(roomCode.toLowerCase())
    } catch (err) {
      log.error('Error ending draft:', err)
      notify.error('Failed to End Draft', friendlyError(err, 'Failed to end draft'))
      throw err
    }
  }, [roomCode])

  const handleResetDraft = useCallback(async () => {
    try {
      await DraftService.resetDraft(roomCode.toLowerCase())
      router.refresh()
    } catch (err) {
      log.error('Error resetting draft:', err)
      notify.error('Failed to Reset Draft', friendlyError(err, 'Failed to reset draft'))
      throw err
    }
  }, [roomCode, router])

  const handleDeleteDraft = useCallback(async () => {
    try {
      await DraftService.deleteDraft(roomCode.toLowerCase(), userId)
      UserSessionService.removeDraftParticipation(roomCode.toLowerCase())
      notify.success('Draft Deleted', 'The draft has been deleted. All participants have been notified.')
      setTimeout(() => { router.push('/my-drafts') }, 1500)
    } catch (err) {
      log.error('Error deleting draft:', err)
      notify.error('Failed to Delete Draft', friendlyError(err, 'Failed to delete draft'))
    }
  }, [roomCode, userId, router])

  const handleShuffleDraftOrder = useCallback(async () => {
    if (isShuffling) return

    try {
      setIsShuffling(true)
      await DraftService.shuffleDraftOrder(roomCode.toLowerCase())

      const updatedState = await DraftService.getDraftState(roomCode.toLowerCase())
      if (updatedState) {
        const newState = transformDraftState(updatedState, userId)
        setDraftState(prev => prev === newState ? prev : newState)
      }

      notify.success('Draft Order Shuffled!', 'Team draft order has been randomized. Check the Draft Order section.')
    } catch (err) {
      log.error('Error shuffling draft order:', err)
      notify.error('Failed to Shuffle', friendlyError(err, 'Failed to shuffle draft order'))
    } finally {
      setIsShuffling(false)
    }
  }, [roomCode, userId, transformDraftState, isShuffling, setDraftState])

  const handleAdvanceTurn = useCallback(async () => {
    try {
      await DraftService.advanceTurn(roomCode.toLowerCase())
    } catch (err) {
      log.error('Error advancing turn:', err)
      notify.error('Failed to Advance Turn', friendlyError(err, 'Failed to advance turn'))
      throw err
    }
  }, [roomCode])

  const handleViewResults = useCallback(() => {
    router.push(`/draft/${roomCode}/results`)
  }, [roomCode, router])

  const handleRemoveTeam = useCallback(async (teamId: string) => {
    try {
      await DraftService.removeTeam(roomCode.toLowerCase(), teamId)
      notify.success('Team Removed', 'The team has been removed from the draft')
    } catch (err) {
      log.error('Error removing team:', err)
      notify.error('Failed to Remove Team', friendlyError(err, 'Failed to remove team'))
    }
  }, [roomCode])

  const handleSetTimer = useCallback(async (seconds: number) => {
    try {
      const isActive = draftState?.status === 'drafting'
      await DraftService.updateTimerSetting(roomCode.toLowerCase(), seconds)
      if (isActive) {
        notify.info('Timer Updated', 'Timer updated — the current turn restarts with the new limit.')
      } else {
        notify.success('Timer Updated', `Turn timer set to ${seconds} seconds`)
      }
    } catch (err) {
      log.error('Error updating timer:', err)
      notify.error('Failed to Update Timer', friendlyError(err, 'Failed to update timer'))
    }
  }, [roomCode, draftState?.status])

  const handleUndoLastPick = useCallback(async () => {
    if (!roomCode || !draftState) return

    try {
      await DraftService.undoLastPick(roomCode.toLowerCase(), userId)
    } catch (err) {
      log.error('Error undoing pick:', err)
      notify.error('Undo Failed', friendlyError(err, 'Failed to undo pick'), { duration: 5000 })
      throw err
    }
    await refreshDraftState()
  }, [roomCode, draftState, userId, refreshDraftState])

  const lastPingTimeRef = useRef(0)
  const handlePingCurrentPlayer = useCallback(async () => {
    const now = Date.now()
    if (now - lastPingTimeRef.current < 5000) {
      notify.warning('Slow Down', 'Please wait a few seconds between pings')
      return
    }
    lastPingTimeRef.current = now

    try {
      const { supabase } = await import('@/lib/supabase')
      if (!supabase) return

      // private: true — gated by realtime.messages RLS (migration 029):
      // only participants of the draft owning this room code may broadcast.
      const sent = await supabase
        .channel(`ping:${roomCode.toLowerCase()}`, { config: { private: true } })
        .send({
          type: 'broadcast',
          event: 'ping_player',
          payload: { from: userId, timestamp: now }
        })

      // send() resolves 'ok' | 'timed out' | 'error'; only 'ok' left this browser.
      if (sent !== 'ok') {
        notify.warning('Ping not sent', 'Could not reach the draft room. Try again.')
        return
      }
      const team = draftState?.teams.find(t => t.id === draftState?.currentTeam)
      notify.info('Ping Sent', `Notified ${team?.userName || 'current player'}`)
    } catch (err) {
      log.error('Error pinging player:', err)
    }
  }, [roomCode, userId, draftState?.teams, draftState?.currentTeam])

  const handleJoinFromLink = useCallback(async () => {
    if (!authUser?.id || !joinTeamName.trim()) return
    try {
      const { grantDraftAccess } = await import('@/lib/draft-access')
      grantDraftAccess(roomCode, false)
      await DraftService.joinDraft({
        roomCode: roomCode.toLowerCase(),
        userId: authUser.id,
        teamName: joinTeamName.trim(),
      })
      DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
      const dbState = await DraftService.getDraftState(roomCode.toLowerCase())
      if (dbState) {
        setDraftState(transformDraftState(dbState, authUser.id))
      }
      notify.success('Joined!', `You've joined as ${joinTeamName.trim()}`)
    } catch (err) {
      log.error('Error joining from link:', err)
      notify.error('Failed to Join', friendlyError(err, 'Could not join draft'))
    }
  }, [authUser?.id, joinTeamName, roomCode, transformDraftState, setDraftState])

  const handleRequestNotificationPermission = useCallback(() => {
    requestBrowserNotificationPermission()
  }, [requestBrowserNotificationPermission])

  const noopCallback = useCallback(async () => {}, [])

  return {
    handleDraftPokemon,
    handleInitiateDraft,
    handleViewDetails,
    handleSetPreDraft,
    handleClearPreDraft,
    startDraft,
    handlePauseDraft,
    handleResumeDraft,
    handleEndDraft,
    handleResetDraft,
    handleDeleteDraft,
    handleShuffleDraftOrder,
    handleAdvanceTurn,
    handleRemoveTeam,
    handleSetTimer,
    handleUndoLastPick,
    handlePingCurrentPlayer,
    handleViewResults,
    handleJoinFromLink,
    handleAddToWishlist,
    handleRemoveFromWishlist,
    copyRoomCode,
    shareRoom,
    handleRequestNotificationPermission,
    noopCallback,
    isDrafting,
    isShuffling,
    isStarting,
    showOrderReveal,
    setShowOrderReveal,
    selectedPokemon,
    setSelectedPokemon,
    detailsPokemon,
    isDetailsOpen,
    setIsDetailsOpen,
    confirmationPokemon,
    isConfirmationOpen,
    setIsConfirmationOpen,
    preDraftPokemonId,
    joinTeamName,
    setJoinTeamName,
    pickInFlightRef,
    pendingRefreshRef,
    pickSeqRef,
    attemptedPickRef,
  }
}
