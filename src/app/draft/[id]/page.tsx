'use client'

/**
 * Draft Room Page - Multi-user real-time Pokemon drafting
 * Cache bust: 2025-10-14-v3-fix-infinite-loop
 *
 * Hooks extracted into focused modules:
 * - useDraftSession: userId resolution, auth state
 * - useDraftActions: all draft action callbacks + UI state
 * - useDraftAuction: auction-specific state and callbacks
 * - useDraftTimers: pick timer, auto-skip logic
 * - useDraftActivity: activity feed, sidebar, notification dedup
 */

import { useState, useEffect, useCallback, useMemo, useRef, useTransition } from 'react'
import dynamic from 'next/dynamic'
import { loadFailed } from '@/components/ui/load-failed'
import { useParams, useSearchParams, useRouter } from 'next/navigation'
import { usePokemonListByFormat } from '@/hooks/usePokemon'
import { useFormePricedPool } from '@/hooks/useFormePricedPool'
import { useFormePricing } from '@/hooks/useFormePricing'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Copy, Share2, History, Crown, Clock, CheckCircle2, Eye } from 'lucide-react'
import { DraftService, type DraftState as DBDraftState } from '@/lib/draft-service'
import { UserSessionService } from '@/lib/user-session'
import { notify } from '@/lib/notifications'
import { cn } from '@/lib/utils'
import Link from 'next/link'
import { InviteShareButton } from '@/components/draft/InviteShareButton'
import { RoomSkeleton } from '@/components/draft/room/RoomSkeleton'
import { EnhancedErrorBoundary } from '@/components/ui/enhanced-error-boundary'
import { useDraftRealtime } from '@/hooks/useDraftRealtime'
import { DraftRealtimeContext } from './DraftRealtimeContext'
import { TurnStateOverlay } from '@/components/draft/TurnStateOverlay'
import { OnTheClockHero } from '@/components/draft/OnTheClockHero'
import { PausedDraftBanner } from '@/components/draft/PausedDraftBanner'
import { PickRevealOverlay } from '@/components/draft/PickRevealOverlay'
import { ConnectionPill } from '@/components/draft/ConnectionStatus'
import { useRoomConnection } from '@/hooks/useRoomConnection'
import { useMeasuredHeight } from '@/hooks/useMeasuredHeight'
import { useVisualViewportTop } from '@/hooks/useVisualViewportTop'
import { getMaxAffordableCost, openSlotCosts, unsafeFormes, unsafePicks } from '@/utils/budget-feasibility'
import { formatPokemonName } from '@/utils/pokemon'
import { getTierUsage } from '@/lib/tier-utils'
import { useDraftSession } from '@/hooks/useDraftSession'
import { useDraftActions, type DraftUIState } from '@/hooks/useDraftActions'
import { copyText } from '@/lib/copy-text'
import { useDraftAuction } from '@/hooks/useDraftAuction'
import { useLatest } from '@/hooks/useLatest'
import { useDraftActivity } from '@/hooks/useDraftActivity'

// Critical components - load immediately
import { RoomClock, ClockValue } from '@/components/draft/room/RoomClock'
import { RoomPool } from '@/components/draft/room/RoomPool'
import TeamRoster from '@/components/team/TeamRoster'
import SoundToggle from '@/components/draft/SoundToggle'
import { usePickAlerts, usePickAlertSetting } from '@/hooks/usePickAlerts'
import { NotificationPrompt } from '@/components/draft/NotificationPrompt'
import { PickAlertsSwitch } from '@/components/draft/PickAlertsSwitch'
import { requestNotificationPermission, turnOffPush } from '@/lib/push-notifications'
import { createLogger } from '@/lib/logger'
import { isFeatureEnabled } from '@/lib/env'
import { getChatAccess, isChatWritable } from '@/lib/draft-chat'
import { deriveDisplayName, authUserNameSource } from '@/lib/display-name'
import { useDraftChat } from '@/hooks/useDraftChat'
import { DraftChatDock, DraftChatPanel, DraftChatSection, DraftChatToggle } from '@/components/draft/DraftChat'
import { useDraftStore } from '@/stores/draftStore'
import { draftSounds } from '@/lib/draft-sounds'
import { resolvePokemonPickAction, canUndoLastPick, draftStatusBadgeLabel, teamIdForTurn, auctionNominatorTeamId } from '@/utils/draft'
import { fetchMakeupQueue } from '@/lib/draft-picks-service'
import { getAutoDraft, setAutoDraft } from '@/lib/auto-draft'
import { useWishlistSync } from '@/hooks/useWishlistSync'
import { bidSeconds, type QuietHours } from '@/lib/draft-clock'
import type { PriceCap } from '@/lib/draft-feasibility'
import type { AutoDraftControl } from '@/components/draft/PickQueueParts'
import { TeamsStrip, viewerTurnLabel } from '@/components/draft/room/TeamsStrip'
import { PresenceRow } from '@/components/draft/room/PresenceRow'
import { ReconnectingBanner } from '@/components/draft/room/ReconnectingBanner'
import { presenceRows, uniquePicks } from '@/lib/draft-resync'
import { announceAutoPick, claimAutoPickNotice, pickFromTick } from '@/lib/auto-pick-notice'
import { useOwnAutoPicks } from '@/hooks/useOwnAutoPicks'
import { useTurnTitleFlash } from '@/hooks/useTurnTitleFlash'
import { PickFeed } from '@/components/draft/room/PickFeed'
import { MobileTabBar, type RoomTab } from '@/components/draft/room/MobileTabBar'
import { usePrepData } from '@/hooks/usePrepData'
import { getPrepRules } from '@/lib/prep/format-rules'
import { HotkeyHelp } from '@/components/draft/room/HotkeyHelp'
import { TeamNeeds } from '@/components/draft/room/TeamNeeds'
import { useJustPicked } from '@/components/draft/room/useJustPicked'
import {
  buildFeed,
  nextUpTeams,
  picksUntilTeam,
} from '@/components/draft/room/room-logic'
import type { Pokemon } from '@/types'

const log = createLogger('DraftPage')

// Heavy components - lazy load with loading states
const DraftConfirmationModal = dynamic(() => import('@/components/draft/DraftConfirmationModal').then(m => m.default, loadFailed), { ssr: false })

const DraftControls = dynamic(() => import('@/components/draft/DraftControls').then(m => m.default, loadFailed), {
  ssr: false,
  loading: () => <div className="h-20 bg-muted rounded-lg animate-pulse" />
})

const DraftResults = dynamic(() => import('@/components/draft/DraftResults').then(m => m.default, loadFailed), {
  ssr: false,
  loading: () => <div className="h-screen bg-muted animate-pulse" />
})

const AuctionBiddingInterface = dynamic(() => import('@/components/draft/AuctionBiddingInterface').then(m => m.default, loadFailed), {
  ssr: false,
  loading: () => <div className="h-64 bg-muted rounded-lg animate-pulse" />
})

const AuctionTimer = dynamic(() => import('@/components/draft/AuctionTimer').then(m => m.default, loadFailed), {
  ssr: false,
  loading: () => <div className="h-32 bg-muted rounded-lg animate-pulse" />
})

const AuctionNomination = dynamic(() => import('@/components/draft/AuctionNomination').then(m => m.default, loadFailed), {
  ssr: false,
  loading: () => <div className="h-40 bg-muted rounded-lg animate-pulse" />
})

const SpectatorMode = dynamic(() => import('@/components/draft/SpectatorMode').then(m => m.default, loadFailed), {
  ssr: false,
  loading: () => <div className="h-96 bg-muted rounded-lg animate-pulse" />
})

const AuctionNotifications = dynamic(() => import('@/components/draft/AuctionNotifications').then(m => m.default, loadFailed), {
  ssr: false
})

const WishlistManager = dynamic(() => import('@/components/draft/WishlistManager').then(m => m.default, loadFailed), { ssr: false })

const MobileWishlistSheet = dynamic(() => import('@/components/draft/MobileWishlistSheet').then(m => m.default, loadFailed), { ssr: false })

const DraftOrderReveal = dynamic(() => import('@/components/draft/DraftOrderReveal').then(m => m.default, loadFailed), { ssr: false })

const ConfettiCelebration = dynamic(() => import('@/components/draft/ConfettiCelebration').then(m => m.default, () => () => null), { ssr: false })

const SeasonActions = dynamic(() => import('@/components/draft/SeasonActions').then(m => m.SeasonActions, loadFailed), { ssr: false })

const PokemonDetailsModal = dynamic(() => import('@/components/pokemon/PokemonDetailsModal').then(m => m.default, loadFailed), { ssr: false })

const DraftActivitySidebar = dynamic(() => import('@/components/draft/DraftActivitySidebar').then(m => m.default, loadFailed), { ssr: false })

const AuthModal = dynamic(() => import('@/components/auth/AuthModal').then(m => m.AuthModal, loadFailed), { ssr: false })

const DraftTour = dynamic(() => import('@/components/draft/DraftTour').then(m => m.DraftTour, loadFailed), { ssr: false })

// Board views: fetched once the pool is up (loadBoardViews), so a tab opens at once.
const loadDraftBoard = () => import('@/components/draft/DraftBoard').then(m => m.DraftBoard, loadFailed)
const loadTeamHQ = () => import('@/components/draft/hq/TeamHQPanel').then(m => m.TeamHQPanel, loadFailed)
const loadTypeChart = () => import('@/components/draft/room/TypeChart').then(m => m.TypeChart, loadFailed)
const loadBoardViews = () => { void Promise.all([loadDraftBoard(), loadTeamHQ(), loadTypeChart()]).catch(() => {}) }
const boardLoading = () => <div className="h-64 bg-muted rounded-lg animate-pulse" />
const DraftBoard = dynamic(loadDraftBoard, { ssr: false, loading: boardLoading })
const TeamHQPanel = dynamic(loadTeamHQ, { ssr: false, loading: boardLoading })
const TypeChart = dynamic(loadTypeChart, { ssr: false, loading: boardLoading })

// Stable empty array to prevent infinite re-renders (React #185)
const EMPTY_ARRAY: never[] = []
const EMPTY_TEAMS: DraftUIState['teams'] = []


