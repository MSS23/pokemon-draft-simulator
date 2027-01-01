import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Pokemon } from '@/types'
import { DraftService } from '@/lib/draft-service'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import { createLogger } from '@/lib/logger'
import { supabase, prepareRealtimeAuth } from '@/lib/supabase'
import { calculateDeadlineTimeRemaining } from '@/lib/draft-timer'
import { getServerClockOffsetMs, syncServerClockOffset } from '@/lib/server-clock'
import { lotPause } from '@/lib/auction-pause'
import { auctionNominatorTeamId } from '@/utils/draft'
import { formatPokemonName } from '@/utils/pokemon'

const log = createLogger('useDraftAuction')

export interface AuctionState {
  id: string
  pokemon_id: string
  pokemon_name: string
  nominated_by: string
  current_bid: number
  current_bidder: string | null
  auction_end: string
  status: 'active' | 'completed' | 'cancelled'
  paused_at?: string | null
  updated_at?: string | null
}

export interface DraftAuctionResult {
  currentAuction: AuctionState | null
  /** Seconds left; stands still while the lot is paused. */
  auctionTimeRemaining: number
  /** When the live lot's clock stopped (server time); null while it runs. */
  auctionPausedAt: string | null
  canNominate: boolean
  nominationUserTeam: { id: string; name: string; budgetRemaining: number } | null
  nominationCurrentTeam: { id: string; name: string; draftOrder: number } | null
  currentNominatingTeam: { id: string; name: string; userName: string; draftOrder: number; picks: string[]; budgetRemaining: number; pickCosts: number[] } | null
  handleNominatePokemon: (pokemon: Pokemon, startingBid: number, duration: number) => Promise<void>
  /** False when the bid was refused; the reason has been shown. */
  handlePlaceBid: (amount: number) => Promise<boolean>
  handleAuctionTimeExpired: () => Promise<void>
  handleExtendAuctionTime: (seconds: number) => Promise<void>
}

interface UseDraftAuctionParams {
  isAuctionDraft: boolean
  roomCode: string
  userId: string
  draftStatus?: 'waiting' | 'drafting' | 'completed' | 'paused'
  /** drafts.settings.turnPausedAt: when the host paused, for a lot row without paused_at. */
  turnPausedAt?: unknown
  currentTurn?: number
  teams: Array<{
    id: string
    name: string
    userName: string
    draftOrder: number
    picks: string[]
    budgetRemaining: number
    pickCosts: number[]
  }>
  userTeam: {
    id: string
    name: string
    budgetRemaining: number
    draftOrder: number
    picks: string[]
  } | null
  selectedPokemon: Pokemon | null
  setSelectedPokemon: (p: Pokemon | null) => void
}

