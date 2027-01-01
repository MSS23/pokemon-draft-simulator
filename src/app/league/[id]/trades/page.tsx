'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useParams } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Reveal } from '@/components/ui/reveal'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LeagueService } from '@/lib/league-service'
import { offerDueAt, reminderLabel, stripReminder, withReminder } from '@/lib/trade-reminder'
import { TradeService } from '@/lib/trade-service'
import type { TradeWithDetails, LeagueActivityItem } from '@/lib/trade-service'
import { LoadingScreen } from '@/components/ui/loading-states'
import {
  ArrowLeftRight, CheckCircle, XCircle, Send, Inbox, History,
  Shield, Activity, Repeat, Swords, UserPlus, ChevronDown,
} from 'lucide-react'
import { formatPokemonName } from '@/utils/pokemon'
import type { League, Team, Pick, ExtendedLeagueSettings } from '@/types'
import { buildTeamColorMap } from '@/utils/team-colors'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { supabase, type Database } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useLeaveUnreadableLeague } from '@/hooks/useLeaveUnreadableLeague'
import { UserSessionService } from '@/lib/user-session'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { cn } from '@/lib/utils'
import { createLogger } from '@/lib/logger'
import { formatLeagueTime, formatTradeDeadline, leagueTradeWindow, leagueTimeZone, tradeEffectCopy, zoned } from '@/lib/trade-deadline'
import { countdown, needsReview, readTradeReview, reviewState, rosterRules, tradeImpact, type TradeReview, type TradeSide } from '@/lib/trade-rules'
import { useLeagueNudges } from '@/components/league/trades/useLeagueNudges'
import { EMPTY_OFFER, TradeBuilder, TradeCheck, type OfferDraft, type TradeTeam } from '@/components/league/trades/TradeBuilder'
import { TradeReviewStatus } from '@/components/league/trades/TradeReviewStatus'
import { TradeTimeline, tradeOutcome } from '@/components/league/trades/TradeTimeline'
import { LeagueLoadError } from '@/components/league/LeagueLoadError'
import { LeagueNav } from '@/components/league/LeagueNav'

const log = createLogger('TradesPage')

interface PickWithTeam extends Pick {
  teamName?: string
}

type PickRow = Database['public']['Tables']['picks']['Row']

const toPicks = (rows: PickRow[], teams: Team[]): PickWithTeam[] => rows.map(p => ({
  id: p.id,
  draftId: p.draft_id,
  teamId: p.team_id,
  pokemonId: p.pokemon_id,
  pokemonName: p.pokemon_name,
  cost: p.cost,
  tierName: p.tier_name,
  pickOrder: p.pick_order,
  round: p.round,
  createdAt: p.created_at,
  teamName: teams.find(t => t.id === p.team_id)?.name,
}))

/** One side of a trade from the given rosters. */
const sideOf = (teams: Team[], picks: PickWithTeam[], teamId: string, gives: string[]): TradeSide => {
  const team = teams.find(t => t.id === teamId)
  return { name: team?.name ?? 'Team', budgetRemaining: team?.budgetRemaining ?? null, roster: picks.filter(p => p.teamId === teamId), gives }
}

function OfferClock({ due, timeZone }: { due: number; timeZone: string }) {
  const [now, setNow] = useState(Date.now)
  const reached = due <= now
  useEffect(() => {
    if (reached) return
    const update = () => setNow(Date.now())
    const timer = setTimeout(update, Math.max(0, Math.min(due - now, 60000)))
    window.addEventListener('focus', update)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', update)
    }
  }, [now, due, reached])
  return (
    <div className="flex flex-wrap items-center gap-x-2 rounded-lg bg-muted px-3 py-2 text-xs">
      <strong className={reached ? 'text-amber-800 dark:text-amber-300' : 'tabular-nums'}>{reminderLabel(due, now)}</strong>
      <time dateTime={new Date(due).toISOString()} className="text-muted-foreground">
        {formatLeagueTime(due, timeZone)}
      </time>
    </div>
  )
}