export default function DraftRoomPage() {
  const params = useParams()
  const searchParams = useSearchParams()
  const router = useRouter()

  const roomCode = (params.id as string)?.toUpperCase()
  const isHostParam = searchParams.get('isHost') === 'true'
  const isSpectatorParam = searchParams.get('spectator') === 'true'

  // Mobile tab state (bottom tab bar under 768 px) and Board/Teams view toggle
  const [activeTab, setActiveTab] = useState<RoomTab>('pool')
  const [boardExpanded, setBoardExpanded] = useState(false)
  const [boardView, setBoardView] = useState<'board' | 'teams' | 'hq'>('board')
  const [isQueueSheetOpen, setIsQueueSheetOpen] = useState(false)
  const mobileViews = useRef<HTMLDivElement>(null)
  const handleTabChange = useCallback((tab: RoomTab) => {
    setActiveTab(tab)
    setBoardExpanded(tab === 'board' || tab === 'teams' || tab === 'hq')
    if (tab === 'board' || tab === 'teams' || tab === 'hq') setBoardView(tab)
    mobileViews.current?.scrollIntoView?.({ block: 'start' })
  }, [])
  // Owed-pick queue of wishlist_then_skip drafts (get_current_team_id reads the same rows).
  const makeupQueueRef = useRef<string[] | null>(null)
  const refreshSeqRef = useRef(0)
  /** Sequence number of the newest answer on screen; the page load gives way to it. */
  const appliedSeqRef = useRef(0)
  const [makeupQueue, setMakeupQueue] = useState<string[] | null>(null)

  // Real draft state from Supabase
  const [draftState, setDraftState] = useState<DraftUIState | null>(null)
  const [, startTransition] = useTransition()
  // 'missing' = no such room or a private one (RLS hides it, both read the same); 'failed' = the load broke.
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)

  // --- Session hook ---
  const {
    userId,
    isHost,
    isSpectator,
    isAdmin,
    showJoinAuthModal,
    setShowJoinAuthModal,
    authUser,
  } = useDraftSession({
    roomCode,
    isHostParam,
    isSpectatorParam,
    participants: draftState?.participants,
  })

  // --- Draft chat: players + host only, read-only after the draft ends (054) ---
  const chatFeature = isFeatureEnabled('teamChat')
  const chatAccess = getChatAccess({
    signedInUserId: authUser?.id,
    hostId: draftState?.draft.host_id,
    participants: draftState?.participants,
  })
  const chatInline = draftState?.status === 'waiting' || draftState?.status === 'completed'
  const [isChatOpen, setIsChatOpen] = useState(() => searchParams.get('chat') === 'open')
  const toggleChat = useCallback(() => setIsChatOpen(open => !open), [])
  const closeChat = useCallback(() => setIsChatOpen(false), [])
  const chatSenderName = useMemo(
    () => draftState?.participants.find(p => p.userId === authUser?.id)?.display_name || deriveDisplayName(authUserNameSource(authUser)),
    [draftState?.participants, authUser]
  )
  const chatNameById = useMemo(() => Object.fromEntries(
    (draftState?.participants ?? []).filter(p => p.userId && p.display_name).map(p => [p.userId as string, p.display_name])
  ), [draftState?.participants])
  const chat = useDraftChat({
    draftId: draftState?.draft.id,
    userId: authUser?.id,
    senderName: chatSenderName,
    enabled: chatFeature && chatAccess === 'member',
    isOpen: chatInline || isChatOpen,
  })
  // Results page links back with ?chat=open; inline rooms scroll to the panel.
  useEffect(() => {
    if (chatInline && chatAccess === 'member' && searchParams.get('chat') === 'open') {
      document.getElementById('draft-chat')?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [chatInline, chatAccess, searchParams])
  // Spectators see no chat; guests get a sign-in prompt (not in ?spectator mode).
  const showChat = chatFeature && (chatAccess === 'member' || (chatAccess === 'guest' && !isSpectatorParam))
  const chatPanel = showChat ? (
    <DraftChatPanel
      chat={chat}
      access={chatAccess}
      userId={authUser?.id}
      isHost={!!authUser?.id && draftState?.draft.host_id === authUser.id}
      writable={isChatWritable(draftState?.status)}
      nameById={chatNameById}
      onSignIn={() => setShowJoinAuthModal(true)}
      className="flex-1"
    />
  ) : null
  const inlineChat = chatPanel && (chatAccess === 'member'
    ? <DraftChatSection>{chatPanel}</DraftChatSection>
    : <div className="mb-4">{chatPanel}</div>)

  // --- Derived state ---
  const userTeam = useMemo(() => {
    if (!draftState?.teams || !draftState.userTeamId) return null
    return draftState.teams.find(t => t.id === draftState.userTeamId) || null
  }, [draftState?.userTeamId, draftState?.teams])

  const currentTeam = useMemo(() => {
    if (!draftState?.teams || !draftState.currentTeam) return null
    return draftState.teams.find(t => t.id === draftState.currentTeam) || null
  }, [draftState?.currentTeam, draftState?.teams])

  const isUserTurn = useMemo(() =>
    draftState?.userTeamId === draftState?.currentTeam,
    [draftState?.userTeamId, draftState?.currentTeam]
  )

  const isAuctionDraft = useMemo(() =>
    draftState?.draftSettings?.draftType === 'auction',
    [draftState?.draftSettings?.draftType]
  )

  const allDraftedIds = useMemo(() => {
    if (!draftState?.teams) return EMPTY_ARRAY
    return draftState.teams.flatMap(team => team.picks)
  }, [draftState?.teams])

  const draftedByTeamMap = useMemo(() => {
    if (!draftState?.teams) return {}
    const map: Record<string, string> = {}
    draftState.teams.forEach(team => {
      team.picks.forEach(pokemonId => { map[pokemonId] = team.name })
    })
    return map
  }, [draftState?.teams])

  // --- Pokemon data ---
  const formatId = draftState?.draftSettings?.formatId
  const customFormatId = draftState?.draft?.custom_format_id
  const { data: basePokemon, isLoading: pokemonLoading } = usePokemonListByFormat(
    formatId === 'custom' ? undefined : formatId,
    customFormatId,
    true
  )
  // Separate Mega / forme pricing adds formes to the pool; exclusivity takes drafted species' siblings out.
  const formePricing = useFormePricing(draftState?.draftSettings?.formePricing)
  const { pokemon, formeLocks } = useFormePricedPool(basePokemon, formePricing, formatId, allDraftedIds)
  const takenIds = useMemo(
    () => (Object.keys(formeLocks).length ? [...allDraftedIds, ...Object.keys(formeLocks)] : allDraftedIds),
    [allDraftedIds, formeLocks]
  )

  const legalPokemon = useMemo(() => {
    if (!pokemon) return EMPTY_ARRAY
    return pokemon.filter(p => p.isLegal)
  }, [pokemon])

  const availablePokemon = useMemo(() => {
    const taken = new Set(takenIds)
    return pokemon?.filter(p => p.isLegal && !taken.has(p.id)) || []
  }, [pokemon, takenIds])

  // Budget feasibility
  const budgetFeasibility = useMemo(() => {
    if (!userTeam || !draftState?.draftSettings) return null
    const maxPokemon = draftState.draftSettings.pokemonPerTeam || 6
    const remainingSlots = maxPokemon - (userTeam.picks.length || 0)
    if (remainingSlots <= 0) return null

    const { exclusive, groups } = formePricing
    const species = exclusive ? groups : {}
    const availableCosts = openSlotCosts(availablePokemon, species)

    if (availableCosts.length < remainingSlots) return null
    if (availableCosts.length === 0) return null

    const maxAffordable = getMaxAffordableCost(
      userTeam.budgetRemaining,
      remainingSlots,
      availableCosts
    )

    return {
      maxAffordableCost: maxAffordable,
      remainingSlots,
      unsafeIds: unsafeFormes(availablePokemon, species, userTeam.budgetRemaining, remainingSlots),
      // The server passes over these in the queue (pick_strands_roster). Tiered drafts have no points.
      unsafeQueueIds: draftState.draftSettings.scoringSystem === 'tiered'
        ? undefined
        : unsafePicks(availablePokemon, species, userTeam.budgetRemaining, remainingSlots),
    }
  }, [userTeam, availablePokemon, draftState?.draftSettings, formePricing])

  const userTierUsage = useMemo(
    () => getTierUsage(userTeam?.pickTiers || []),
    [userTeam?.pickTiers],
  )

  // --- Transform DB state to UI state ---
  const prevTransformedStateRef = useRef<{ dbStateHash: string, uiState: DraftUIState } | null>(null)

  const transformDraftState = useCallback((dbState: DBDraftState, currentUserId: string): DraftUIState => {
    const pickIds = dbState.picks.map(p => p.id).sort().join(',')
    const teamBudgets = dbState.teams.map(t => `${t.id}:${t.budget_remaining}:${t.draft_order}`).sort().join(',')
    const participantList = dbState.participants.map(p => `${p.user_id}:${p.team_id}:${p.display_name}`).sort().join(',')
    const s = (dbState.draft.settings ?? {}) as Record<string, unknown>
    const clockHash = JSON.stringify([s.turnClockSegments, s.turnResumedAt, s.turnPausedAt, s.pausedRemainingSeconds, s.quietHours, s.skipPenaltySeconds, s.timeLimit])
    const penalties = dbState.teams.map(t => `${t.id}:${(t as { timeout_penalty_pending?: boolean }).timeout_penalty_pending ? 1 : 0}`).join(',')
    const dbStateHash = `${currentUserId}|${dbState.draft.current_turn}|${dbState.draft.status}|${pickIds}|${teamBudgets}|${participantList}|${dbState.draft.turn_started_at || ''}|${clockHash}|${penalties}|${makeupQueueRef.current?.join(',') ?? ''}`

    if (prevTransformedStateRef.current?.dbStateHash === dbStateHash) {
      return prevTransformedStateRef.current.uiState
    }

    const picks = uniquePicks(dbState.picks)
    const teams = dbState.teams.map(team => {
      const participant = dbState.participants.find(p => p.team_id === team.id)
      const ownPicks = picks.filter(pick => pick.team_id === team.id)
      const teamPicks = ownPicks.map(pick => pick.pokemon_id)
      const extra = team as { logo_url?: string | null; timeout_penalty_pending?: boolean }

      return {
        id: team.id,
        name: team.name,
        userName: (team as typeof team & { coach_display_name?: string | null }).coach_display_name?.trim() || participant?.display_name || 'Unknown',
        draftOrder: team.draft_order,
        picks: teamPicks,
        budgetRemaining: team.budget_remaining,
        pickCosts: ownPicks.map(pick => pick.cost),
        pickTiers: ownPicks.map(pick => pick.tier_name),
        pickTurns: ownPicks.map(pick => pick.pick_order),
        pickTimes: ownPicks.map(pick => pick.created_at),
        logoUrl: extra.logo_url ?? null,
        penaltyPending: extra.timeout_penalty_pending === true,
      }
    }).sort((a, b) => a.draftOrder - b.draftOrder)

    const userParticipant = dbState.participants.find(p => p.user_id === currentUserId)
    const userTeamId = userParticipant?.team_id || null

    const currentTurn = dbState.draft.current_turn || 1
    const totalTeams = teams.length

    let currentTeamId = ''
    if (totalTeams > 0 && currentTurn && dbState.draft.status !== 'completed') {
      // Same rule as get_current_team_id: snake (modulo), then the make-up queue
      // after teams x picks in wishlist_then_skip drafts.
      const skipDraft = s.timeoutAction === 'wishlist_then_skip'
      // Auctions rotate nominators in draft order; the snake rule named the wrong team from round 2.
      currentTeamId = (dbState.draft.format === 'auction' ? auctionNominatorTeamId(currentTurn, teams) : teamIdForTurn({
        turn: currentTurn,
        teams,
        maxPicks: Number(s.pokemonPerTeam ?? s.maxPokemonPerTeam ?? 6),
        makeupQueue: skipDraft ? (makeupQueueRef.current ?? []) : null,
      })) || ''
    }

    const status: 'waiting' | 'drafting' | 'completed' | 'paused' =
      dbState.draft.status === 'setup' ? 'waiting' :
      dbState.draft.status === 'active' ? 'drafting' :
      dbState.draft.status === 'paused' ? 'paused' : 'completed'

    const uiState: DraftUIState = {
      recordedPicks: picks,
      roomCode,
      status,
      currentTurn,
      currentTeam: currentTeamId,
      userTeamId,
      teams,
      participants: dbState.participants.map(p => ({
        id: p.id,
        userId: p.user_id,
        team_id: p.team_id,
        display_name: p.display_name,
        last_seen: p.last_seen,
        is_admin: p.is_admin,
        is_host: p.is_host,
      })),
      draftSettings: (() => {
        const scoringSystem = dbState.draft.settings?.scoringSystem as 'budget' | 'tiered' | undefined
        const storedDraftType = dbState.draft.settings?.draftType as string | undefined
        let draftType: 'tiered' | 'points' | 'auction'
        if (storedDraftType === 'tiered' || storedDraftType === 'points' || storedDraftType === 'auction') {
          draftType = storedDraftType
        } else if (dbState.draft.format === 'auction') {
          draftType = 'auction'
        } else if (scoringSystem === 'tiered') {
          draftType = 'tiered'
        } else {
          draftType = 'points'
        }
        return {
          maxTeams: dbState.draft.max_teams,
          timeLimit: dbState.draft.settings?.timeLimit ?? 0,
          pokemonPerTeam: dbState.draft.settings?.pokemonPerTeam ?? dbState.draft.settings?.maxPokemonPerTeam ?? 6,
          draftType,
          formatId: dbState.draft.settings?.formatId,
          customFormatId: dbState.draft.custom_format_id ?? undefined,
          scoringSystem,
          tierConfig: dbState.draft.settings?.tierConfig as { tiers: import('@/types').TierDefinition[] } | undefined,
          // Server gate is the drafts.allow_undos column (default true), not a settings key.
          allowUndos: (dbState.draft as { allow_undos?: boolean | null }).allow_undos !== false,
          pausedRemainingSeconds: typeof dbState.draft.settings?.pausedRemainingSeconds === 'number'
            ? dbState.draft.settings.pausedRemainingSeconds
            : undefined,
          quietHours: (s.quietHours as QuietHours | undefined) ?? null,
          skipPenaltySeconds: typeof s.skipPenaltySeconds === 'number' ? s.skipPenaltySeconds : undefined,
          timeoutAction: s.timeoutAction === 'wishlist_then_skip' ? 'wishlist_then_skip' : 'autopick',
          priceCaps: Array.isArray(s.priceCaps) ? (s.priceCaps as PriceCap[]) : undefined,
          turnClock: { turnClockSegments: s.turnClockSegments, turnResumedAt: s.turnResumedAt, turnPausedAt: s.turnPausedAt },
          formePricing: s.formePricing,
        }
      })(),
      timeRemaining: dbState.draft.settings?.timeLimit ?? 0,
      draft: {
        id: dbState.draft.id,
        name: dbState.draft.name ?? undefined,
        custom_format_id: dbState.draft.custom_format_id ?? undefined,
        turn_started_at: dbState.draft.turn_started_at ?? undefined,
        status: dbState.draft.status,
        host_id: dbState.draft.host_id ?? null,
      }
    }

    prevTransformedStateRef.current = { dbStateHash, uiState }
    return uiState
  }, [roomCode])

  /** Reads draft_owed_picks (skip drafts only). Changes nothing: the caller may still drop this answer as stale. */
  const readMakeupQueue = useCallback(async (dbState: DBDraftState): Promise<string[] | null> =>
    (dbState.draft.settings as Record<string, unknown> | null)?.timeoutAction === 'wishlist_then_skip'
      ? fetchMakeupQueue(dbState.draft.id)
      : null, [])

  /** Call right before transformDraftState, which resolves make-up turns from it. */
  const applyMakeupQueue = useCallback((queue: string[] | null) => {
    if (queue === null) {
      makeupQueueRef.current = null
      setMakeupQueue(null)
      return
    }
    if (queue.join(',') !== (makeupQueueRef.current ?? []).join(',') || makeupQueueRef.current === null) {
      makeupQueueRef.current = queue
      setMakeupQueue(queue)
    }
  }, [])

  // --- Activity hook ---
  const {
    recentActivity,
    sidebarActivities,
    isActivitySidebarOpen,
    setIsActivitySidebarOpen,
    showNotifications,
    setShowNotifications,
    shouldShowNotification,
  } = useDraftActivity({
    teams: draftState?.teams,
    pokemon,
  })

  // --- Actions hook ---
  const actions = useDraftActions({
    draftState,
    setDraftState,
    userId,
    roomCode,
    isHost,
    isSpectator,
    isUserTurn: isUserTurn || false,
    isAuctionDraft: isAuctionDraft || false,
    userTeam: userTeam || null,
    currentTeam: currentTeam || null,
    budgetFeasibility,
    shouldShowNotification,
    transformDraftState,
    refreshRoom: () => refreshRoom(),
    requestBrowserNotificationPermission: requestNotificationPermission,
    authUser: authUser ?? null,
  })

  // --- Auction hook ---
  const auction = useDraftAuction({
    isAuctionDraft: isAuctionDraft || false,
    roomCode,
    userId,
    draftStatus: draftState?.status,
    turnPausedAt: draftState?.draftSettings?.turnClock?.turnPausedAt,
    currentTurn: draftState?.currentTurn,
    teams: draftState?.teams || [],
    userTeam: userTeam || null,
    selectedPokemon: actions.selectedPokemon,
    setSelectedPokemon: actions.setSelectedPokemon,
  })

  const [needsSnapshot, setNeedsSnapshot] = useState(false)
  // --- Card click / details-modal action (L1: auction nominators select) ---
  const pickAction = resolvePokemonPickAction({
    status: draftState?.status,
    isAuctionDraft: !!isAuctionDraft,
    isSpectator,
    hasTeam: !!draftState?.userTeamId,
    isUserTurn: !!isUserTurn,
    canNominate: auction.canNominate,
  })
  const { setSelectedPokemon, setIsDetailsOpen } = actions
  const handleSelectForNomination = useCallback((p: Pokemon) => {
    setSelectedPokemon(p)
    setIsDetailsOpen(false)
  }, [setSelectedPokemon, setIsDetailsOpen])

  // One function for the life of the room, so a pick or a new turn does not render every card again.
  // It reads the state at the time of the click.
  const openCardRef = useLatest((p: Pokemon) => {
    if (!needsSnapshot && pickAction === 'draft') actions.handleInitiateDraft(p)
    else if (!needsSnapshot && pickAction === 'nominate') handleSelectForNomination(p)
    else actions.handleViewDetails(p)
  })
  const openCard = useCallback((p: Pokemon) => openCardRef.current(p), [openCardRef])
  const preDraftIdRef = useLatest(actions.preDraftPokemonId)
  const { handleClearPreDraft } = actions
  const clearPreDraftCard = useCallback((p: Pokemon) => { if (p.id === preDraftIdRef.current) handleClearPreDraft() }, [preDraftIdRef, handleClearPreDraft])

  // --- Realtime (stays in page.tsx due to tight coupling with pickInFlightRef) ---
  // Every refetch of the room goes through here (realtime, polling, host actions).
  const refreshRoom = async () => {
    if (!roomCode) return
    if (actions.pickInFlightRef.current) {
      // Replayed by useDraftActions once the pick settles.
      actions.pendingRefreshRef.current = true
      log.info('Skipping realtime refresh — pick in flight')
      return
    }
    const seq = ++refreshSeqRef.current
    const pickSeq = actions.pickSeqRef.current
    try {
      const read = () => {
        DraftService.invalidateDraftStateCache(roomCode.toLowerCase())
        return DraftService.getDraftState(roomCode.toLowerCase())
      }
      // One more try: the event that asked for this refresh is not sent again.
      const dbState = await read().catch(async () => {
        await new Promise(resolve => setTimeout(resolve, 1500))
        return seq === refreshSeqRef.current ? read() : null
      })
      if (dbState) {
        const queue = await readMakeupQueue(dbState)
        // A newer refresh already started: its answer wins, drop this one.
        if (seq !== refreshSeqRef.current) return
        // A pick started and finished while this fetch was out: this answer is
        // pre-pick, and the pick's own refetch already applied newer state.
        if (pickSeq !== actions.pickSeqRef.current && !actions.pickInFlightRef.current) return
        // A pick began while this fetch was out: it would wipe the optimistic pick.
        if (actions.pickInFlightRef.current) {
          actions.pendingRefreshRef.current = true
          return
        }
        appliedSeqRef.current = seq
        startTransition(() => {
          applyMakeupQueue(queue)
          setDraftState(transformDraftState(dbState, userId))
          setLoadError(null)
          if (navigator.onLine) setNeedsSnapshot(false)
        })
      }
    } catch (error) {
      log.error('Error refreshing state:', error)
    }
  }
  const realtimeResult = useDraftRealtime(draftState?.draft?.id || null, userId, {
    enabled: !!draftState?.draft?.id,
    refreshDebounce: 300,
    onRefreshNeeded: refreshRoom,
    onStatusChange: (newStatus) => {
      if (newStatus === 'completed') {
        draftSounds.play('celebration')
        setShowCelebration(true)
        notify.success('Draft Complete!', 'Opening the draft recap...', { duration: 3000 })
        setTimeout(() => { router.push(`/draft/${roomCode}/results`) }, 3000)
      }
    },
    onDraftDeleted: () => {
      notify.error('Draft Deleted', 'This draft has been deleted. Redirecting...', { duration: 6000 })
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('Draft Deleted', {
            body: `Draft room ${roomCode} has been deleted.`,
            icon: '/icons/icon-192x192.png',
            tag: 'draft-deleted',
            requireInteraction: true
          })
        } catch { /* native notification not supported */ }
      }
      if (userId) {
        UserSessionService.removeDraftParticipation(roomCode.toLowerCase())
      }
      setTimeout(() => router.push('/my-drafts?deleted=true'), 1000)
    }
  })
  const { connectionStatus: realtimeConnectionStatus, reconnect: realtimeReconnect, refresh: realtimeRefresh } = realtimeResult

  useEffect(() => {
    const offline = () => {
      refreshSeqRef.current++
      setNeedsSnapshot(true)
    }
    const online = () => { void realtimeRefresh() }
    if (!navigator.onLine) offline()
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    // Back from another app or a locked phone: turns may have passed without this page hearing of them.
    const wake = () => { if (document.visibilityState === 'visible') void realtimeRefresh() }
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [realtimeRefresh])

  // Polling fallback: while realtime is not connected, a live room refetches
  // every 5 s (30 s while connected) so picks and turns still show up without a reload.
  const realtimeDown = realtimeConnectionStatus.status !== 'connected'
  const roomStatus = draftState?.status
  const closePick = actions.setIsConfirmationOpen
  useEffect(() => {
    if (needsSnapshot || pickAction !== 'draft') closePick(false)
  }, [needsSnapshot, pickAction, closePick])
  useEffect(() => {
    if (!roomStatus || roomStatus === 'completed') return
    // Connected: a slow check, because Realtime drops events over the project's rate limit.
    const id = realtimeDown || needsSnapshot
      ? setInterval(() => { void realtimeRefresh() }, 5000)
      : setInterval(() => { if (document.visibilityState === 'visible') void realtimeRefresh() }, 30000)
    return () => clearInterval(id)
  }, [needsSnapshot, realtimeDown, roomStatus, realtimeRefresh])

  const connection = useRoomConnection(realtimeConnectionStatus.status, needsSnapshot)
  const measureClock = useMeasuredHeight('--draft-clock-height')
  useVisualViewportTop()

  // --- Turn notifications (time warnings: RoomClock) ---
  const [alertsOn, setAlertsOn] = usePickAlertSetting(userId)

  // --- Draft completion celebration ---
  const [showCelebration, setShowCelebration] = useState(false)

  // --- Load initial draft state ---
  useEffect(() => {
    let mounted = true
    const abortController = new AbortController()

    const loadDraftState = async () => {
      if (!roomCode) return
      const seq = ++refreshSeqRef.current

      try {
        const dbState = await DraftService.getDraftState(roomCode.toLowerCase())

        if (!mounted || abortController.signal.aborted) return

        // This runs again when sign-in resolves, with the room already live: a newer answer wins.
        if (seq < appliedSeqRef.current) return

        if (!dbState) {
          setLoadError('missing')
          return
        }

        const queue = await readMakeupQueue(dbState)
        if (!mounted || abortController.signal.aborted || seq < appliedSeqRef.current) return
        appliedSeqRef.current = seq
        applyMakeupQueue(queue)
        const newState = transformDraftState(dbState, userId)
        setDraftState(prev => prev === newState ? prev : newState)
        setLoadError(null)
      } catch (err) {
        if (!mounted || abortController.signal.aborted) return
        log.error('Error loading draft state:', err)
        if (seq >= appliedSeqRef.current) setLoadError('failed')
      }
    }

    loadDraftState()

    return () => {
      mounted = false
      abortController.abort()
    }
  }, [roomCode, userId, transformDraftState, router, readMakeupQueue, applyMakeupQueue, loadAttempt])

  // --- Session activity heartbeat ---
  useEffect(() => {
    if (!roomCode) return
    UserSessionService.updateActivity()
    const interval = setInterval(() => { UserSessionService.updateActivity() }, 30000)
    return () => clearInterval(interval)
  }, [roomCode])

  // Update draft participation status when draft completes
  useEffect(() => {
    if (draftState?.status === 'completed' && roomCode) {
      UserSessionService.updateDraftParticipation(roomCode, { status: 'completed' })
    }
  }, [draftState?.status, roomCode])

  // --- Draft start transition detection ---
  const lastStatusRef = useRef<'waiting' | 'drafting' | 'completed' | 'paused' | null>(null)
  const hasNotifiedDraftStart = useRef(false)
  useEffect(() => {
    if (lastStatusRef.current === 'waiting' && draftState?.status === 'drafting') {
      log.info('Transition detected: waiting → drafting')

      if (!hasNotifiedDraftStart.current) {
        hasNotifiedDraftStart.current = true
        notify.success('Draft Started!', 'The draft is now active. Good luck with your picks!')
      }

      const timeoutId = setTimeout(() => {
        hasNotifiedDraftStart.current = false
      }, 3000)
      return () => clearTimeout(timeoutId)
    }
    lastStatusRef.current = draftState?.status || null
  }, [draftState?.status])

  // --- Notification logic for pick/turn changes ---
  const prevDraftStateRef = useRef<DraftUIState | null>(null)
  const lastNotifiedTurnRef = useRef<number | null>(null)
  const lastNotifiedPickCountRef = useRef<number>(0)
  const lastTurnNotificationTime = useRef<number>(0)

  useEffect(() => {
    const prevState = prevDraftStateRef.current
    if (!draftState || !prevState || !pokemon) {
      prevDraftStateRef.current = draftState
      return
    }

    const newTotalPicks = draftState.teams.reduce((sum, team) => sum + team.picks.length, 0)
    const oldTotalPicks = prevState.teams.reduce((sum, team) => sum + team.picks.length, 0)

    if (newTotalPicks > oldTotalPicks && newTotalPicks !== lastNotifiedPickCountRef.current) {
      lastNotifiedPickCountRef.current = newTotalPicks

      const pickingTeam = draftState.teams.find(team => {
        const oldTeam = prevState.teams.find(t => t.id === team.id)
        return oldTeam && team.picks.length > oldTeam.picks.length
      })

      if (pickingTeam && pickingTeam.id !== draftState.userTeamId) {
        const latestPickId = pickingTeam.picks[pickingTeam.picks.length - 1]
        const pickedPokemon = pokemon.find(p => p.id === latestPickId)
        if (pickedPokemon) {
          // Play pick sound at reduced volume for opponent picks
          draftSounds.play('pick-confirm')
          // The tick reply may have announced this pick already.
          const row = draftState.recordedPicks.find(p => p.team_id === pickingTeam.id && p.pokemon_id === latestPickId)
          if (!row || claimAutoPickNotice(row.id)) notify.pickMade(formatPokemonName(pickedPokemon.name), pickingTeam.name, false)

          if (actions.preDraftPokemonId && latestPickId === actions.preDraftPokemonId) {
            actions.handleClearPreDraft()
            notify.warning(
              'Pre-draft Pick Taken!',
              `${pickedPokemon.name} was taken by ${pickingTeam.name}. Please select a new Pokémon.`,
              { duration: 6000 }
            )
          }
        }
      }
    }

    if (!isAuctionDraft && draftState.currentTurn !== prevState.currentTurn) {
      // Dedup by turn number only — every distinct turn deserves a notification.
      // Previous 1500ms gate was suppressing legitimate back-to-back "your turn"
      // alerts when picks happened in fast succession.
      if (draftState.currentTurn !== lastNotifiedTurnRef.current) {
        lastNotifiedTurnRef.current = draftState.currentTurn
        lastTurnNotificationTime.current = Date.now()

        // The alert itself comes from usePickAlerts.
        if (draftState.userTeamId === draftState.currentTeam && actions.preDraftPokemonId) {
          const preDraftedPokemon = pokemon.find(p => p.id === actions.preDraftPokemonId)
          if (preDraftedPokemon && !allDraftedIds.includes(actions.preDraftPokemonId)) {
            actions.handleInitiateDraft(preDraftedPokemon)
          }
        }
      }
    }

    prevDraftStateRef.current = draftState
  // eslint-disable-next-line react-hooks/exhaustive-deps -- pre-draft actions are read from the closure on purpose
  }, [draftState, pokemon, isAuctionDraft])

  // --- Lobby: tell people already here when a team joins ---
  // Hosts share the link and switch tabs; without this nothing told them a player had arrived.
  const lobbyTeamIdsRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (draftState?.status !== 'waiting') {
      if (lobbyTeamIdsRef.current) document.title = `Draft ${roomCode}`
      lobbyTeamIdsRef.current = null
      return
    }
    const teams = draftState.teams
    const maxTeams = draftState.draftSettings.maxTeams
    const known = lobbyTeamIdsRef.current
    lobbyTeamIdsRef.current = new Set(teams.map(t => t.id))
    document.title = `(${teams.length}/${maxTeams}) Draft ${roomCode}`
    if (!known) return
    const joined = teams.filter(t => !known.has(t.id) && t.id !== draftState.userTeamId)
    if (joined.length === 0) return
    const title = `${joined.map(t => t.name).join(', ')} joined`
    const body = `${teams.length}/${maxTeams} teams are in the lobby.`
    notify.success(title, body)
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && !document.hasFocus()) {
      try {
        new Notification(title, { body, icon: '/icons/icon-192x192.png', tag: `draft-lobby-${roomCode}` })
      } catch { /* native notification not supported */ }
    }
  }, [draftState?.status, draftState?.teams, draftState?.draftSettings.maxTeams, draftState?.userTeamId, roomCode])

  // Declared after the lobby title above, so it captures and restores that title.
  useTurnTitleFlash(
    alertsOn && !!isUserTurn && draftState?.status === 'drafting' && !isSpectator,
    isAuctionDraft ? 'Your nomination' : 'Your pick',
  )

  // --- Listen for incoming pings ---
  const draftStateRef = useRef(draftState)
  useEffect(() => { draftStateRef.current = draftState }, [draftState])

  useEffect(() => {
    if (!roomCode || isHost) return

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let channel: any = null

    const setup = async () => {
      const { supabase } = await import('@/lib/supabase')
      if (!supabase) return

      // private: true — gated by realtime.messages RLS (migration 029):
      // only participants of the draft owning this room code may subscribe.
      channel = supabase.channel(`ping:${roomCode.toLowerCase()}`, { config: { private: true } })
      channel.on('broadcast', { event: 'ping_player' }, () => {
        if (draftStateRef.current?.userTeamId === draftStateRef.current?.currentTeam) {
          notify.yourTurn()
        }
      }).subscribe()
    }

    setup()
    return () => { if (channel) channel.unsubscribe() }
  }, [roomCode, isHost])

  // --- Wishlist Pokemon IDs from Zustand ---
  const storeWishlistItemsById = useDraftStore(state => state.wishlistItemsById)
  const storeWishlistByParticipant = useDraftStore(state => state.wishlistItemsByParticipantId)
  // wishlist_items.participant_id is participants.id (uuid), not the Clerk id.
  const userParticipantId = draftState?.participants.find(p => p.userId === userId)?.id
  const wishlistPokemonIds = useMemo(() => {
    if (!userParticipantId) return EMPTY_ARRAY
    const itemIds = storeWishlistByParticipant[userParticipantId]
    if (!itemIds || itemIds.length === 0) return EMPTY_ARRAY
    const ids = itemIds
      .map(id => storeWishlistItemsById[id])
      .filter(item => item && item.isAvailable)
      .map(item => item.pokemonId)
    return ids.length > 0 ? ids : EMPTY_ARRAY
  }, [userParticipantId, storeWishlistByParticipant, storeWishlistItemsById])

  // --- Room panels: teams strip, next up, pick feed, board highlights, pool filters ---
  const maxPicks = draftState?.draftSettings?.pokemonPerTeam || 6
  const isLive = draftState?.status === 'drafting' || draftState?.status === 'paused'
  const roomTeams = draftState?.teams ?? EMPTY_TEAMS
  const roomCurrentTurn = draftState?.currentTurn || 1
  const roomCurrentTeamId = draftState?.currentTeam || ''
  const pokemonById = useMemo(() => new Map((pokemon ?? []).map(p => [p.id, p])), [pokemon])
  const turnCtx = useMemo(
    () => ({ teams: roomTeams, currentTurn: roomCurrentTurn, currentTeamId: roomCurrentTeamId, maxPicks, makeupQueue }),
    [roomTeams, roomCurrentTurn, roomCurrentTeamId, maxPicks, makeupQueue]
  )
  const nextUpIds = useMemo(
    () => (isLive && !isAuctionDraft ? nextUpTeams(turnCtx, 2).map(t => t.team.id) : []),
    [turnCtx, isLive, isAuctionDraft]
  )
  const picksUntilViewer = useMemo(
    () => (isLive && !isAuctionDraft ? picksUntilTeam(turnCtx, draftState?.userTeamId) : null),
    [turnCtx, isLive, isAuctionDraft, draftState?.userTeamId]
  )
  usePickAlerts({
    on: alertsOn && !isSpectator,
    live: draftState ? draftState.status === 'drafting' : undefined,
    turn: roomCurrentTurn,
    picksUntilViewer,
    confirming: actions.isConfirmationOpen,
  })
  const feedEntries = useMemo(
    () => buildFeed({
      teams: roomTeams,
      maxPicks,
      currentTurn: roomCurrentTurn,
      makeupQueue,
      timeoutAction: draftState?.draftSettings?.timeoutAction,
      live: isLive && !isAuctionDraft,
    }),
    [roomTeams, maxPicks, roomCurrentTurn, makeupQueue, draftState?.draftSettings?.timeoutAction, isLive, isAuctionDraft]
  )
  const allPickTurns = useMemo(() => roomTeams.flatMap(t => t.pickTurns), [roomTeams])
  // null until the first snapshot loads, so existing picks become the baseline (not "fresh").
  const justPicked = useJustPicked(draftState ? allPickTurns : null)
  // Screen readers: announce a pick only while it is fresh, not the backlog on load.
  const pickAnnouncement = useMemo(() => {
    const latest = feedEntries.find(e => e.kind === 'pick')
    if (!latest || !justPicked.has(latest.turn)) return ''
    const picked = pokemonById.get(latest.pokemonId ?? '')
    return `${latest.teamName} picked ${picked ? formatPokemonName(picked.name) : 'a Pokémon'}`
  }, [feedEntries, justPicked, pokemonById])

  const takenByMap = useMemo(() => {
    const ids = Object.keys(formeLocks)
    if (!ids.length) return draftedByTeamMap
    const map = { ...draftedByTeamMap }
    for (const id of ids) {
      const taken = pokemonById.get(formeLocks[id])
      map[id] = taken ? `${formatPokemonName(taken.name)} taken` : 'Forme taken'
    }
    return map
  }, [draftedByTeamMap, formeLocks, pokemonById])
  // Movepools (about 410 KB) for team needs, once the viewer has a pick. The pool's "Learns move" box asks for its own.
  const { data: prepData } = usePrepData(!!userTeam?.picks.length, getPrepRules(formatId).dataSource)
  const minPokemonCost = useMemo(
    () => (availablePokemon.length ? Math.min(...availablePokemon.map(p => p.cost)) : undefined),
    [availablePokemon]
  )
  const showBudget = draftState?.draftSettings?.scoringSystem !== 'tiered'
  const maxAffordable = budgetFeasibility?.maxAffordableCost
  const poolSummary = useMemo(() => isLive && userTeam && !isSpectator && (
    <>
      {showBudget && <>{userTeam.budgetRemaining} pts · </>}
      {showBudget && maxAffordable !== undefined && maxAffordable < userTeam.budgetRemaining && maxAffordable > 0 &&
        <span className="md:hidden">max {maxAffordable} · </span>}
      {Math.max(0, maxPicks - userTeam.picks.length)} slots left
    </>
  ), [isLive, userTeam, isSpectator, showBudget, maxAffordable, maxPicks])
  const poolReady = !!pokemon && !!draftState
  useEffect(() => {
    if (!isLive || !poolReady) return
    const id = setTimeout(loadBoardViews, 2000)
    return () => clearTimeout(id)
  }, [isLive, poolReady])

  // --- Team HQ: any team's roster (price paid as cost), the viewer's team by default ---
  const [hqTeamId, setHqTeamId] = useState<string | null>(null)
  const hqTeam = roomTeams.find(t => t.id === (hqTeamId ?? draftState?.userTeamId)) ?? roomTeams[0]
  const rosterOf = useCallback(
    (team: (typeof roomTeams)[number] | null | undefined): Pokemon[] => (team?.picks ?? []).flatMap((id, i) => {
      const p = pokemonById.get(id)
      return p ? [{ ...p, cost: team?.pickCosts?.[i] ?? p.cost }] : []
    }),
    [pokemonById]
  )
  const hqRoster = useMemo(() => rosterOf(hqTeam), [rosterOf, hqTeam])
  const viewerRoster = useMemo(() => rosterOf(userTeam), [rosterOf, userTeam])
  const needsRoster = useMemo(
    () => viewerRoster.map(p => ({ name: p.name, types: p.types.map(t => t.name), abilities: p.abilities, speed: p.stats.speed })),
    [viewerRoster]
  )
  const [hotkeyHelpOpen, setHotkeyHelpOpen] = useState(false)
  const showHotkeyHelp = useCallback(() => setHotkeyHelpOpen(true), [])
  const hqTeamOptions = useMemo(() => roomTeams.map(t => ({ id: t.id, name: t.name })), [roomTeams])

  // --- Auto-draft from queue (participants.auto_draft via set_auto_draft) ---
  const draftUuid = draftState?.draft.id
  // null = not read yet: the switch stays hidden, because "off" would be a guess.
  const [autoDraftEnabled, setAutoDraftEnabled] = useState<boolean | null>(null)
  useEffect(() => {
    setAutoDraftEnabled(null)
    if (!draftUuid || !draftState?.userTeamId) return
    if (!authUser?.id) { setAutoDraftEnabled(false); return }
    const userId = authUser.id
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      getAutoDraft(draftUuid, userId).then(
        v => { if (!cancelled) setAutoDraftEnabled(v) },
        err => {
          log.error('Auto-draft setting could not be read:', err)
          if (!cancelled) timer = setTimeout(read, 15_000)
        },
      )
    }
    read()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [draftUuid, authUser?.id, draftState?.userTeamId])
  const autoDraftControl = useMemo<AutoDraftControl | undefined>(() => {
    if (!draftUuid || !draftState?.userTeamId || isSpectator || isAuctionDraft || autoDraftEnabled === null) return undefined
    return {
      enabled: autoDraftEnabled,
      disabled: !authUser?.id,
      onChange: async (enabled: boolean) => {
        try {
          const saved = await setAutoDraft(draftUuid, enabled)
          if (saved) setAutoDraftEnabled(enabled)
          else notify.error('Instant queue picks', 'Sign in as a player in this draft to use them.')
          return saved
        } catch (err) {
          log.error('Auto-draft toggle failed:', err)
          notify.error('Instant queue picks', 'Could not change the setting. Try again.')
          return false
        }
      },
    }
  }, [draftUuid, draftState?.userTeamId, isSpectator, isAuctionDraft, autoDraftEnabled, authUser?.id])

  // Auto-draft on and our turn just started: ask the server to tick now (it
  // picks the first valid queued Pokemon) instead of waiting up to 5 min for
  // the cron. Once per turn, only from the auto-draft user's own client.
  const autoTickKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!autoDraftEnabled || !isUserTurn || isAuctionDraft || draftState?.status !== 'drafting' || !draftUuid) return
    const key = `${draftUuid}:${roomCurrentTurn}`
    if (autoTickKeyRef.current === key) return
    autoTickKeyRef.current = key
    const send = (attempt: number): Promise<void> => fetch(`/api/draft/${draftUuid}/tick`, { method: 'POST' })
      .then(async res => {
        if (!res.ok) throw new Error(`tick answered ${res.status}`)
        const pick = pickFromTick(await res.json())
        const room = draftStateRef.current
        if (pick) announceAutoPick(pick, { viewerTeamId: room?.userTeamId, teamName: room?.teams.find(t => t.id === pick.teamId)?.name })
      })
      .catch(() => {
        // A tick is safe to repeat; after the last attempt the cron takes over.
        if (attempt < 4) setTimeout(() => { if (autoTickKeyRef.current === key) void send(attempt + 1) }, 5000)
      })
    void send(1)
  }, [autoDraftEnabled, isUserTurn, isAuctionDraft, draftState?.status, draftUuid, roomCurrentTurn])

  useOwnAutoPicks({
    picks: isAuctionDraft ? undefined : draftState?.recordedPicks,
    teamId: draftState?.userTeamId,
    draftId: authUser?.id ? draftUuid : undefined,
    connected: !needsSnapshot && !realtimeDown,
  })

  const presence = useMemo(() => presenceRows({
    teams: roomTeams,
    participants: draftState?.participants ?? [],
    onlineUsers: realtimeResult.onlineUsers,
    connected: !realtimeDown,
    browserOnline: !needsSnapshot,
    viewerTeamId: draftState?.userTeamId,
    currentTeamId: roomCurrentTeamId,
  }), [roomTeams, draftState?.participants, draftState?.userTeamId, realtimeResult.onlineUsers, realtimeDown, needsSnapshot, roomCurrentTeamId])

  // --- Mobile queue sheet: store-backed list + mutations (WishlistManager owns the realtime channel) ---
  const queueSync = useWishlistSync({ draftId: draftUuid ?? '', participantId: userParticipantId, enabled: false })
  const { removeFromWishlist: queueRemove, removeManyFromWishlist: queueRemoveMany, reorderWishlist: queueReorder } = queueSync
  const handleQueueRemove = useCallback(async (pokemonId: string) => {
    if (!(await queueRemove(pokemonId))) notify.error('Queue', 'Could not remove from queue')
  }, [queueRemove])
  const handleQueueRemoveMany = useCallback(async (ids: string[]) => {
    if (!(await queueRemoveMany(ids))) notify.error('Queue', 'Could not update queue')
  }, [queueRemoveMany])
  const handleQueueReorder = useCallback(async (items: import('@/types').WishlistItem[]) => {
    if (!(await queueReorder(items))) notify.error('Queue', 'Could not save queue order')
  }, [queueReorder])

  // Memoize DraftResults teams
  const completedDraftTeams = useMemo(() => {
    if (!draftState?.teams) return EMPTY_ARRAY
    return draftState.teams
  }, [draftState?.teams])

  // Real draft span: first pick to last pick.
  const completedDraftSpan = useMemo(() => {
    const times = (draftState?.teams ?? []).flatMap(t => t.pickTimes).filter(Boolean).sort()
    const now = new Date().toISOString()
    return { start: times[0] ?? now, end: times[times.length - 1] ?? now }
  }, [draftState?.teams])

  // ============================================================
  // RENDER
  // ============================================================

  if (loadError) {
    const canTryCode = loadError === 'missing' && /^[A-Z0-9]{6}$/.test(roomCode)
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>{loadError === 'missing' ? 'Draft room not found' : 'Could not load the draft room'}</CardTitle>
            <CardDescription>
              {loadError === 'failed'
                ? 'Check your connection and try again.'
                : `This room is private or doesn't exist.${canTryCode ? ' If you were invited, join with the room code.' : ''}`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {loadError === 'failed' && (
              <Button onClick={() => { setLoadError(null); setLoadAttempt(n => n + 1) }} className="w-full">
                Try again
              </Button>
            )}
            {canTryCode && (
              <Button onClick={() => router.push(`/join-draft?code=${roomCode}`)} className="w-full">
                Join with this code
              </Button>
            )}
            <Button variant={loadError === 'failed' || canTryCode ? 'outline' : 'default'} onClick={() => router.push('/')} className="w-full">
              Go Home
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!roomCode || !draftState) {
    return <RoomSkeleton roomCode={roomCode} connection={connection} />
  }

  // Handle draft completion - show results page
  if (draftState?.status === 'completed') {
    return (
      <div className="min-h-screen bg-background transition-colors duration-500">
        <div className="page-wide">
          <div className="text-center mb-6">
            <h1 className="page-title brand-gradient-text mb-2">
              Draft Room: {roomCode}
            </h1>
          </div>

          <SeasonActions draftId={draftState.draft.id} teamId={draftState.userTeamId} room={roomCode} />
          <DraftResults
            draftName={draftState.draft?.name || `Draft ${roomCode.toUpperCase()}`}
            teams={completedDraftTeams}
            picks={draftState.recordedPicks}
            draftSettings={draftState?.draftSettings}
            startTime={completedDraftSpan.start}
            endTime={completedDraftSpan.end}
            onShare={async () => {
              const shareUrl = `${window.location.origin}/draft/${roomCode}`
              if (await copyText(shareUrl, 'the link')) notify.success('Share Link Copied!', 'Draft results link copied to clipboard')
            }}
            onExport={() => {
              if (!draftState) return

              const exportData = {
                draftName: draftState.draft?.name || `Draft ${roomCode.toUpperCase()}`,
                roomCode,
                format: draftState.draftSettings.draftType,
                completedAt: completedDraftSpan.end,
                teams: draftState.teams.map(team => ({
                  name: team.name,
                  trainer: team.userName,
                  pokemon: team.picks.map((pokemonId, index) => {
                    const p = pokemon?.find(poke => poke.id === pokemonId)
                    return {
                      name: draftState.recordedPicks.find(pick => pick.team_id === team.id && pick.pokemon_id === pokemonId)?.pokemon_name || p?.name || 'Unknown',
                      id: pokemonId,
                      cost: team.pickCosts[index] ?? p?.cost ?? 0,
                      types: p?.types?.map(t => t.name) || []
                    }
                  }),
                  budgetRemaining: team.budgetRemaining
                }))
              }

              const jsonBlob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
              const url = URL.createObjectURL(jsonBlob)
              const a = document.createElement('a')
              a.href = url
              a.download = `pokemon-draft-${roomCode}-${new Date().toISOString().split('T')[0]}.json`
              document.body.appendChild(a)
              a.click()
              document.body.removeChild(a)
              URL.revokeObjectURL(url)

              notify.success('Exported!', 'Draft results have been downloaded as JSON')
            }}
          />
          <div className="mt-6">{inlineChat}</div>
        </div>
        <AuthModal isOpen={showJoinAuthModal} onClose={() => setShowJoinAuthModal(false)} />
      </div>
    )
  }

  const heroProps = {
    auctionRoom: !!isAuctionDraft,
    teams: roomTeams,
    currentTeamId: roomCurrentTeamId,
    userTeamId: draftState?.userTeamId,
    currentTurn: roomCurrentTurn,
    maxRounds: maxPicks,
    timeLimit: draftState?.draftSettings?.timeLimit || (auction.currentAuction ? 60 : 0),
    // An open lot's own clock decides: its row and the draft's status arrive separately.
    draftStatus: draftState?.status === 'paused' && auction.currentAuction && !auction.auctionPausedAt ? 'drafting' as const
      : draftState?.status === 'drafting' && auction.auctionPausedAt ? 'paused' as const
      : draftState?.status || 'drafting' as const,
    makeupQueue,
    quietTimeZone: draftState?.draftSettings?.quietHours?.timeZone,
  }

  const queuePanel = (
    <div id="tour-wishlist" className={cn(isLive && 'hidden md:block')}>
        {!isSpectator && draftState?.userTeamId && userParticipantId && (
          <EnhancedErrorBoundary>
            <WishlistManager
              draftId={draftState.draft.id}
              participantId={userParticipantId}
              userTeam={userTeam}
              currentBudget={userTeam?.budgetRemaining ?? 0}
              isCompact={!isLive}
              budgetRemaining={userTeam?.budgetRemaining}
              rosterCosts={userTeam?.pickCosts}
              maxPokemonPerTeam={maxPicks}
              priceCaps={draftState.draftSettings.priceCaps}
              minPokemonCost={minPokemonCost}
              unsafeIds={budgetFeasibility?.unsafeQueueIds}
              draftedPokemonIds={takenIds}
              autoDraft={autoDraftControl}
              searchPool={availablePokemon}
            />
          </EnhancedErrorBoundary>
        )}
        </div>
  )

  const hostControls = draftState && (isHost || isAdmin) && !isSpectator && (
    <ClockValue>{clock => <DraftControls
      draftStatus={draftState?.status}
      currentTurn={draftState?.currentTurn}
      totalTeams={draftState?.teams?.length || 0}
      currentTeam={draftState?.currentTeam}
      teams={draftState?.teams || []}
      isHost={isHost}
      isAdmin={isAdmin}
      timeRemaining={clock.pickTimeRemaining}
      onStartDraft={actions.startDraft}
      onShuffleDraftOrder={actions.handleShuffleDraftOrder}
      onPauseDraft={actions.handlePauseDraft}
      onResumeDraft={actions.handleResumeDraft}
      onEndDraft={actions.handleEndDraft}
      onResetDraft={actions.handleResetDraft}
      onDeleteDraft={actions.handleDeleteDraft}
      onAdvanceTurn={isAuctionDraft ? undefined : actions.handleAdvanceTurn}
      onSkipNomination={isHost && isAuctionDraft && !draftState.draftSettings.timeLimit && !auction.currentAuction ? actions.handleSkipNomination : undefined}
      onSetTimer={actions.handleSetTimer}
      onEnableProxyPicking={actions.noopCallback}
      onDisableProxyPicking={actions.noopCallback}
      isProxyPickingEnabled={false}
      isShuffling={actions.isShuffling}
      onUndoLastPick={actions.handleUndoLastPick}
      onRequestNotificationPermission={actions.handleRequestNotificationPermission}
      onPingCurrentPlayer={actions.handlePingCurrentPlayer}
      onViewResults={actions.handleViewResults}
      onRemoveTeam={draftState?.status === 'waiting' ? actions.handleRemoveTeam : undefined}
      canUndo={canUndoLastPick(draftState?.draftSettings?.allowUndos, draftState?.teams || [])}
      notificationsEnabled={typeof Notification !== 'undefined' && Notification.permission === 'granted'}
      maxPokemonPerTeam={draftState?.draftSettings?.pokemonPerTeam || 6}
    />}</ClockValue>
  )

  // Phones have Pool and Board in the tab bar: there it only switches the Teams tab between Teams and HQ.
  const viewToggle = (className: string, phone = false) => (
    <div className={className} role="group" aria-label="Board view">
      {!phone && <button type="button" aria-pressed={!boardExpanded} onClick={() => { setBoardExpanded(false); setActiveTab('pool') }}
        className={cn('hidden h-11 rounded-l-md border px-4 text-sm font-semibold md:block', !boardExpanded ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted')}>Pool</button>}
      {(phone ? ['teams', 'hq'] as const : ['board', 'teams', 'hq'] as const).map(view => (
        <button
          key={view}
          type="button"
          aria-pressed={boardExpanded && boardView === view}
          onClick={() => handleTabChange(view)}
          className={cn(
            'h-11 px-4 text-sm font-semibold border first:rounded-l-md last:rounded-r-md -ml-px first:ml-0',
            boardExpanded && boardView === view ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted'
          )}
        >
          {view === 'board' ? 'Board' : view === 'teams' ? 'Teams' : 'HQ'}
        </button>
      ))}
    </div>
  )

  const roomDown = connection === 'reconnecting' || connection === 'offline'
  const pickAlerts = draftState?.status === 'drafting' && !isSpectator && !!draftState.userTeamId && (
    <div className="space-y-2">
      <PickAlertsSwitch on={alertsOn} onChange={on => { setAlertsOn(on); if (!on) void turnOffPush().catch(() => {}) }} />
      {alertsOn && <NotificationPrompt userId={authUser?.id} />}
    </div>
  )

  return (
    <DraftRealtimeContext.Provider value={realtimeResult}>
    <RoomClock
      // Quiet hours, penalty limit and pause segments: src/lib/draft-clock.ts.
      timers={{
        turnStartedAt: draftState.draft.turn_started_at,
        timeLimit: draftState.draftSettings.timeLimit || 0,
        isDrafting: draftState.status === 'drafting',
        pausedRemainingSeconds: draftState.status === 'paused' ? draftState.draftSettings.pausedRemainingSeconds : undefined,
        isUserTurn: isUserTurn || false,
        muted: auction.currentAuction?.status === 'active',
        draftId: draftState.draft.id,
        viewerTeamId: draftState.userTeamId,
        teams: draftState.teams,
        roomCode,
        quietHours: draftState.draftSettings.quietHours,
        skipPenaltySeconds: draftState.draftSettings.skipPenaltySeconds,
        penaltyPending: currentTeam?.penaltyPending ?? false,
        turnClock: draftState.draftSettings.turnClock,
      }}
      alerts={{
        isUserTurn: isUserTurn || false,
        draftStatus: draftState.status,
        enableBrowserNotifications: true,
        warningThreshold: 10,
        isConnected: connection === 'live',
        currentTurn: draftState.currentTurn,
        draftName: `Draft ${roomCode}`,
        roomCode,
        muted: needsSnapshot || isAuctionDraft || isSpectator || !alertsOn,
      }}
      lot={auction.currentAuction}
      lotPausedAt={auction.auctionPausedAt}
    >
    <div
      className="min-h-screen bg-background transition-colors duration-500 draft-room-mobile overflow-x-clip max-w-[100vw]"
      data-turn-state={isUserTurn ? 'active' : 'waiting'}
    >
      <div className={cn('container mx-auto px-2 sm:px-4 max-w-screen-2xl', isLive ? 'pb-24 pt-[calc(var(--draft-clock-height,5rem)+0.25rem)] md:py-4' : 'py-2 sm:py-4')}>
        {/* Screen-reader pick announcements (turn changes are announced by OnTheClockHero) */}
        <div role="status" aria-live="polite" className="sr-only">{pickAnnouncement}</div>
        {/* Header */}
        <div className="mb-1 flex flex-wrap items-center justify-between gap-1 px-1 sm:gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 sm:gap-2.5">
            <h1 className="text-lg sm:text-xl font-bold font-mono slashed-zero tracking-wider shrink-0">
              {roomCode}
            </h1>
            {/* While drafting the connection pill is the status: "Live" beside "Offline" said both. */}
            {draftState && draftState.status !== 'drafting' && (
              <Badge variant="secondary" className="flex-shrink-0 text-xs">{draftStatusBadgeLabel(draftState.status)}</Badge>
            )}
            {(draftState?.status === 'drafting' || connection !== 'live') && <ConnectionPill state={connection} />}
          </div>
          <div className="flex items-center gap-1.5">
            {isLive && <HotkeyHelp open={hotkeyHelpOpen} onOpenChange={setHotkeyHelpOpen} />}
            <SoundToggle className="h-11 w-11 shrink-0 sm:h-8 sm:w-8" />
            <Button variant="ghost" size="icon" onClick={actions.copyRoomCode} className="h-8 w-8 hidden sm:inline-flex" title="Copy room code">
              <Copy className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={actions.shareRoom} className="h-11 w-11 sm:h-8 sm:w-8" title="Share room">
              <Share2 className="h-4 w-4" />
            </Button>
            {draftState && draftState.status === 'drafting' && (
              <Button
                variant="outline"
                size="icon"
                onClick={() => setIsActivitySidebarOpen(true)}
                className="relative h-11 w-11 sm:h-8 sm:w-8"
                id="tour-activity-btn" title="Draft activity"
              >
                <History className="h-4 w-4" />
                {allDraftedIds.length > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-primary text-[10px] font-bold text-primary-foreground flex items-center justify-center">
                    {allDraftedIds.length}
                  </span>
                )}
              </Button>
            )}
            {chatPanel && chatAccess === 'member' && (draftState?.status === 'drafting' || draftState?.status === 'paused') && (
              <div className="hidden md:block">
                <DraftChatToggle unreadCount={chat.unreadCount} isOpen={isChatOpen} onToggle={toggleChat} />
              </div>
            )}
            {draftState && (draftState.status as string) === 'completed' && (
              <Button
                size="sm"
                onClick={() => router.push(`/draft/${roomCode}/results`)}
                className="h-8"
              >
                Draft recap
              </Button>
            )}
          </div>
        </div>

        {/* Draft Order Reveal */}
        {actions.showOrderReveal && draftState && (
          <DraftOrderReveal
            teams={draftState.teams}
            userTeamId={draftState.userTeamId}
            onComplete={() => actions.setShowOrderReveal(false)}
          />
        )}

        {/* Waiting Lobby */}
        {draftState?.status === 'waiting' && (
          <div className="mb-4 rounded-lg border border-dashed border-blue-300 dark:border-blue-700 bg-blue-50/30 dark:bg-blue-950/10 p-4">
            <div className="flex items-center gap-2 mb-3">
              <span className="animate-pulse"><Clock className="h-4 w-4 text-blue-500" /></span>
              <span className="font-semibold text-sm">
                {draftState.teams.length}/{draftState.draftSettings.maxTeams} Teams
              </span>
              <div className="flex-1 bg-muted rounded-full h-1.5 overflow-hidden">
                <div
                  className="brand-gradient-bg h-full rounded-full transition-all duration-500"
                  style={{ width: `${(draftState.teams.length / draftState.draftSettings.maxTeams) * 100}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-3">
              {draftState.teams.map((team, idx) => (
                <Badge key={team.id} variant="secondary" className="text-xs py-0.5 px-2">
                  <CheckCircle2 className="h-3 w-3 text-green-500 mr-1" />
                  {team.name}
                  {idx === 0 && <Crown className="h-3 w-3 text-yellow-500 ml-1" />}
                </Badge>
              ))}
              {Array.from({ length: draftState.draftSettings.maxTeams - draftState.teams.length }).map((_, i) => (
                <Badge key={`empty-${i}`} variant="outline" className="text-xs py-0.5 px-2 border-dashed">
                  Waiting...
                </Badge>
              ))}
            </div>

            {/* Join from link */}
            {!draftState.userTeamId && !isSpectator && draftState.teams.length < draftState.draftSettings.maxTeams && (
              <div className="mt-3 pt-3 border-t border-blue-200 dark:border-blue-800">
                {authUser ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label="Your team name"
                      placeholder="Your team name"
                      value={actions.joinTeamName}
                      onChange={(e) => actions.setJoinTeamName(e.target.value)}
                      className="h-11 basis-full text-base sm:h-8 sm:basis-0 sm:flex-1 sm:text-sm"
                      onKeyDown={(e) => e.key === 'Enter' && actions.handleJoinFromLink()}
                    />
                    <Button
                      size="sm"
                      onClick={actions.handleJoinFromLink}
                      disabled={actions.isStarting || !actions.joinTeamName.trim()}
                      className="h-11 flex-1 sm:h-8 sm:flex-none"
                    >
                      Join Draft
                    </Button>
                    <Button size="sm" variant="outline" className="h-11 flex-1 sm:h-8 sm:flex-none" onClick={() => router.push(`/draft/${roomCode}?spectator=true`)}>
                      <Eye className="h-3.5 w-3.5 mr-1" />
                      Spectate
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs text-muted-foreground flex-1 min-w-0">There are open slots — want to join?</p>
                    <Button size="sm" className="h-8 shrink-0" onClick={() => setShowJoinAuthModal(true)}>
                      Sign In to Join
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => router.push(`/draft/${roomCode}?spectator=true`)}>
                      <Eye className="h-3.5 w-3.5 mr-1" />
                      Spectate
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Invite: the lobby is where hosts land after creating, so the invite tools live here */}
            {(draftState.userTeamId || isHost || isAdmin) && draftState.teams.length < draftState.draftSettings.maxTeams && (
              <div className="mt-3 pt-3 border-t border-blue-200 dark:border-blue-800 space-y-2">
                <p className="text-sm font-medium">
                  {draftState.draftSettings.maxTeams - draftState.teams.length === 1
                    ? 'Invite 1 more player'
                    : `Invite ${draftState.draftSettings.maxTeams - draftState.teams.length} more players`}
                </p>
                <InviteShareButton
                  draftId={draftState.draft.id}
                  roomCode={roomCode}
                  draftType={draftState.draftSettings.draftType === 'auction' ? 'auction' : 'snake'}
                  maxTeams={draftState.draftSettings.maxTeams}
                  seatsFilled={draftState.teams.length}
                />
                <p className="text-xs text-muted-foreground">
                  Players open the link, sign in with a free account and pick a team name. They can also enter room code{' '}
                  <span className="font-mono slashed-zero font-bold text-foreground">{roomCode}</span> on the Join page.
                </p>
              </div>
            )}

            {isHost && (
              <p className="mt-3 text-sm">
                <Link href={`/draft/${roomCode}/discord`} className="font-medium underline underline-offset-2">
                  Post this draft to Discord
                </Link>
              </p>
            )}

            <div className="mt-3 text-xs text-muted-foreground">
              {!isHost && !isAdmin && 'The host can start the draft any time once 2 or more teams have joined.'}
              {(isHost || isAdmin) && draftState.teams.length < 2 && (
                <>
                  You need at least 2 teams to start. Trying it out on your own?{' '}
                  <Link href="/mock-draft" className="font-medium text-foreground underline underline-offset-2">
                    Practice against bots
                  </Link>
                  .
                </>
              )}
              {(isHost || isAdmin) && draftState.teams.length >= 2 && draftState.teams.length < draftState.draftSettings.maxTeams &&
                `You can start now or wait for all ${draftState.draftSettings.maxTeams} teams.`}
            </div>

            {(isHost || isAdmin) && draftState.teams.length >= 2 && (
              <Button
                onClick={actions.startDraft}
                disabled={actions.isStarting}
                className={cn(
                  'mt-3 h-auto min-h-11 w-full whitespace-normal bg-green-700 text-white hover:bg-green-800',
                  draftState.teams.length >= draftState.draftSettings.maxTeams && 'ring-2 ring-green-400 ring-offset-2 ring-offset-background'
                )}
              >
                {actions.isStarting
                  ? 'Starting...'
                  : draftState.teams.length >= draftState.draftSettings.maxTeams
                    ? 'All Teams Ready — Start Draft'
                    : `Start Draft with ${draftState.teams.length} of ${draftState.draftSettings.maxTeams} teams`}
              </Button>
            )}
          </div>
        )}

        {draftState?.status === 'waiting' && inlineChat}

        {/* Paused banner: prominent Resume for host/admin, notice for everyone else */}
        {draftState?.status === 'paused' && (
          <div className="mb-3">
            <PausedDraftBanner
              canResume={(isHost || isAdmin) && !isSpectator}
              onResume={actions.handleResumeDraft}
            />
          </div>
        )}

        {isLive && draftState && (
          <>
            <div ref={mobileViews} />
            {/* Phones: fixed, above every dialog, sheet and pick reveal. Overlays keep below `--pinned-top` (globals.css). */}
            <div ref={measureClock} id="tour-draft-progress" data-draft-clock className={cn('bg-background py-1 md:sticky md:top-[var(--app-header-height,56px)] md:z-30 md:py-2',
              'max-md:fixed max-md:inset-x-0 max-md:top-[max(var(--app-header-height,56px),var(--vv-top,0px))] max-md:z-[90] max-md:px-2')}>
              {/* With a lot open its own clock counts; the nomination clock and the night pause wait for the next turn. */}
              <ClockValue>{clock => (
                <OnTheClockHero compact viewerTurn={viewerTurnLabel(picksUntilViewer)} {...heroProps}
                  timeRemaining={auction.currentAuction ? clock.lotTimeRemaining : clock.pickTimeRemaining}
                  isQuietPaused={clock.isQuietPaused && !auction.currentAuction}
                  quietResumesAt={clock.quietResumesAt}
                  isPenaltyTurn={clock.isPenaltyTurn}
                  turnLimitSec={clock.turnLimitSec}
                />
              )}</ClockValue>
            </div>
            {/* One slot, one height: the banner replaces the presence row and stays under the clock while scrolling. */}
            <div data-connection-slot className={cn('mb-1 h-9 md:mb-2', roomDown && 'sticky top-[var(--pinned-top)] z-20 bg-background md:top-[calc(var(--app-header-height,56px)+var(--draft-clock-height,5rem))]')}>
              {roomDown
                ? <ReconnectingBanner state={connection} picksWait={needsSnapshot} onRetry={() => { void realtimeReconnect(); void realtimeRefresh() }} />
                : <PresenceRow className="h-full px-1" rows={presence} />}
            </div>
          </>
        )}

        {/* Teams strip: horizontal chips on phones (desktop: sidebar panel) */}
        {isLive && draftState && !isAuctionDraft && (
          <TeamsStrip
            variant="chips"
            className="md:hidden mb-1"
            teams={roomTeams}
            maxPicks={maxPicks}
            currentTeamId={roomCurrentTeamId}
            nextUpIds={nextUpIds}
            viewerTeamId={draftState.userTeamId}
            picksUntilViewer={picksUntilViewer}
            pokemonById={pokemonById}
            showBudget={showBudget}
          />
        )}

        {isLive && (
          <div className="mb-2 flex items-start gap-2" id="tour-team-rosters">
            {userTeam && !isSpectator && (
              <TeamNeeds variant="strip" className="min-w-0 flex-1 self-center md:hidden" roster={needsRoster} prepData={prepData} formatId={formatId} />
            )}
            {hostControls}
            {viewToggle('ml-auto hidden shrink-0 md:flex')}
          </div>
        )}

        <div className={cn(isLive && 'md:grid md:grid-cols-[minmax(0,1fr)_260px] lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] md:gap-4 md:items-start')}>
        <div className="min-w-0">

        {/* Team Rosters (lobby); during the draft they live in the board's Teams view */}
        {!isLive && (
          <div id="tour-team-rosters" className="mb-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {draftState.teams.map((team) => (
              <EnhancedErrorBoundary key={team.id}>
                <TeamRoster
                  team={team}
                  isCurrentTeam={team.id === draftState?.currentTeam}
                  isUserTeam={team.id === draftState?.userTeamId}
                  showTurnIndicator={false}
                  maxPokemonPerTeam={draftState?.draftSettings?.pokemonPerTeam}
                  scoringSystem={draftState?.draftSettings?.scoringSystem}
                  tierConfig={draftState?.draftSettings?.tierConfig}
                />
              </EnhancedErrorBoundary>
            ))}
          </div>
        )}

        {/* Spectator Mode */}
        {draftState && (isSpectator || !draftState.userTeamId) && (
          <div className={cn(
            'mb-4 grid grid-cols-1 lg:grid-cols-3 gap-3',
            isLive && activeTab !== 'board' && 'hidden md:grid'
          )}>
            <div className="lg:col-span-2">
              <ClockValue>{clock => <SpectatorMode
                currentPhase={draftState?.status === 'waiting' ? 'setup' :
                             draftState?.status === 'paused' ? 'paused' :
                             draftState?.status === 'drafting' && !isAuctionDraft ? 'drafting' :
                             draftState?.status === 'drafting' && isAuctionDraft ? 'auction' : 'completed'}
                participantCount={draftState?.teams?.reduce((count, team) => count + (team.userName ? 1 : 0), 0) || 0}
                currentAction={auction.currentAuction ? {
                  type: 'bid',
                  teamName: currentTeam?.name || 'Unknown',
                  pokemonName: auction.currentAuction.pokemon_name,
                  timeRemaining: clock.lotTimeRemaining,
                  paused: !!auction.auctionPausedAt
                } : isUserTurn && draftState?.status === 'drafting' ? {
                  type: 'pick',
                  teamName: currentTeam?.name || 'Unknown',
                  timeRemaining: draftState?.timeRemaining
                } : undefined}
                recentActivity={recentActivity}
                onRequestNotifications={() => setShowNotifications(true)}
              />}</ClockValue>
            </div>
            <div className="lg:col-span-1">
              <AuctionNotifications
                draftId={roomCode?.toLowerCase() || ''}
                userTeamId={null}
                isVisible={showNotifications}
                onToggle={() => setShowNotifications(!showNotifications)}
              />
            </div>
          </div>
        )}

        {!isLive && hostControls && <div className="mb-3 flex">{hostControls}</div>}

        {/* Draft Type Specific Controls - hidden for spectators */}
        {/* Snake picks have no bar here: tapping a Pokemon opens the confirm sheet (DraftConfirmationModal). */}
        {draftState && (draftState.status === 'drafting' || (draftState.status === 'paused' && auction.currentAuction)) && isAuctionDraft && !isSpectator && draftState.userTeamId && (
          <div className={cn(
            'mb-3',
            activeTab !== 'pool' && 'hidden md:block'
          )}>
              <div className="space-y-4">
                {auction.currentAuction ? (
                  <div className="space-y-2">
                    <ClockValue>{clock => <AuctionBiddingInterface
                      currentAuction={auction.currentAuction}
                      pokemon={pokemon?.find(p => p.id === auction.currentAuction!.pokemon_id) || null}
                      userTeamId={draftState?.userTeamId}
                      teams={draftState?.teams || []}
                      timeRemaining={clock.lotTimeRemaining}
                      paused={!!auction.auctionPausedAt}
                      isUserTurn={true}
                      openSlots={userTeam ? Math.max(0, maxPicks - userTeam.picks.length) : 0}
                      minBid={showBudget ? 1 : 0}
                      onPlaceBid={auction.handlePlaceBid}
                    />}</ClockValue>
                    <ClockValue>{clock => <AuctionTimer
                      auctionEndTime={auction.currentAuction!.auction_end}
                      timeRemaining={clock.lotTimeRemaining}
                      isActive={auction.currentAuction!.status === 'active'}
                      pausedAt={auction.auctionPausedAt}
                      onTimeExpired={auction.handleAuctionTimeExpired}
                      onExtendTime={(isHost || isAdmin) ? auction.handleExtendAuctionTime : undefined}
                      isHost={isHost}
                    />}</ClockValue>
                  </div>
                ) : (
                  <AuctionNomination
                    selectedPokemon={actions.selectedPokemon}
                    userTeam={auction.nominationUserTeam}
                    currentNominatingTeam={auction.nominationCurrentTeam}
                    canNominate={auction.canNominate}
                    onNominate={auction.handleNominatePokemon}
                    defaultAuctionDuration={bidSeconds(draftState?.draftSettings?.timeLimit)}
                  />
                )}
              </div>
          </div>
        )}

        {!isLive && queuePanel}

        {/* Pre-draft Banner */}
        {actions.preDraftPokemonId && !isUserTurn && draftState?.status === 'drafting' && draftState?.userTeamId && !isSpectator && (
          <div className={cn(
            'mb-2 flex items-center gap-2 px-3 py-2 bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 rounded-lg text-sm',
            activeTab !== 'pool' && 'hidden md:flex'
          )}>
            <span className="text-purple-500 flex-shrink-0">🔖</span>
            <span className="text-purple-800 dark:text-purple-200">
              Next pick: <strong>{formatPokemonName(legalPokemon.find(p => p.id === actions.preDraftPokemonId)?.name ?? '...')}</strong>.
              {' '}We ask you to confirm it when your turn starts.
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={actions.handleClearPreDraft}
              className="ml-auto h-6 px-2 text-xs text-purple-600 hover:text-purple-800 dark:text-purple-400 dark:hover:text-purple-200 flex-shrink-0"
            >
              Clear
            </Button>
          </div>
        )}

        {/* Board / Teams — one section, toggled; phones reach it via the Board and Teams tabs */}
        {draftState && isLive && boardExpanded && (
          <section className="mb-4">
            {boardView !== 'board' && viewToggle('mb-2 flex justify-end md:hidden', true)}
            {boardView === 'hq' ? (
              hqTeam ? (
                <EnhancedErrorBoundary>
                  <TeamHQPanel
                    teamName={hqTeam.name}
                    roster={hqRoster}
                    budget={showBudget ? { total: hqTeam.budgetRemaining + hqTeam.pickCosts.reduce((s, c) => s + (Number(c) || 0), 0), left: hqTeam.budgetRemaining } : null}
                    maxPicks={maxPicks}
                    notesKey={hqTeam.id === draftState.userTeamId ? `teamhq:${draftState.draft.id}:${hqTeam.id}` : null}
                    teams={hqTeamOptions}
                    selectedTeamId={hqTeam.id}
                    onSelectTeam={setHqTeamId}
                  />
                </EnhancedErrorBoundary>
              ) : null
            ) : boardView === 'board' ? (
              <DraftBoard
                teams={roomTeams}
                pokemon={pokemon || []}
                currentTurn={roomCurrentTurn}
                maxRounds={maxPicks}
                userTeamId={draftState.userTeamId}
                draftStatus={draftState.status}
                makeupQueue={makeupQueue}
                justPicked={justPicked}
                format={isAuctionDraft ? 'auction' : 'snake'}
              />
            ) : (
              <div className="space-y-3">
                <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2">
                  {roomTeams.map(team => (
                    <div key={team.id} className="snap-start shrink-0 w-[85vw] max-w-xs">
                      <EnhancedErrorBoundary>
                        <TeamRoster
                          team={team}
                          isCurrentTeam={team.id === roomCurrentTeamId}
                          isUserTeam={team.id === draftState.userTeamId}
                          showTurnIndicator={draftState.status === 'drafting'}
                          maxPokemonPerTeam={maxPicks}
                          scoringSystem={draftState.draftSettings?.scoringSystem}
                          tierConfig={draftState.draftSettings?.tierConfig}
                        />
                      </EnhancedErrorBoundary>
                    </div>
                  ))}
                </div>
                <TypeChart teams={roomTeams} pokemonById={pokemonById} defaultTeamId={draftState.userTeamId} />
              </div>
            )}
          </section>
        )}

        {/* Pick feed (phones: Feed tab; desktop: sidebar) */}
        {isLive && activeTab === 'feed' && chatPanel && chatAccess === 'member' && (
          <button type="button" onClick={toggleChat} className="mb-3 min-h-11 w-full rounded-lg border bg-card text-sm font-semibold md:hidden">
            Open chat {chat.unreadCount > 0 && '(' + chat.unreadCount + ' unread)'}
          </button>
        )}
        {isLive && activeTab === 'feed' && pickAlerts && <div className="mb-3 md:hidden">{pickAlerts}</div>}
        {isLive && activeTab === 'feed' && (
          <PickFeed
            className="md:hidden mb-4"
            entries={feedEntries}
            pokemonById={pokemonById}
            justPicked={justPicked}
            viewerTeamId={draftState?.userTeamId}
          />
        )}

        {/* Pokemon Grid */}
        <div id="tour-pokemon-grid" className={cn(
          'bg-card rounded-lg shadow-sm border p-2 sm:p-4',
          isLive && activeTab !== 'pool' && 'hidden md:block'
        )}>
          <EnhancedErrorBoundary>
            <RoomPool
              pokemon={legalPokemon}
              formatId={formatId}
              availableTotal={availablePokemon.length}
              summary={poolSummary}
              canFilterAffordable={!!userTeam && showBudget && budgetFeasibility != null}
              affordableCost={maxAffordable}
              onViewDetails={openCard}
              onAddToWishlist={actions.handleAddToWishlist}
              onRemoveFromWishlist={actions.handleRemoveFromWishlist}
              onPreDraft={!isUserTurn && draftState?.status === 'drafting' && !isAuctionDraft && !!draftState?.userTeamId && !isSpectator ? actions.handleSetPreDraft : undefined}
              onClearPreDraft={!isUserTurn && draftState?.status === 'drafting' && !isAuctionDraft && !!draftState?.userTeamId && !isSpectator ? clearPreDraftCard : undefined}
              preDraftPokemonId={actions.preDraftPokemonId}
              draftedPokemonIds={takenIds}
              wishlistPokemonIds={wishlistPokemonIds}
              isLoading={pokemonLoading}
              cardSize="md"
              showFilters={true}
              showCost={true}
              showStats={true}
              showWishlistButton={!isSpectator && !!draftState?.userTeamId}
              showQuickDraft={false}
              scoringSystem={draftState?.draftSettings?.scoringSystem}
              tierConfig={draftState?.draftSettings?.tierConfig}
              tierUsage={userTierUsage}
              budgetRemaining={userTeam?.budgetRemaining}
              maxAffordableCost={draftState?.status === 'drafting' && draftState?.draftSettings?.scoringSystem !== 'tiered' ? budgetFeasibility?.maxAffordableCost : undefined}
              unsafeIds={budgetFeasibility?.unsafeIds}
              remainingSlots={draftState?.status === 'drafting' ? budgetFeasibility?.remainingSlots : undefined}
              draftedByTeamMap={takenByMap}
              onHotkeyHelp={isLive ? showHotkeyHelp : undefined}
            />
          </EnhancedErrorBoundary>
        </div>

        {/* Details Modal */}
        <PokemonDetailsModal
          pokemon={actions.detailsPokemon}
          isOpen={actions.isDetailsOpen}
          onClose={() => actions.setIsDetailsOpen(false)}
          onSelect={needsSnapshot ? undefined : pickAction === 'draft' ? actions.handleInitiateDraft : pickAction === 'nominate' ? handleSelectForNomination : undefined}
          selectLabel={pickAction === 'nominate' ? 'Nominate' : undefined}
          isDrafted={actions.detailsPokemon && draftState ? takenIds.includes(actions.detailsPokemon.id) : false}
          isAtPickLimit={userTeam ? userTeam.picks.length >= (draftState?.draftSettings?.pokemonPerTeam || 6) : false}
          currentPicks={userTeam?.picks.length || 0}
          maxPicks={draftState?.draftSettings?.pokemonPerTeam || 6}
        />

        {/* Draft Confirmation Modal */}
        <DraftConfirmationModal
          pokemon={actions.confirmationPokemon}
          isOpen={actions.isConfirmationOpen && !needsSnapshot && pickAction === 'draft'}
          onClose={() => actions.setIsConfirmationOpen(false)}
          onConfirm={async (pokemon) => {
            if (needsSnapshot || !navigator.onLine || actions.pickInFlightRef.current || pickAction !== 'draft') return
            await actions.handleDraftPokemon(pokemon)
            actions.setIsConfirmationOpen(false)
          }}
          isLoading={actions.isDrafting}
          currentBudget={userTeam?.budgetRemaining ?? 100}
          draftedCount={userTeam?.picks.length || 0}
          maxDrafts={draftState?.draftSettings?.pokemonPerTeam || 6}
          priceCaps={draftState?.draftSettings?.priceCaps}
          rosterCosts={userTeam?.pickCosts}
          roster={userTeam ? viewerRoster : undefined}
          budgetLeft={showBudget ? userTeam?.budgetRemaining ?? null : null}
        />

        {/* Draft chat drawer (desktop) / bottom sheet (mobile) */}
        {chatPanel && chatAccess === 'member' && (draftState?.status === 'drafting' || draftState?.status === 'paused') && (
          <DraftChatDock isOpen={isChatOpen} onClose={closeChat}>{chatPanel}</DraftChatDock>
        )}

        {/* Draft Activity Sidebar */}
        {draftState && (
          <DraftActivitySidebar
            isOpen={isActivitySidebarOpen}
            onClose={() => setIsActivitySidebarOpen(false)}
            activities={sidebarActivities}
            pokemon={pokemon || []}
            currentUserTeamId={draftState.userTeamId}
          />
        )}
        </div>{/* main column */}

        {/* Desktop sidebar: teams panel + pick feed, sticky */}
        {isLive && draftState && (
          <aside className="hidden min-w-0 self-stretch md:block">
            <div className={cn('sticky overflow-y-auto space-y-4 pr-1', roomDown
              ? 'top-[calc(var(--app-header-height,56px)+8.75rem)] max-h-[calc(100dvh-var(--app-header-height,56px)-9.25rem)]'
              : 'top-[calc(var(--app-header-height,56px)+6.5rem)] max-h-[calc(100dvh-var(--app-header-height,56px)-7rem)]')}>
              {pickAlerts}
              {userTeam && !isSpectator && (
                <TeamNeeds variant="card" roster={needsRoster} prepData={prepData} formatId={formatId} />
              )}
              {queuePanel}
              {!isAuctionDraft && (
                <TeamsStrip
                  variant="panel"
                  teams={roomTeams}
                  maxPicks={maxPicks}
                  currentTeamId={roomCurrentTeamId}
                  nextUpIds={nextUpIds}
                  viewerTeamId={draftState.userTeamId}
                  picksUntilViewer={picksUntilViewer}
                  pokemonById={pokemonById}
                  showBudget={showBudget}
                />
              )}
              <PickFeed entries={feedEntries} pokemonById={pokemonById} justPicked={justPicked} viewerTeamId={draftState.userTeamId} />
            </div>
          </aside>
        )}
        </div>{/* room grid */}
      </div>

      {/* Phones: bottom tab bar; Queue opens the pick-queue sheet */}
      {isLive && (
        <MobileTabBar
          active={activeTab}
          onChange={handleTabChange}
          onQueue={() => setIsQueueSheetOpen(true)}
          queueCount={queueSync.userWishlist.length}
          showQueue={!isSpectator && !!draftState?.userTeamId && !!userParticipantId}
          chatUnread={isChatOpen ? 0 : chat.unreadCount}
        />
      )}
      {isLive && isQueueSheetOpen && userParticipantId && (
        <div className="md:hidden">
          <MobileWishlistSheet
            wishlist={queueSync.userWishlist}
            currentBudget={userTeam?.budgetRemaining ?? 0}
            isOpen
            onToggle={() => setIsQueueSheetOpen(false)}
            onRemove={handleQueueRemove}
            onReorder={handleQueueReorder}
            onRemoveMany={handleQueueRemoveMany}
            rosterCount={userTeam?.picks.length}
            budgetRemaining={userTeam?.budgetRemaining}
            rosterCosts={userTeam?.pickCosts}
            maxPokemonPerTeam={maxPicks}
            priceCaps={draftState?.draftSettings?.priceCaps}
            minPokemonCost={minPokemonCost}
            unsafeIds={budgetFeasibility?.unsafeQueueIds}
            draftedPokemonIds={takenIds}
            autoDraft={autoDraftControl}
            searchPool={availablePokemon}
            onAdd={actions.handleAddToWishlist}
          />
        </div>
      )}

      {/* Auth modal for join-from-link flow */}
      <AuthModal isOpen={showJoinAuthModal} onClose={() => setShowJoinAuthModal(false)} />

      {/* Turn transition overlay — fires only on false->true transition of isUserTurn */}
      <TurnStateOverlay isUserTurn={isUserTurn || false} />

      {/* Broadcast-style pick reveal — fires whenever any team's picks grow */}
      {draftState && (
        <PickRevealOverlay
          teams={draftState.teams || []}
          pokemon={pokemon || []}
          enabled={draftState.status === 'drafting' || draftState.status === 'paused'}
          viewerTeamId={draftState.userTeamId}
          viewerOnClock={isUserTurn || false}
        />
      )}

      {/* Draft completion celebration */}
      <ConfettiCelebration show={showCelebration} />
      {/* Draft Room Tour */}
      <DraftTour />
    </div>
    </RoomClock>
    </DraftRealtimeContext.Provider>
  )
}