export function useDraftAuction({
  isAuctionDraft,
  roomCode,
  userId,
  draftStatus,
  turnPausedAt,
  currentTurn,
  teams,
  userTeam,
  selectedPokemon: _selectedPokemon,
  setSelectedPokemon,
}: UseDraftAuctionParams): DraftAuctionResult {
  const [currentAuction, setCurrentAuction] = useState<AuctionState | null>(null)
  const [auctionTimeRemaining, setAuctionTimeRemaining] = useState(0)
  const serverClockOffsetMs = useRef(0)

  // Bumped by every live auction event, so a fetch that started before the
  // event cannot overwrite it with an older answer.
  const liveEventSeq = useRef(0)
  const fetchSeq = useRef(0)
  const appliedFetchSeq = useRef(0)

  // Load current auction for auction drafts
  const loadCurrentAuction = useCallback(async () => {
      if (!isAuctionDraft || !roomCode) return

      try {
        const seq = liveEventSeq.current
        const request = ++fetchSeq.current
        const auction = await DraftService.getCurrentAuction(roomCode.toLowerCase(), { throwOnError: true })
        if (seq !== liveEventSeq.current || request < appliedFetchSeq.current) return
        appliedFetchSeq.current = request
        setCurrentAuction(auction)
      } catch (error) {
        log.error('Error loading current auction:', error)
      }
  }, [isAuctionDraft, roomCode])

  useEffect(() => {
    loadCurrentAuction()
  }, [loadCurrentAuction, currentTurn, draftStatus])

  // Slow check: Realtime drops events over the project's rate limit, and a lost bid sends no other signal.
  useEffect(() => {
    if (!isAuctionDraft || (draftStatus !== 'drafting' && draftStatus !== 'paused')) return
    const id = setInterval(() => { if (document.visibilityState === 'visible') void loadCurrentAuction() }, 15000)
    return () => clearInterval(id)
  }, [isAuctionDraft, draftStatus, loadCurrentAuction])

  // Price, bidder, status, new nominations and time extensions are live server
  // state. Subscribe to the auction row itself so every participant sees the
  // same headline values without reloading.
  useEffect(() => {
    if (!isAuctionDraft || !roomCode || !supabase) return
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let attempts = 0
    let live = false

    // Bounded backoff retry: re-arms Realtime auth (fresh Clerk token) each time.
    const retry = () => {
      live = false
      if (cancelled || retryTimer || attempts >= 5) return
      // Detach first: removeChannel reports CLOSED on the old channel, which must not retry again.
      const old = channel
      channel = null
      if (old && supabase) supabase.removeChannel(old)
      retryTimer = setTimeout(() => {
        retryTimer = null
        void subscribe()
      }, Math.min(1000 * 2 ** attempts++, 15000))
    }

    const subscribe = async () => {
      try {
        const draft = await DraftService.getDraftState(roomCode.toLowerCase())
        if (!draft || cancelled || !supabase) return

        const { token, signedIn } = await prepareRealtimeAuth()
        if (cancelled) return
        if (signedIn && !token) {
          log.warn('auction-live: no Realtime token yet, retrying')
          retry()
          return
        }

        const joined = supabase
          .channel(`auction-live:${draft.draft.id}`, { config: { private: true } })
          .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'auctions',
            filter: `draft_id=eq.${draft.draft.id}`,
          }, (payload) => {
            liveEventSeq.current++
            if (payload.eventType === 'DELETE') {
              const deleted = payload.old as Partial<AuctionState>
              setCurrentAuction((current) => current?.id === deleted.id ? null : current)
              return
            }
            const nextAuction = payload.new as AuctionState
            setCurrentAuction(nextAuction)
            if (nextAuction.status !== 'active') {
              setTimeout(() => {
                setCurrentAuction((current) => current?.id === nextAuction.id ? null : current)
              }, 3000)
            }
          })
        channel = joined
        joined.subscribe((status) => {
            if (channel !== joined) return
            if (status === 'SUBSCRIBED') {
              attempts = 0
              live = true
              // Nominations made while the channel was down sent no event here.
              void loadCurrentAuction()
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              // CLOSED on the live channel is server-side: Realtime drops a private
              // channel when its Clerk token expires before the next refresh.
              log.warn('auction-live channel down, resubscribing', status)
              retry()
            }
          })
      } catch (error) {
        // Usually the network is down: without a retry here the channel stayed dead for good.
        log.warn('Could not subscribe to live auction state', error)
        retry()
      }
    }

    // Back online: the bounded retries may be used up, and a bid may have been missed.
    const onOnline = () => {
      void loadCurrentAuction()
      if (live) return
      attempts = 0
      if (retryTimer) clearTimeout(retryTimer)
      retryTimer = null
      retry()
    }
    window.addEventListener('online', onOnline)

    subscribe()
    return () => {
      cancelled = true
      window.removeEventListener('online', onOnline)
      if (retryTimer) clearTimeout(retryTimer)
      const old = channel
      channel = null
      if (old && supabase) supabase.removeChannel(old)
    }
  }, [isAuctionDraft, roomCode, loadCurrentAuction])

  const pause = lotPause(currentAuction?.status === 'active' ? currentAuction : null, draftStatus === 'paused', turnPausedAt)
  const auctionPausedAt = useMemo(
    () => pause.paused ? pause.at ?? new Date(Date.now() + getServerClockOffsetMs()).toISOString() : null,
    [pause.paused, pause.at],
  )

  useEffect(() => {
    if (!isAuctionDraft || currentAuction?.status !== 'active') {
      setAuctionTimeRemaining(0)
      return
    }
    if (auctionPausedAt) {
      setAuctionTimeRemaining(calculateDeadlineTimeRemaining({
        deadline: currentAuction.auction_end,
        nowMs: Date.parse(auctionPausedAt),
      }))
      return
    }

    let cancelled = false
    const update = () => setAuctionTimeRemaining(calculateDeadlineTimeRemaining({
      deadline: currentAuction.auction_end,
      serverClockOffsetMs: serverClockOffsetMs.current,
    }))
    // Shared, cached clock sync (server-clock.ts): re-running this effect on
    // every bid no longer costs a /api/time call per client.
    const syncClock = async () => {
      const offset = await syncServerClockOffset()
      if (!cancelled) {
        serverClockOffsetMs.current = offset
        update()
      }
    }

    update()
    syncClock()
    const interval = setInterval(update, 1000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [currentAuction?.auction_end, currentAuction?.status, auctionPausedAt, isAuctionDraft, roomCode])

  // Calculate current nominating team for auction drafts
  const currentNominatingTeam = useMemo(() => {
    if (!isAuctionDraft || !teams.length || currentAuction) return null

    const nominatorId = auctionNominatorTeamId(currentTurn ?? 1, teams)
    return teams.find(t => t.id === nominatorId) || null
  }, [isAuctionDraft, teams, currentAuction, currentTurn])

  const canNominate = useMemo(() => {
    if (!isAuctionDraft || currentAuction || draftStatus !== 'drafting') return false
    if (!currentNominatingTeam || !userTeam) return false
    return currentNominatingTeam.id === userTeam.id
  }, [isAuctionDraft, currentAuction, draftStatus, currentNominatingTeam, userTeam])

  const nominationUserTeam = useMemo(() => {
    if (!userTeam) return null
    return {
      id: userTeam.id,
      name: userTeam.name,
      budgetRemaining: userTeam.budgetRemaining,
    }
  }, [userTeam])

  const nominationCurrentTeam = useMemo(() => {
    if (!currentNominatingTeam) return null
    return {
      id: currentNominatingTeam.id,
      name: currentNominatingTeam.name,
      draftOrder: currentNominatingTeam.draftOrder,
    }
  }, [currentNominatingTeam])

  const handleNominatePokemon = useCallback(async (pokemon: Pokemon, startingBid: number, duration: number) => {
    try {
      await DraftService.nominatePokemon(
        roomCode.toLowerCase(),
        userId,
        pokemon.id,
        pokemon.name,
        startingBid,
        duration
      )
      await loadCurrentAuction()
      notify.success('Auction Started!', `${pokemon.name} has been nominated for auction`, { duration: 3000 })
      setSelectedPokemon(null)
    } catch (err) {
      log.error('Error nominating Pokemon:', err)
      notify.error('Nomination Failed', friendlyError(err, 'Failed to nominate Pokemon'), { duration: 5000 })
    }
  }, [roomCode, userId, setSelectedPokemon, loadCurrentAuction])

  const handlePlaceBid = useCallback(async (amount: number) => {
    if (!currentAuction) return false

    try {
      await DraftService.placeBid(roomCode.toLowerCase(), userId, currentAuction.id, amount)
      await loadCurrentAuction()
      notify.success('Bid Placed!', `You bid $${amount} on ${formatPokemonName(currentAuction.pokemon_name)}`, { duration: 2000 })
      return true
    } catch (err) {
      log.error('Error placing bid:', err)
      if (draftStatus === 'paused' || (err instanceof Error && /paused|draft is not active/i.test(err.message))) {
        notify.warning('Draft Paused', 'Bids are closed while the draft is paused. You can bid again when the host resumes it.')
        return false
      }
      notify.error('Bid Failed', friendlyError(err, 'Failed to place bid'))
      return false
    }
  }, [currentAuction, roomCode, userId, draftStatus, loadCurrentAuction])

  const handleAuctionTimeExpired = useCallback(async () => {
    if (!currentAuction) return

    // resolve_auction is a no-op until the server clock passes auction_end, so
    // a client clock that is slightly ahead must retry instead of leaving the
    // auction on "SOLD!" until the cron sweep.
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 1000))
      // Per attempt: one failed request must not end the retries.
      try {
        await DraftService.resolveAuction(roomCode.toLowerCase(), currentAuction.id)
        const live = await DraftService.getCurrentAuction(roomCode.toLowerCase(), { throwOnError: true })
        if (!live || live.id !== currentAuction.id) {
          await loadCurrentAuction()
          notify.info('Auction Ended', `Auction for ${currentAuction.pokemon_name} has concluded`, { duration: 3000 })
          return
        }
      } catch (err) {
        log.error('Error resolving auction:', err)
      }
    }
  }, [currentAuction, roomCode, loadCurrentAuction])

  const handleExtendAuctionTime = useCallback(async (seconds: number) => {
    if (!currentAuction) return

    try {
      await DraftService.extendAuctionTime(roomCode.toLowerCase(), currentAuction.id, seconds)
      await loadCurrentAuction()
      notify.info('Auction Extended', `Added ${seconds} seconds to the auction`, { duration: 2000 })
    } catch (err) {
      log.error('Error extending auction:', err)
    }
  }, [currentAuction, roomCode, loadCurrentAuction])

  return {
    currentAuction,
    auctionTimeRemaining,
    auctionPausedAt,
    canNominate,
    nominationUserTeam,
    nominationCurrentTeam,
    currentNominatingTeam,
    handleNominatePokemon,
    handlePlaceBid,
    handleAuctionTimeExpired,
    handleExtendAuctionTime,
  }
}