export default function TradesPage() {
  const params = useParams()
  const leaveUnreadable = useLeaveUnreadableLeague()
  const leagueId = params.id as string
  const { user } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [trades, setTrades] = useState<TradeWithDetails[]>([])
  const [allPicks, setAllPicks] = useState<PickWithTeam[]>([])
  const [userTeamId, setUserTeamId] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [settings, setSettings] = useState<ExtendedLeagueSettings>({})
  const [draftSettings, setDraftSettings] = useState<unknown>(null)
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [selectedTab, setSelectedTab] = useState<string | null>(null)
  const [activityFeed, setActivityFeed] = useState<LeagueActivityItem[]>([])

  const [weekChoice, setWeekChoice] = useState<number>()
  const [savingReview, setSavingReview] = useState(false)
  const [openPanel, setOpenPanel] = useState<'week' | 'rules' | null>(null)
  const currentWeek = league?.currentWeek || 1
  const tradeWeek = weekChoice ?? currentWeek
  const seasonWeeks = Math.max(currentWeek, league?.totalWeeks || 1)
  const selectableWeek = tradeWeek >= currentWeek && tradeWeek <= seasonWeeks &&
    (!settings.tradeDeadlineWeek || tradeWeek <= settings.tradeDeadlineWeek ||
      (isCommissioner && settings.adminOverrideTradeDeadline))

  // One offer draft per form: a new trade, a counter to an incoming one, a competing offer.
  const [selectedOpponent, setSelectedOpponent] = useState<string>('')
  const [offer, setOffer] = useState<OfferDraft>(EMPTY_OFFER)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [accepting, setAccepting] = useState<TradeWithDetails | null>(null)
  const [counteringTradeId, setCounteringTradeId] = useState<string | null>(null)
  const [counterOffer, setCounterOffer] = useState<OfferDraft>(EMPTY_OFFER)
  const [hijackingTradeId, setHijackingTradeId] = useState<string | null>(null)
  const [hijackTargetTeamId, setHijackTargetTeamId] = useState<string | null>(null)
  const [hijackOffer, setHijackOffer] = useState<OfferDraft>(EMPTY_OFFER)

  /** Trades and activity together. An older answer never replaces a newer one, and only the trades must load. */
  const tradeSeq = useRef(0)
  const loadTrades = useCallback(async (teamId: string | null) => {
    const seq = ++tradeSeq.current
    const [list, activity] = await Promise.all([
      TradeService.getLeagueTrades(leagueId),
      TradeService.getLeagueActivity(leagueId, teamId).catch(() => null),
    ])
    if (seq !== tradeSeq.current) return
    setTrades(list)
    if (activity) setActivityFeed(activity)
  }, [leagueId])

  // Load data
  useEffect(() => {
    const load = async () => {
      setLoadFailed(false)
      try {
        let uid = user?.id
        if (!uid) {
          try {
            const session = await UserSessionService.getOrCreateSession()
            uid = session.userId
          } catch { /* guest */ }
        }
        setUserId(uid || null)

        const leagueData = await LeagueService.getLeague(leagueId)
        if (!leagueData) { leaveUnreadable(); return }
        setLeague(leagueData)

        // The draft's night-pause zone is the league's time zone for the weekly lock
        if (supabase && leagueData.draftId) {
          const { data: draftRow } = await supabase.from('drafts').select('settings').eq('id', leagueData.draftId).maybeSingle()
          setDraftSettings(draftRow?.settings ?? null)
        }

        // Find user's team
        const myTeamId = leagueData.teams.find(t => uid && t.ownerId === uid)?.id ?? null
        setUserTeamId(myTeamId)

        // Load all picks for all teams
        if (supabase) {
          const teamIds = leagueData.teams.map(t => t.id)
          const { data: picks, error: picksError } = await supabase
            .from('picks')
            .select('*')
            .in('team_id', teamIds)
            .order('pick_order', { ascending: true })

          if (picksError) setLoadFailed(true)
          if (picks) {
            setAllPicks(toPicks(picks, leagueData.teams))
          }
        }

        try {
          await loadTrades(myTeamId)
        } catch { setLoadFailed(true) }

        // Load settings
        try {
          const s = await LeagueService.getLeagueSettings(leagueId)
          setSettings(s)
        } catch { setLoadFailed(true) }

        // Check commissioner
        if (uid) {
          try {
            const isCom = await LeagueService.isLeagueCommissioner(leagueId, uid)
            setIsCommissioner(isCom)
          } catch { /* ignore */ }
        }
      } catch (err) {
        log.error('Failed to load trades page:', err)
        setLoadFailed(true)
      } finally {
        setIsLoading(false)
      }
    }

    load()
  }, [leagueId, user?.id, loadTrades, leaveUnreadable])

  /** Rosters and points of every team as they are now. An older answer never replaces a newer one. */
  const rosterSeq = useRef(0)
  const reloadRosters = useCallback(async () => {
    const seq = ++rosterSeq.current
    const fresh = await LeagueService.getLeague(leagueId)
    if (!fresh || !supabase) throw new Error('Could not check the latest rosters. Try again.')
    const { data, error } = await supabase
      .from('picks')
      .select('*')
      .in('team_id', fresh.teams.map(t => t.id))
      .order('pick_order', { ascending: true })
    if (error) throw new Error('Could not check the latest rosters. Try again.')
    const picks = toPicks(data, fresh.teams)
    if (seq === rosterSeq.current) {
      setLeague(fresh)
      setAllPicks(picks)
    }
    return { teams: fresh.teams, picks }
  }, [leagueId])
  /** For display: a failed refresh keeps what is on screen. Sending always checks again. */
  const refreshRosters = useCallback(() => reloadRosters().then(() => {}, err => log.warn('Roster refresh failed', err)), [reloadRosters])

  /** Everything on the page as it is now, without a loader. A part that fails keeps what is on screen. */
  const [now, setNow] = useState(() => new Date())
  const refreshPage = useCallback(() => {
    setNow(new Date())
    void refreshRosters()
    loadTrades(userTeamId).catch(err => log.warn('Trade refresh failed', err))
    LeagueService.getLeagueSettings(leagueId).then(setSettings).catch(err => log.warn('Settings refresh failed', err))
  }, [leagueId, userTeamId, refreshRosters, loadTrades])

  // A nudge can be missed while the tab sleeps, so coming back to the page refreshes too.
  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') refreshPage() }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [refreshPage])

  // The Sunday lock starts and ends while the page is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])

  // Any trade or free agent claim, the cron's included
  useLeagueNudges(leagueId, user?.id, refreshPage)

  const teamColorMap = useMemo(() => {
    if (!league) return new Map<string, { bg: string; border: string; badge: string }>()
    return buildTeamColorMap(league.teams.map(t => t.id))
  }, [league])

  // Picks grouped by team
  const picksByTeam = useMemo(() => {
    const map = new Map<string, PickWithTeam[]>()
    for (const p of allPicks) {
      const existing = map.get(p.teamId) || []
      existing.push(p)
      map.set(p.teamId, existing)
    }
    return map
  }, [allPicks])

  const rules = useMemo(() => rosterRules(draftSettings), [draftSettings])
  const review = useMemo(() => readTradeReview(settings, league?.currentWeek), [settings, league?.currentWeek])
  /** A team as the offer form needs it: its points and its roster as they are now. */
  const tradeTeam = useCallback((teamId: string | null | undefined): TradeTeam => {
    const team = league?.teams.find(t => t.id === teamId)
    return { name: team?.name ?? 'Team', budgetRemaining: team?.budgetRemaining ?? null, picks: picksByTeam.get(teamId ?? '') ?? [] }
  }, [league, picksByTeam])
  const impactOf = useCallback((trade: TradeWithDetails) => {
    const teams = league?.teams ?? []
    return tradeImpact(sideOf(teams, allPicks, trade.team_a_id, trade.team_a_gives), sideOf(teams, allPicks, trade.team_b_id, trade.team_b_gives), rules)
  }, [league, allPicks, rules])
  /** Checks an offer against rosters read now, not the ones on screen: another coach may have moved since. Throws the reason. */
  const assertStillFits = useCallback(async (teamA: string, givesA: string[], teamB: string, givesB: string[]) => {
    const { teams, picks } = await reloadRosters()
    const impact = tradeImpact(sideOf(teams, picks, teamA, givesA), sideOf(teams, picks, teamB, givesB), rules)
    if (!impact.valid) throw new Error([...impact.a.errors, ...impact.b.errors][0] ?? 'Choose Pokémon from both teams.')
  }, [reloadRosters, rules])

  // Trade categorization
  const pendingIncoming = useMemo(() =>
    trades.filter(t => t.status === 'proposed' && t.team_b_id === userTeamId),
    [trades, userTeamId]
  )

  const pendingOutgoing = useMemo(() =>
    trades.filter(t => t.status === 'proposed' && t.team_a_id === userTeamId),
    [trades, userTeamId]
  )

  // All pending trades visible to everyone (for hijack)
  const allPendingTrades = useMemo(() =>
    trades.filter(t => t.status === 'proposed'),
    [trades]
  )

  // Trades from other managers that user can hijack
  const hijackableTrades = useMemo(() =>
    allPendingTrades.filter(t =>
      t.team_a_id !== userTeamId && t.team_b_id !== userTeamId && userTeamId
    ),
    [allPendingTrades, userTeamId]
  )

  const pendingCommissioner = useMemo(() =>
    trades.filter(t => t.status === 'accepted' && t.commissioner_approved !== false &&
      (isCommissioner || t.team_a_id === userTeamId || t.team_b_id === userTeamId)),
    [trades, isCommissioner, userTeamId]
  )

  const completedTrades = useMemo(() =>
    trades.filter(t => ['completed', 'rejected', 'cancelled', 'countered'].includes(t.status)),
    [trades]
  )

  const timeZone = leagueTimeZone(settings, draftSettings)

  // Trade deadline check (weekly Sunday in the league zone + season deadline + admin override)
  const tradeEligibility = useMemo(() => {
    if (!league) return { allowed: false, reason: 'Loading...' }
    return leagueTradeWindow({ settings, currentWeek: league.currentWeek }, draftSettings, isCommissioner, now)
  }, [settings, draftSettings, league, isCommissioner, now])
  /** Why no offer can be sent or accepted now. Declining and cancelling always work. */
  const closed = !tradeEligibility.allowed && (tradeEligibility.reason ?? 'Trades are closed.')

  const tradeDeadlineDisplay = useMemo(() => {
    if (settings.weeklyTradeDeadline !== false) return formatTradeDeadline(now, timeZone)
    return null
  }, [settings.weeklyTradeDeadline, timeZone, now])

  const canPropose = userTeamId && tradeEligibility.allowed

  const handleProposeTrade = async (sent: OfferDraft) => {
    if (!canPropose || !selectableWeek || !userTeamId || !selectedOpponent) return
    setIsSubmitting(true)
    try {
      await assertStillFits(userTeamId, sent.gives, selectedOpponent, sent.wants)
      await TradeService.proposeTrade(leagueId, userTeamId, selectedOpponent, sent.gives, sent.wants, userTeamId, tradeWeek, withReminder(sent.notes, sent.minutes))
      setSelectedTab('pending')
      notify.success('Week ' + tradeWeek + ' offer sent', tradeEffectCopy({ week: tradeWeek, currentWeek, ...review }))
      setOffer(EMPTY_OFFER)
      setSelectedOpponent('')
      await refreshAll()
    } catch (err) {
      log.error('Failed to propose trade:', err)
      notify.error('Trade Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const refreshAll = useCallback(() => loadTrades(userTeamId), [loadTrades, userTeamId])

  const handleRespondToTrade = useCallback(async (tradeId: string, accepted: boolean) => {
    try {
      const trade = trades.find(t => t.id === tradeId)
      if (accepted && trade) await assertStillFits(trade.team_a_id, trade.team_a_gives, trade.team_b_id, trade.team_b_gives)
      const latest = accepted ? await LeagueService.getLeagueSettings(leagueId) : settings
      setSettings(latest)
      const rule = readTradeReview(latest)
      await TradeService.respondToTrade(tradeId, accepted, needsReview(rule))
      notify.success(!accepted ? 'Trade declined'
        : rule.requireApproval ? 'Accepted · awaiting commissioner'
        : rule.vetoHours ? `Accepted · completes in ${rule.vetoHours} hours unless vetoed`
        : 'Trade completed')
      if (accepted && !needsReview(rule)) await refreshRosters()
      await refreshAll()
    } catch (err) {
      log.error('Failed to respond to trade:', err)
      notify.error('Error', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }, [leagueId, settings, trades, assertStillFits, refreshRosters, refreshAll])

  const handleCancelTrade = useCallback(async (tradeId: string) => {
    try {
      await TradeService.cancelTrade(tradeId)
      notify.success('Trade Cancelled')
      await refreshAll()
    } catch (err) {
      log.error('Failed to cancel trade:', err)
      notify.error('Error', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }, [refreshAll])

  const handleCommissionerApprove = useCallback(async (tradeId: string, approved: boolean) => {
    if (!userId) return
    try {
      await TradeService.approveTrade(tradeId, userId, approved)
      notify.success(approved ? 'Trade Approved & Executed!' : 'Trade Vetoed')
      if (approved) await refreshRosters()
      await refreshAll()
    } catch (err) {
      log.error('Failed to approve trade:', err)
      notify.error('Error', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }, [userId, refreshRosters, refreshAll])

  /**
   * The veto window ended. The cron or the other coach may have completed it first, or the league's rules changed
   * since this page loaded, so refresh either way. Nobody asked for an `auto` attempt, so its refusal is not an error.
   */
  const handleCompleteTrade = useCallback(async (tradeId: string, auto = false) => {
    try {
      await TradeService.executeTrade(tradeId)
      notify.success('Trade completed')
    } catch (err) {
      const now = await TradeService.getLeagueTrades(leagueId).catch(() => [])
      if (now.find(t => t.id === tradeId)?.status !== 'completed') {
        log.warn('Trade not completed:', err)
        if (!auto) notify.error('Trade not completed', friendlyError(err, 'Something went wrong. Please try again.'))
      }
    }
    refreshPage()
  }, [leagueId, refreshPage])

  // A counter starts from the offer on the table, seen from my side.
  const handleStartCounter = (trade: TradeWithDetails) => {
    setCounteringTradeId(trade.id)
    setCounterOffer({ ...EMPTY_OFFER, gives: trade.team_b_gives, wants: trade.team_a_gives })
  }

  const handleSubmitCounter = async (sent: OfferDraft) => {
    const original = trades.find(t => t.id === counteringTradeId)
    if (!original || !userTeamId) return
    setIsSubmitting(true)
    try {
      await assertStillFits(userTeamId, sent.gives, original.team_a_id, sent.wants)
      await TradeService.counterTrade(original.id, userTeamId, original.team_a_id, sent.gives, sent.wants, userTeamId, original.week_number, withReminder(sent.notes, sent.minutes))
      notify.success('Counter-Offer Sent!', 'The other team will review your counter.')
      setCounteringTradeId(null)
      await refreshAll()
    } catch (err) {
      log.error('Failed to counter trade:', err)
      notify.error('Counter Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  // A competing offer goes to one of the two teams, by default the one that received the original.
  const handleStartHijack = (trade: TradeWithDetails) => {
    setHijackingTradeId(trade.id)
    setHijackTargetTeamId(trade.team_b_id)
    setHijackOffer(EMPTY_OFFER)
    setSelectedTab('pending')
  }

  const handleSubmitHijack = async (sent: OfferDraft) => {
    if (!hijackingTradeId || !userTeamId || !hijackTargetTeamId) return
    setIsSubmitting(true)
    try {
      await assertStillFits(userTeamId, sent.gives, hijackTargetTeamId, sent.wants)
      await TradeService.hijackTrade(hijackingTradeId, userTeamId, sent.gives, sent.wants, hijackTargetTeamId, userTeamId,
        trades.find(t => t.id === hijackingTradeId)?.week_number ?? currentWeek, withReminder(sent.notes, sent.minutes))
      notify.success('Competing Offer Sent!', 'Your trade offer is now on the table.')
      setHijackingTradeId(null)
      await refreshAll()
    } catch (err) {
      log.error('Failed to hijack trade:', err)
      notify.error('Hijack Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  // Helper to resolve pick IDs to pokemon names
  const getPickName = useCallback((pickId: string) => {
    const pick = allPicks.find(p => p.id === pickId)
    return pick?.pokemonName || 'Unknown'
  }, [allPicks])

  const getPickPokemonId = useCallback((pickId: string) => {
    const pick = allPicks.find(p => p.id === pickId)
    return pick?.pokemonId || ''
  }, [allPicks])

  if (isLoading) return <LoadingScreen title="Loading Trade Center..." description="Fetching trade data." />
  if (loadFailed) return <>
    <h1 className="sr-only">Trades</h1>
    <LeagueLoadError
      leagueId={leagueId}
      message="Could not load trades."
      retry={() => window.location.reload()}
    />
  </>
  if (!league) return null

  const pendingCount = pendingIncoming.length + pendingOutgoing.length + pendingCommissioner.length
  const weekTrades = trades.filter(t => t.week_number === tradeWeek)
  const weeks = Array.from({ length: seasonWeeks }, (_, i) => i + 1)
  const enableReview = async () => {
    if (!isCommissioner || savingReview) return
    setSavingReview(true)
    try {
      await LeagueService.updateLeagueSettings(leagueId, { requireCommissionerApproval: true })
      const verified = await LeagueService.getLeagueSettings(leagueId)
      if (!verified.requireCommissionerApproval) throw new Error('Review setting was not saved')
      setSettings(verified)
      notify.success('Commissioner approval enabled')
    } catch {
      notify.error('Could not enable commissioner approval. Reload and try again.')
    } finally {
      setSavingReview(false)
    }
  }

  const weekPending = weekTrades.filter(t => t.status === 'proposed' || (t.status === 'accepted' && t.commissioner_approved !== false)).length
  const cardProps = { getPickName, getPickPokemonId, teamColorMap, timeZone, review, viewerTeamId: userTeamId, now }
  const panelButton = (panel: 'week' | 'rules', label: string) => (
    <button type="button" aria-expanded={openPanel === panel} aria-controls={openPanel === panel ? `trade-panel-${panel}` : undefined} onClick={() => setOpenPanel(openPanel === panel ? null : panel)}
      className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-semibold hover:bg-muted">
      {label}<ChevronDown className={cn('h-4 w-4 transition-transform', openPanel === panel && 'rotate-180')} aria-hidden="true" />
    </button>
  )

  const pickNames = (ids: string[]) => ids.map(id => {
    const pick = allPicks.find(p => p.id === id)
    return pick ? formatPokemonName(pick.pokemonName) : 'a Pokémon that left the roster'
  }).join(', ')
  const counterTrade = trades.find(t => t.id === counteringTradeId && t.status === 'proposed')

  return (
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      <LeagueNav
        settings={league?.settings}
        leagueName={league?.name || 'Trade Center'}
        currentWeek={league?.currentWeek}
        totalWeeks={league?.totalWeeks}
        teamCount={league?.teams?.length}
        isCommissioner={isCommissioner}
        myTeamId={userTeamId}
      />
      <div className="page-wide">
        <section aria-label="Trade week" className="mb-4 rounded-xl border bg-card px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-2">
            <select id="trade-week" name="trade-week" aria-label="Trade week" value={tradeWeek} onChange={e => setWeekChoice(Number(e.target.value))}
              className="min-h-11 rounded-lg border bg-background px-2 text-sm font-semibold">
              {weeks.map(w => <option key={w} value={w}>Week {w}</option>)}
            </select>
            {panelButton('week', `${weekPending} pending`)}
            <div className="ml-auto">{panelButton('rules', 'Trade rules')}</div>
          </div>
          {openPanel === 'week' && (
            <div id="trade-panel-week" className="space-y-2 py-2">
              {weekTrades.length === 0 && <p className="text-sm">No offers submitted for Week {tradeWeek}.</p>}
              {weekTrades.map(t => <TradeCard key={t.id} trade={t} {...cardProps} />)}
            </div>
          )}
          {openPanel === 'rules' && (
            <div id="trade-panel-rules" className="space-y-2 py-2 text-sm text-muted-foreground">
              <p>{settings.requireCommissionerApproval
                ? 'Both teams must agree. The commissioner then approves or vetoes the trade.'
                : review.vetoHours
                  ? `Both teams must agree. The commissioner then has ${review.vetoHours} hours to veto; after that the trade completes.`
                  : 'Trades complete when the receiving team accepts.'} Pending and history include all weeks.</p>
              {tradeDeadlineDisplay && <p>{tradeDeadlineDisplay}</p>}
              {isCommissioner && !settings.requireCommissionerApproval && <Button variant="outline" disabled={savingReview} onClick={enableReview}>
                Require commissioner approval
              </Button>}
            </div>
          )}
        </section>
        {closed && <p role="status" className="text-sm text-destructive mb-3">{closed}</p>}
        {tradeDeadlineDisplay && tradeEligibility.allowed && zoned(now, timeZone).day === 6 && (
          <p className="text-sm text-muted-foreground mb-3">{tradeDeadlineDisplay}</p>
        )}

        <Tabs value={selectedTab === 'propose' && !canPropose ? 'activity' : selectedTab ?? (pendingCount > 0 ? 'pending' : 'activity')} onValueChange={setSelectedTab} className="space-y-4">
          <TabsList className="h-auto w-full sm:w-fit max-sm:[&>button]:min-h-11 max-sm:[&>button]:px-1 max-sm:[&>button]:flex-auto">
            <TabsTrigger value="activity" className="flex-1 px-2 sm:px-3">
              <Activity className="hidden sm:block h-4 w-4 mr-1" />
              Activity
            </TabsTrigger>
            {canPropose && (
              <TabsTrigger value="propose" className="flex-1 px-2 sm:px-3">
                <Send className="hidden sm:block h-4 w-4 mr-1" />
                Propose
              </TabsTrigger>
            )}
            <TabsTrigger value="pending" className="flex-1 relative px-2 sm:px-3">
              <Inbox className="hidden sm:block h-4 w-4 mr-1" />
              Pending
              {pendingCount > 0 && (
                <Badge variant="destructive" className="ml-1 h-5 min-w-[20px] text-[10px] px-1">
                  {pendingCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="history" className="flex-1 px-2 sm:px-3">
              <History className="hidden sm:block h-4 w-4 mr-1" />
              History
            </TabsTrigger>
          </TabsList>

          {/* ============ ACTIVITY TAB (visible to all) ============ */}
          <TabsContent value="activity" className="space-y-4">
            {activityFeed.length === 0 ? (
              <div className="text-center py-8 text-sm text-muted-foreground">
                <p>No roster moves yet.</p>
                {canPropose && <Button className="mt-4 min-h-11" onClick={() => setSelectedTab('propose')}>Propose a trade</Button>}
              </div>
            ) : (
              <div className="space-y-1">
                {activityFeed.map(item => (
                  <ActivityRow
                    key={item.id}
                    item={item}
                    teamColorMap={teamColorMap}
                  />
                ))}
              </div>
            )}

            {/* Open trades visible to all */}
            {allPendingTrades.length > 0 && (
              <div>
                <h2 className="text-sm font-medium text-muted-foreground mb-2">Open trades</h2>
                <div className="space-y-3">
                  {allPendingTrades.map(trade => (
                    <TradeCard
                      key={trade.id}
                      trade={trade}
                      {...cardProps}
                      actions={
                        hijackableTrades.some(h => h.id === trade.id) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!closed}
                            onClick={() => handleStartHijack(trade)}
                            className="text-amber-700 dark:text-amber-400 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/20"
                          >
                            <Swords className="h-4 w-4 mr-1" />
                            Compete
                          </Button>
                        ) : undefined
                      }
                    />
                  ))}
                </div>
              </div>
            )}
          </TabsContent>

          {/* ============ PROPOSE TRADE TAB ============ */}
          {canPropose && (
            <TabsContent value="propose" className="space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Propose a trade · Week {tradeWeek}</CardTitle>
                  <CardDescription>{tradeEffectCopy({ week: tradeWeek, currentWeek, ...review })}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label htmlFor="trade-team" className="text-sm font-medium mb-2 block">Trade with</label>
                    <select
                      id="trade-team" name="trade-team" value={selectedOpponent}
                      onChange={e => {
                        setSelectedOpponent(e.target.value)
                        setOffer(prev => ({ ...prev, wants: [] }))
                      }}
                      className="min-h-11 w-full px-3 border rounded-md bg-background text-base sm:text-sm"
                    >
                      <option value="">Select a team...</option>
                      {league.teams
                        .filter(t => t.id !== userTeamId)
                        .map(t => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))
                      }
                    </select>
                  </div>

                  {selectedOpponent && (
                    <TradeBuilder
                      me={tradeTeam(userTeamId)}
                      them={tradeTeam(selectedOpponent)}
                      rules={rules}
                      offer={offer}
                      onChange={setOffer}
                      onSubmit={handleProposeTrade}
                      submitLabel="Send proposal"
                      busy={isSubmitting}
                      blocked={!selectableWeek && 'Choose the current week or a future week within the trading window above.'}
                    />
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {/* ============ PENDING TAB ============ */}
          <TabsContent value="pending" className="space-y-4">
            {/* Incoming trades */}
            {pendingIncoming.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-medium flex items-center gap-2">
                  <Inbox className="h-4 w-4" />
                  Incoming trades
                </h2>
                {pendingIncoming.map(trade => {
                  const impact = impactOf(trade)
                  return (
                    <TradeCard
                      key={trade.id}
                      trade={trade}
                      {...cardProps}
                      actions={
                        <div className="space-y-2">
                          <TradeCheck you={impact.b} them={impact.a} theirName={trade.teamAName ?? 'Them'} maxRoster={rules.maxRoster} />
                          <p className="text-xs text-muted-foreground">{closed ? 'You can still decline. Accepting and countering are closed now.' : impact.valid
                            ? tradeEffectCopy({ week: trade.week_number, currentWeek, ...review, accepting: true })
                            : 'This offer no longer fits both teams. Counter or decline it.'}</p>
                          <div className="grid grid-cols-3 gap-2 sm:flex">
                            <Button className="min-h-11" disabled={!impact.valid || !!closed} onClick={() => setAccepting(trade)}>
                              <CheckCircle className="h-4 w-4 mr-1" />
                              Accept
                            </Button>
                            <Button variant="outline" className="min-h-11" disabled={!!closed} onClick={() => handleStartCounter(trade)}>
                              <Repeat className="h-4 w-4 mr-1" />
                              Counter
                            </Button>
                            <Button variant="outline" className="min-h-11" onClick={() => handleRespondToTrade(trade.id, false)}>
                              <XCircle className="h-4 w-4 mr-1" />
                              Decline
                            </Button>
                          </div>
                        </div>
                      }
                    />
                  )
                })}
              </div>
            )}

            <AlertDialog open={!!accepting} onOpenChange={open => !open && setAccepting(null)}>
              {accepting && (
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Accept this trade?</AlertDialogTitle>
                    <AlertDialogDescription>
                      You give {pickNames(accepting.team_b_gives)}. You get {pickNames(accepting.team_a_gives)} from {accepting.teamAName ?? 'the other team'}.{' '}
                      {tradeEffectCopy({ week: accepting.week_number, currentWeek, ...review, accepting: true })}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Not yet</AlertDialogCancel>
                    <AlertDialogAction onClick={() => handleRespondToTrade(accepting.id, true)}>Accept trade</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              )}
            </AlertDialog>

            {/* Counter-offer form */}
            {counterTrade && (
              <Reveal key={counterTrade.id} label="Counter-offer">
              <Card className="border-blue-500">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Repeat className="h-4 w-4 text-blue-600" />
                    Counter-Offer to {counterTrade.teamAName}
                  </CardTitle>
                  <CardDescription>This starts from their offer. Sending it replaces that offer.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <TradeBuilder
                    me={tradeTeam(userTeamId)}
                    them={tradeTeam(counterTrade.team_a_id)}
                    rules={rules}
                    offer={counterOffer}
                    onChange={setCounterOffer}
                    onSubmit={handleSubmitCounter}
                    submitLabel="Send counter-offer"
                    blocked={closed}
                    busy={isSubmitting}
                    onCancel={() => setCounteringTradeId(null)}
                  />
                </CardContent>
              </Card>
              </Reveal>
            )}

            {/* Hijack form */}
            {hijackingTradeId && (
              <Reveal key={hijackingTradeId} label="Competing offer">
              <Card className="border-amber-500">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Swords className="h-4 w-4 text-amber-600" />
                    Competing Offer
                  </CardTitle>
                  <CardDescription>Propose a better deal to one of the teams</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Target team selector */}
                  <div>
                    <label htmlFor="hijack-team" className="text-sm font-medium mb-2 block">Make offer to:</label>
                    <select
                      id="hijack-team"
                      name="hijack-team"
                      value={hijackTargetTeamId || ''}
                      onChange={e => {
                        setHijackTargetTeamId(e.target.value)
                        setHijackOffer(prev => ({ ...prev, wants: [] }))
                      }}
                      className="w-full px-3 py-2 border rounded-md bg-background text-sm"
                    >
                      {(() => {
                        const origTrade = trades.find(t => t.id === hijackingTradeId)
                        if (!origTrade) return null
                        return [
                          <option key={origTrade.team_a_id} value={origTrade.team_a_id}>
                            {origTrade.teamAName}
                          </option>,
                          <option key={origTrade.team_b_id} value={origTrade.team_b_id}>
                            {origTrade.teamBName}
                          </option>,
                        ]
                      })()}
                    </select>
                  </div>

                  <TradeBuilder
                    me={tradeTeam(userTeamId)}
                    them={tradeTeam(hijackTargetTeamId)}
                    rules={rules}
                    offer={hijackOffer}
                    onChange={setHijackOffer}
                    onSubmit={handleSubmitHijack}
                    submitLabel="Send competing offer"
                    blocked={closed}
                    busy={isSubmitting}
                    onCancel={() => setHijackingTradeId(null)}
                  />
                </CardContent>
              </Card>
              </Reveal>
            )}

            {/* Outgoing trades */}
            {pendingOutgoing.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-medium flex items-center gap-2">
                  <Send className="h-4 w-4" />
                  Outgoing trades
                </h2>
                {pendingOutgoing.map(trade => (
                  <TradeCard
                    key={trade.id}
                    trade={trade}
                    {...cardProps}
                    actions={
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCancelTrade(trade.id)}
                      >
                        Cancel
                      </Button>
                    }
                  />
                ))}
              </div>
            )}

            {/* Commissioner approval */}
            {pendingCommissioner.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-medium flex items-center gap-2">
                  <Shield className="h-4 w-4" />
                  Agreed, awaiting commissioner
                </h2>
                {pendingCommissioner.map(trade => (
                  <TradeCard
                    key={trade.id}
                    trade={trade}
                    {...cardProps}
                    actions={
                      <TradeReviewStatus
                        trade={trade}
                        review={review}
                        canComplete={isCommissioner || trade.team_a_id === userTeamId || trade.team_b_id === userTeamId}
                        isCommissioner={isCommissioner}
                        onDue={handleCompleteTrade}
                        onDecide={handleCommissionerApprove}
                      />
                    }
                  />
                ))}
              </div>
            )}

            {pendingCount === 0 && !hijackingTradeId && (
              <div className="text-center py-8 text-sm text-muted-foreground">
                <Inbox className="h-8 w-8 mx-auto mb-2 opacity-50" />
                No pending trades
              </div>
            )}
          </TabsContent>

          {/* ============ HISTORY TAB ============ */}
          <TabsContent value="history" className="space-y-3">
            {completedTrades.length === 0 ? (
              <div className="text-center py-8 text-sm text-muted-foreground">
                <History className="h-8 w-8 mx-auto mb-2 opacity-50" />
                No trade history yet
              </div>
            ) : (
              <TradeTimeline trades={completedTrades} nameOf={id => allPicks.find(p => p.id === id)?.pokemonName} />
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

// ============================================
// Sub-components
// ============================================

/** Who has to act next, or how the trade ended. */
function tradeStatus(trade: TradeWithDetails, review: TradeReview, viewerTeamId: string | null, now: number): string {
  if (trade.status === 'proposed') return trade.team_b_id === viewerTeamId ? 'Awaiting your response' : `Awaiting ${trade.teamBName ?? 'the other team'}`
  const state = reviewState(trade, review, now)
  if (state?.kind === 'approval') return 'Awaiting commissioner'
  if (state?.kind === 'window') return `Awaiting commissioner · ${countdown(state.endsAt - now)} left`
  return state ? 'Completing' : tradeOutcome(trade).label
}

function TradeCard({ trade, getPickName, getPickPokemonId, teamColorMap, timeZone, review, viewerTeamId, now, actions }: {
  trade: TradeWithDetails
  getPickName: (id: string) => string
  getPickPokemonId: (id: string) => string
  teamColorMap: Map<string, { bg: string; border: string; badge: string }>
  timeZone: string
  review: TradeReview
  viewerTeamId: string | null
  now: Date
  actions?: React.ReactNode
}) {
  const statusColor = {
    proposed: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300',
    accepted: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
    completed: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
    rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    cancelled: 'bg-gray-100 text-gray-800 dark:bg-gray-900/40 dark:text-gray-300',
    countered: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
  }[trade.status] || ''

  const due = trade.status === 'proposed' ? offerDueAt(trade) : null
  const message = stripReminder(trade.notes).replace(/^\[(Counter|Hijack|Competing offer|Counter-offer)\]\s?/, '')
  const isCounter = trade.notes?.startsWith('[Counter')
  const isHijack = trade.notes?.startsWith('[Hijack]') || trade.notes?.startsWith('[Competing')
  const side = (teamId: string, name: string | undefined, picks: string[]) => (
    <div className="min-w-0">
      <p className="mb-1 break-words text-xs text-muted-foreground">
        <span className={`rounded px-1.5 font-medium ${teamColorMap.get(teamId)?.badge || ''}`}>{name || 'Team'}</span> sends
      </p>
      <div className="space-y-1">
        {(picks || []).map(pickId => (
          <PokemonMiniRow key={pickId} pokemonId={getPickPokemonId(pickId)} pokemonName={getPickName(pickId)} />
        ))}
      </div>
    </div>
  )

  return (
    <Card>
      <CardContent className="space-y-2 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className={`rounded-full px-2 py-0.5 font-medium ${statusColor}`}>{tradeStatus(trade, review, viewerTeamId, now.getTime())}</span>
          {isCounter && <Badge variant="outline" className="text-[10px] border-blue-300 text-blue-700 dark:text-blue-300">Counter</Badge>}
          {isHijack && <Badge variant="outline" className="text-[10px] border-amber-300 text-amber-700 dark:text-amber-300">Competing</Badge>}
          <span>Week {trade.week_number}</span>
          {trade.proposed_at && <time dateTime={trade.proposed_at}>{formatLeagueTime(trade.proposed_at, timeZone)}</time>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {side(trade.team_a_id, trade.teamAName, trade.team_a_gives)}
          {side(trade.team_b_id, trade.teamBName, trade.team_b_gives)}
        </div>
        {due !== null && <OfferClock due={due} timeZone={timeZone} />}
        {message && <p className="break-words text-xs italic text-muted-foreground">&ldquo;{message}&rdquo;</p>}
        {actions && <div className="border-t pt-2">{actions}</div>}
      </CardContent>
    </Card>
  )
}

function PokemonMiniRow({ pokemonId, pokemonName }: { pokemonId: string; pokemonName: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <PokemonSprite
        pokemonId={pokemonId}
        pokemonName={pokemonName}
        className="w-6 h-6 object-contain"
      />
      <span className="text-xs">{formatPokemonName(pokemonName)}</span>
    </div>
  )
}

function ActivityRow({ item, teamColorMap }: {
  item: LeagueActivityItem
  teamColorMap: Map<string, { bg: string; border: string; badge: string }>
}) {
  const colorsA = item.teamAId ? teamColorMap.get(item.teamAId) : undefined
  const colorsB = item.teamBId ? teamColorMap.get(item.teamBId) : undefined

  const iconMap: Record<string, { icon: React.ReactNode; color: string }> = {
    trade_proposed: { icon: <Send className="h-3.5 w-3.5" />, color: 'text-yellow-600' },
    trade_accepted: { icon: <CheckCircle className="h-3.5 w-3.5" />, color: 'text-blue-600' },
    trade_rejected: { icon: <XCircle className="h-3.5 w-3.5" />, color: 'text-red-600' },
    trade_completed: { icon: <ArrowLeftRight className="h-3.5 w-3.5" />, color: 'text-green-600' },
    trade_cancelled: { icon: <XCircle className="h-3.5 w-3.5" />, color: 'text-gray-500' },
    trade_countered: { icon: <Repeat className="h-3.5 w-3.5" />, color: 'text-blue-500' },
    trade_hijacked: { icon: <Swords className="h-3.5 w-3.5" />, color: 'text-amber-500' },
    waiver_claim: { icon: <UserPlus className="h-3.5 w-3.5" />, color: 'text-purple-600' },
  }

  const { icon, color } = iconMap[item.type] || { icon: <Activity className="h-3.5 w-3.5" />, color: 'text-muted-foreground' }

  const labelMap: Record<string, string> = {
    trade_proposed: 'proposed a trade with',
    trade_accepted: 'accepted trade with',
    trade_rejected: 'rejected trade from',
    trade_completed: 'completed trade with',
    trade_cancelled: 'cancelled trade with',
    trade_countered: 'countered trade from',
    trade_hijacked: 'made competing offer to',
    waiver_claim: 'claimed free agent',
  }

  const timeAgo = getTimeAgo(item.timestamp)

  return (
    <div className="flex items-start gap-3 py-2 px-3 rounded-md hover:bg-muted/30 transition-colors">
      <div className={`mt-0.5 ${color}`}>{icon}</div>
      <div className="flex-1 min-w-0">
        <p className="text-sm">
          <span className={`font-medium px-1 rounded ${colorsA?.badge || ''}`}>
            {item.teamAName}
          </span>
          {' '}
          <span className="text-muted-foreground">{labelMap[item.type] || item.type}</span>
          {' '}
          {item.type === 'waiver_claim' ? (
            <span className="font-medium">{formatPokemonName(item.pokemonNames?.[0] ?? '')}</span>
          ) : (
            <span className={`font-medium px-1 rounded ${colorsB?.badge || ''}`}>
              {item.teamBName}
            </span>
          )}
        </p>
        {item.notes && !item.notes.startsWith('[') && (
          <p className="text-xs text-muted-foreground italic truncate">{stripReminder(item.notes)}</p>
        )}
      </div>
      <span className="text-[10px] text-muted-foreground whitespace-nowrap">{timeAgo}</span>
    </div>
  )
}

function getTimeAgo(timestamp: string): string {
  const now = Date.now()
  const then = new Date(timestamp).getTime()
  const diff = now - then
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}
