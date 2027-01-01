'use client'

import { friendlyError } from '@/lib/friendly-error'
import { useState, useEffect, useMemo, useDeferredValue, useCallback, useRef } from 'react'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Reveal } from '@/components/ui/reveal'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LeagueService } from '@/lib/league-service'
import { WaiverService } from '@/lib/waiver-service'
import { usePokemonListByFormat } from '@/hooks/usePokemon'
import { useFormePricedPool } from '@/hooks/useFormePricedPool'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { usePrepData } from '@/hooks/usePrepData'
import { filterByNeeds, needsMet, needsMovepools, parseNeeds } from '@/lib/free-agent-needs'
import { getPrepRules } from '@/lib/prep/format-rules'
import { useLeagueNudges } from '@/components/league/trades/useLeagueNudges'
import { PendingClaims } from '@/components/league/waivers/PendingClaims'
import { WaiverOrder } from '@/components/league/waivers/WaiverOrder'
import { leagueTimeZone } from '@/lib/trade-deadline'
import { readStandingsTiebreak, type StandingsTiebreak } from '@/lib/league-standings'
import { priceCapsError, rosterRules, tierError, tierOf } from '@/lib/trade-rules'
import { canDrop, claimBudget, NO_PRICE, nextWaiverRun, savedAllowlist, type PriorityRow, type WaiverRun } from '@/lib/waiver-rules'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Search, UserPlus, History, Coins, Lock, X } from 'lucide-react'
import { LeagueNav } from '@/components/league/LeagueNav'
import type { League, Team, Pick, WaiverClaim } from '@/types'
import type { Pokemon } from '@/types'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { buildTeamColorMap } from '@/utils/team-colors'
import { formatPokemonName, getTypeTextColor, TYPE_COLORS } from '@/utils/pokemon'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useLeaveUnreadableLeague } from '@/hooks/useLeaveUnreadableLeague'
import { UserSessionService } from '@/lib/user-session'
import { notify } from '@/lib/notifications'
import { createLogger } from '@/lib/logger'

const log = createLogger('FreeAgentsPage')

export default function FreeAgentsPage() {
  const params = useParams()
  const router = useRouter()
  const leaveUnreadable = useLeaveUnreadableLeague()
  const leagueId = params.id as string
  const { user } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [formatId, setFormatId] = useState<string | undefined>(undefined)
  // The pool comes from the league's draft; a deleted draft is hidden from clients.
  const [draftMissing, setDraftMissing] = useState(false)
  const [customFormatId, setCustomFormatId] = useState<string | undefined>(undefined)
  const [draftedIds, setDraftedIds] = useState<Set<string>>(new Set())
  const [userTeamId, setUserTeamId] = useState<string | null>(null)
  const [userTeamPicks, setUserTeamPicks] = useState<Pick[]>([])
  const [userBudget, setUserBudget] = useState(0)
  const [claimsUsed, setClaimsUsed] = useState(0)
  const [maxClaims, setMaxClaims] = useState(3)
  const [waiverHistory, setWaiverHistory] = useState<WaiverClaim[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedPokemon, setSelectedPokemon] = useState<Pokemon | null>(null)
  const [dropPickId, setDropPickId] = useState<string | null>(null)
  const [isClaiming, setIsClaiming] = useState(false)
  const [isLocked, setIsLocked] = useState(false)
  const [lockReason, setLockReason] = useState<string | null>(null)
  // Set only while the league processes claims once a week.
  const [weekly, setWeekly] = useState<{ run: WaiverRun; timeZone: string; order: PriorityRow[]; tiebreak: StandingsTiebreak } | null>(null)
  const [claimsOff, setClaimsOff] = useState(false)
  // What the draft charges per Pokemon id; null in a custom pool, or while it is not known.
  const [prices, setPrices] = useState<Record<string, number> | null>(null)
  // Why no price can be worked out for this draft: then no claim is possible.
  const [unpriced, setUnpriced] = useState<string | null>(null)
  const [draftSettings, setDraftSettings] = useState<unknown>(null)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const deferredSearch = useDeferredValue(searchQuery)

  // Fetch pokemon list based on format
  const { data: basePokemon, isLoading: pokemonLoading, refetch: reloadPool } = usePokemonListByFormat(
    formatId,
    customFormatId,
    !!formatId || !!customFormatId
  )
  // The draft room's pool: separately priced formes join it, and a drafted Pokemon's other formes leave it.
  const formePricing = useMemo(() => readLeagueRules(draftSettings).formePricing, [draftSettings])
  const draftedList = useMemo(() => [...draftedIds], [draftedIds])
  const { pokemon: pool, formeLocks } = useFormePricedPool(basePokemon, formePricing, customFormatId ? 'custom' : formatId, draftedList)
  // Show what a claim is charged: the format's prices can have changed since the draft saved its own.
  const allPokemon = useMemo(
    () => (prices ? pool?.map(p => (prices[p.id] === undefined || prices[p.id] === p.cost ? p : { ...p, cost: prices[p.id] })) : pool),
    [pool, prices],
  )

  /**
   * Reads everything first and then shows it at once, so an older answer never replaces a newer one.
   * `quiet` keeps the page on screen: no loader, no redirect, and a failure leaves what is there.
   */
  const loadSeq = useRef(0)
  const shownSeq = useRef(0)
  const loadData = useCallback(async (quiet = false) => {
    const seq = ++loadSeq.current
    if (!quiet) {
      setError(null)
      setIsLoading(true)
    }
    try {
      let userId = user?.id
      if (!userId) {
        try {
          const session = await UserSessionService.getOrCreateSession()
          userId = session.userId
        } catch { /* guest */ }
      }

      const leagueData = await LeagueService.getLeague(leagueId)
      if (!leagueData) {
        if (!quiet) leaveUnreadable()
        return
      }
      const team = userId ? leagueData.teams.find(t => t.ownerId === userId) : undefined

      const [draftRead, drafted, picks, used, waiverSettings, settings, history] = await Promise.all([
        supabase
          ? supabase.from('drafts').select('settings, custom_format_id, ruleset').eq('id', leagueData.draftId).maybeSingle()
          : null,
        WaiverService.getDraftedPokemonIds(leagueData.draftId),
        team ? WaiverService.getTeamPicks(team.id) : [],
        team ? WaiverService.getTeamClaimsThisSeason(team.id, leagueId) : 0,
        WaiverService.getWaiverSettings(leagueId),
        LeagueService.getLeagueSettings(leagueId),
        WaiverService.getWaiverHistory(leagueId).catch(() => null), // table might not exist yet
      ])
      if (draftRead?.error) throw new Error('Could not load the draft for this league. Try again.')
      const draft = draftRead?.data
      const draftRules = draft?.settings as Record<string, unknown> | undefined

      // Locked when: rosters locked, deadline passed, or (pre-season leagues
      // only) the first match has been played. Leagues with
      // allowInSeasonWaivers keep free agency open all season.
      const pastDeadline = !!waiverSettings.waiverDeadline &&
        Date.now() > new Date(waiverSettings.waiverDeadline).getTime()
      const seasonStarted = waiverSettings.allowInSeasonWaivers
        ? false
        : await WaiverService.hasFirstGameBeenPlayed(leagueId)

      // Only coaches can claim. A check that fails now is made again when the claim is sent.
      const priced = team && draft && !draft.custom_format_id
        ? await WaiverService.getDraftPrices(leagueData.draftId).catch(err => { log.warn('Prices did not load:', err); return null })
        : null

      let order: PriorityRow[] = []
      if (waiverSettings.run?.weekly) {
        try {
          const [ids, standings] = await Promise.all([WaiverService.getClaimOrder(leagueId), LeagueService.getStandings(leagueId)])
          order = ids.map(id => {
            const s = standings.find(x => x.teamId === id)
            return { teamId: id, name: leagueData.teams.find(t => t.id === id)?.name ?? 'Team', wins: s?.wins ?? 0, losses: s?.losses ?? 0, draws: s?.draws ?? 0 }
          })
        } catch (err) {
          log.warn('Waiver order did not load:', err)
        }
      }

      if (seq < shownSeq.current) return
      shownSeq.current = seq
      setLeague(leagueData)
      setDraftId(leagueData.draftId)
      if (draftRead) setDraftMissing(!draft)
      if (draft) {
        setDraftSettings(draftRules)
        setFormatId((draftRules?.formatId as string) || draft.ruleset || undefined)
        setCustomFormatId(draft.custom_format_id || undefined)
      }
      setDraftedIds(drafted)
      setUserTeamId(team?.id ?? null)
      setUserBudget(team?.budgetRemaining ?? 0)
      setUserTeamPicks(picks)
      setClaimsUsed(used)
      setClaimsOff(waiverSettings.enableWaivers === false)
      setPrices(priced && 'prices' in priced ? priced.prices : null)
      setUnpriced(priced && 'unavailable' in priced ? priced.unavailable : null)
      setIsLocked(waiverSettings.rosterLocked || pastDeadline || seasonStarted)
      setLockReason(
        waiverSettings.rosterLocked ? 'Rosters are currently locked by the commissioner.' :
        pastDeadline ? 'The free agency deadline has passed.' :
        seasonStarted ? 'Free agent claims are locked — a match has already been played.' :
        null
      )
      // Not from `settings`: getLeagueSettings fills in freeAgentPicksAllowed, which would hide the older key.
      setMaxClaims(waiverSettings.freeAgentPicksAllowed ?? waiverSettings.maxWaiverClaimsPerSeason ?? 3)
      setWeekly(waiverSettings.run?.weekly
        ? { run: waiverSettings.run, timeZone: leagueTimeZone(leagueData.settings, draftRules), order, tiebreak: readStandingsTiebreak(settings) }
        : null)
      if (history) setWaiverHistory(history)
    } catch (err) {
      if (quiet) {
        log.warn('Refresh failed:', err)
        return
      }
      log.error('Failed to load free agents:', err)
      setError(friendlyError(err, 'Failed to load free agents'))
    } finally {
      if (!quiet) setIsLoading(false)
    }
  }, [leagueId, user?.id, leaveUnreadable])

  useEffect(() => { loadData() }, [loadData])

  // Any trade or claim, the cron's included
  const refresh = useCallback(() => { void loadData(true) }, [loadData])
  useLeagueNudges(leagueId, user?.id, refresh)

  // A nudge can be missed while the tab sleeps, so coming back to the page reads everything again.
  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') void loadData(true) }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [loadData])

  // Filter to only available (in the draft's saved pool, undrafted, not locked by a drafted forme) Pokemon
  const availablePokemon = useMemo(() => {
    if (!allPokemon) return []
    const allowed = customFormatId ? null : savedAllowlist(draftSettings)
    return allPokemon.filter(p => !draftedIds.has(p.id) && !formeLocks[p.id] && (!allowed || allowed.has(p.id)))
  }, [allPokemon, draftedIds, formeLocks, draftSettings, customFormatId])

  // ?need= filter (links from the draft recap's "Your team's gaps").
  const needParam = useSearchParams().get('need')
  const pathname = usePathname()
  const needs = useMemo(() => parseNeeds(needParam), [needParam])
  const wantMoves = needs.some(needsMovepools)
  const { data: prepData, isLoading: movesLoading, error: movesError } = usePrepData(wantMoves && !!league, getPrepRules(formatId).dataSource)
  const setNeeds = (keys: string[]) => router.replace(keys.length ? `${pathname}?need=${keys.join(',')}` : pathname, { scroll: false })
  const neededPokemon = useMemo(() => filterByNeeds(availablePokemon, needs, prepData), [availablePokemon, needs, prepData])

  // Search filter
  const filteredPokemon = useMemo(() => {
    if (!deferredSearch.trim()) return neededPokemon
    const query = deferredSearch.toLowerCase()
    return neededPokemon.filter(p =>
      p.name.toLowerCase().includes(query) ||
      p.types.some(t => t.name.toLowerCase().includes(query))
    )
  }, [neededPokemon, deferredSearch])

  // Compute net cost and whether the swap is affordable
  const dropPick = useMemo(() => {
    if (!dropPickId) return null
    return userTeamPicks.find(p => p.id === dropPickId && (!selectedPokemon || canDrop(p, selectedPokemon.id))) || null
  }, [dropPickId, userTeamPicks, selectedPokemon])

  const netCost = selectedPokemon && dropPick
    ? selectedPokemon.cost - dropPick.cost
    : selectedPokemon?.cost ?? 0

  const swap = selectedPokemon && dropPick ? claimBudget(userBudget, selectedPokemon.cost, dropPick.cost) : null
  // Tiered drafts have no points: a swap must fit the tier's slots instead.
  const rules = useMemo(() => rosterRules(draftSettings), [draftSettings])
  const priceOf = (p: { cost: number; tierName?: string | null }) =>
    rules.usesBudget ? `${p.cost} pts` : `Tier ${tierOf(p, rules.tiers ?? [])?.name ?? '-'}`
  const afterSwap = selectedPokemon && dropPick && [...userTeamPicks.filter(p => p.id !== dropPick.id), { cost: selectedPokemon.cost }]
  const rosterProblem = afterSwap
    ? tierError('You', userTeamPicks, afterSwap, rules.tiers) ?? priceCapsError('You', userTeamPicks, afterSwap, rules.priceCaps)
    : null
  const canAffordSwap = !rules.usesBudget || !!swap?.ok
  // Someone else can take the chosen Pokemon, or another forme of it, while this card is open.
  const lockedBy = selectedPokemon ? formeLocks[selectedPokemon.id] : undefined
  const taken = !!selectedPokemon && (draftedIds.has(selectedPokemon.id) || !!lockedBy)
  const takenName = (lockedBy && allPokemon?.find(p => p.id === lockedBy)?.name) || selectedPokemon?.name || ''

  const myClaims = waiverHistory.filter(c => c.status === 'pending' && c.teamId === userTeamId)
  // A waiting claim tells rivals who I want, so only its own team sees it here.
  const pastClaims = waiverHistory.filter(c => c.status !== 'pending')

  const handleCancelClaim = async (claim: WaiverClaim) => {
    setCancellingId(claim.id)
    try {
      await WaiverService.cancelClaim(claim.id)
      notify.success('Claim cancelled')
    } catch (err) {
      notify.error('Claim not cancelled', friendlyError(err, 'Could not cancel that claim. Please try again.'))
    } finally {
      await loadData(true)
      setCancellingId(null)
    }
  }

  const handleClaim = useCallback(async () => {
    if (!selectedPokemon || !userTeamId || !draftId || !dropPickId) return
    setIsClaiming(true)

    try {
      if (weekly) {
        const drop = userTeamPicks.find(p => p.id === dropPickId)
        if (!drop) return
        await WaiverService.queueClaim(leagueId, userTeamId, selectedPokemon, { pickId: drop.id, pokemonId: drop.pokemonId, name: drop.pokemonName })
        notify.success('Claim queued', `${formatPokemonName(selectedPokemon.name)} is in your pending claims.`)
        setSelectedPokemon(null)
        setDropPickId(null)
        await loadData(true)
        return
      }
      await WaiverService.claimPokemon(
        leagueId,
        userTeamId,
        selectedPokemon.id,
        selectedPokemon.name,
        selectedPokemon.cost,
        dropPickId
      )

      notify.success('Pokemon Claimed!', `${formatPokemonName(selectedPokemon.name)} has been added to your roster.`)

      setDraftedIds(prev => new Set([...prev, selectedPokemon.id]))
      setSelectedPokemon(null)
      setDropPickId(null)
      await loadData(true)
    } catch (err) {
      log.error('Failed to claim Pokemon:', err)
      notify.error('Claim Failed', friendlyError(err, 'Could not claim that Pokemon. Please try again.'))
    } finally {
      setIsClaiming(false)
    }
  }, [selectedPokemon, userTeamId, draftId, leagueId, dropPickId, weekly, userTeamPicks, loadData])

  const teamColorMap = useMemo(() => {
    if (!league) return new Map()
    return buildTeamColorMap(league.teams.map(t => t.id))
  }, [league])

  if (isLoading) return <LoadingScreen title="Loading free agency..." description="Scanning available Pokemon." />
  if (error && !league) return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center space-y-4">
        <h1 className="font-sans font-medium tracking-normal text-destructive">{error}</h1>
        <Button onClick={() => loadData()}>Retry</Button>
      </div>
    </div>
  )
  if (!league) return null

  const noPrice = !!selectedPokemon && !!prices && prices[selectedPokemon.id] === undefined
  const canClaim = userTeamId && !claimsOff && !unpriced && claimsUsed < maxClaims && !isLocked

  return (
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      <LeagueNav
        settings={league?.settings}
        leagueName={league?.name || 'Free agency'}
        currentWeek={league?.currentWeek}
        totalWeeks={league?.totalWeeks}
        teamCount={league?.teams?.length}
        myTeamId={userTeamId}
      />
      <div className="page-wide">
        {claimsOff && (
          <p role="status" className="mb-4 flex items-center gap-2 rounded-xl border bg-card p-4 text-sm font-medium">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            The commissioner has turned off free agent claims. You can still browse who is available.
          </p>
        )}
        {unpriced && !claimsOff && (
          <p role="status" className="mb-4 flex items-center gap-2 rounded-xl border bg-card p-4 text-sm font-medium">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            Free agent claims are unavailable: {unpriced}. You can still browse who is available.
          </p>
        )}
        {/* Budget & claims summary */}
        {userTeamId && (
          <div className="flex items-center justify-between mb-4">
            <p className="text-sm text-muted-foreground">
              {availablePokemon.length} available Pokemon
            </p>
            <div className="text-right">
              {rules.usesBudget && <div className="text-sm font-medium">
                <Coins className="h-4 w-4 inline mr-1" />
                {userBudget} {userBudget === 1 ? 'pt' : 'pts'}
              </div>}
              {!claimsOff && !unpriced && <div className="text-xs text-muted-foreground">
                Claims: {claimsUsed}/{maxClaims}
              </div>}
            </div>
          </div>
        )}

        {((weekly && !claimsOff && !unpriced) || myClaims.length > 0) && (
          <div className="mb-4 space-y-4">
            {weekly && !claimsOff && !unpriced && <WaiverOrder order={weekly.order} tiebreak={weekly.tiebreak} myTeamId={userTeamId} nextRun={nextWaiverRun(weekly.run, weekly.timeZone)} timeZone={weekly.timeZone} />}
            {userTeamId && (
              <PendingClaims
                claims={myClaims}
                roster={userTeamPicks}
                budget={userBudget}
                usesBudget={rules.usesBudget}
                costOf={id => allPokemon?.find(p => p.id === id)?.cost}
                weekly={!!weekly}
                busyId={cancellingId}
                onCancel={handleCancelClaim}
              />
            )}
          </div>
        )}

        <Tabs defaultValue="browse" className="space-y-4">
          <TabsList className="w-full sm:w-fit h-auto max-sm:[&>button]:min-h-11">
            <TabsTrigger value="browse" className="flex-1">
              <Search className="h-4 w-4 mr-1" />
              Browse
            </TabsTrigger>
            <TabsTrigger value="history" className="flex-1">
              <History className="h-4 w-4 mr-1" />
              History
            </TabsTrigger>
          </TabsList>

          {/* Browse Tab */}
          <TabsContent value="browse" className="space-y-4">
            {/* Search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search by name or type..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border rounded-md bg-background text-sm"
              />
            </div>

            {needs.length > 0 && (
              <div className="space-y-1.5" data-need-filter>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">Fills:</span>
                  {needs.map(n => (
                    <button
                      key={n.key}
                      type="button"
                      onClick={() => setNeeds(needs.filter(x => x !== n).map(x => x.key))}
                      aria-label={`Remove filter: ${n.label}`}
                      className="inline-flex min-h-11 items-center gap-1 rounded-full border bg-muted px-3 text-sm font-medium hover:bg-muted/70 md:min-h-8"
                    >
                      {n.label}<X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ))}
                  <Button variant="ghost" size="sm" className="min-h-11 md:min-h-8" onClick={() => setNeeds([])}>Show all</Button>
                </div>
                {movesError && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">Moves did not load, so roles that need a move are not checked. Reload to try again.</p>}
              </div>
            )}

            {/* Claim modal */}
            {selectedPokemon && (
              <Reveal key={selectedPokemon.id} label={`Claim ${formatPokemonName(selectedPokemon.name)}`}>
              <Card className="border-blue-500 dark:border-blue-500/60">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <UserPlus className="h-4 w-4" />
                    Claim {formatPokemonName(selectedPokemon.name)}
                  </CardTitle>
                  <CardDescription>{priceOf(selectedPokemon)}{rules.usesBudget && ` | Budget: ${userBudget} pts remaining`}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-4 mb-4">
                    <PokemonSprite
                      pokemonId={selectedPokemon.id}
                      pokemonName={selectedPokemon.name}
                      className="w-16 h-16 object-contain"
                      lazy={false}
                    />
                    <div>
                      <div className="font-bold text-lg">{formatPokemonName(selectedPokemon.name)}</div>
                      <div className="flex gap-1">
                        {selectedPokemon.types.map(t => (
                          <span
                            key={t.name}
                            className="text-xs px-2 py-0.5 rounded-full capitalize"
                            style={{ backgroundColor: TYPE_COLORS[t.name] || '#68A090', color: getTypeTextColor(t.name) }}
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                      <div className="text-sm text-muted-foreground mt-1">
                        BST: {selectedPokemon.stats.total}
                      </div>
                    </div>
                  </div>

                  {/* Drop selection (required) */}
                  <div className="mb-4">
                    <label htmlFor="drop-pick" className="text-sm font-medium mb-2 block">
                      Drop a Pokemon to swap (required):
                    </label>
                    {userTeamPicks.length === 0 ? (
                      <p className="text-xs text-red-500 dark:text-red-400">No Pokemon on your roster to drop.</p>
                    ) : (
                      <>
                        <select
                          id="drop-pick"
                          value={dropPickId || ''}
                          onChange={e => setDropPickId(e.target.value || null)}
                          className="w-full min-h-11 sm:min-h-0 px-3 py-2 border rounded-md bg-background text-base sm:text-sm"
                        >
                          <option value="">Select a Pokemon to drop...</option>
                          {userTeamPicks.filter(p => canDrop(p, selectedPokemon.id)).map(pick => (
                            <option key={pick.id} value={pick.id}>
                              {formatPokemonName(pick.pokemonName)} ({priceOf(pick)})
                            </option>
                          ))}
                        </select>
                        {rosterProblem && <p role="alert" className="mt-1.5 text-sm text-destructive">{rosterProblem}</p>}
                        {dropPick && rules.usesBudget && (
                          <div className={`text-xs mt-1.5 px-2 py-1 rounded ${
                            netCost <= 0
                              ? 'text-green-700 bg-green-50 dark:text-green-400 dark:bg-green-950/40'
                              : canAffordSwap
                                ? 'text-amber-700 bg-amber-50 dark:text-amber-400 dark:bg-amber-950/40'
                                : 'text-red-700 bg-red-50 dark:text-red-400 dark:bg-red-950/40'
                          }`}>
                            {netCost === 0 && `Even swap (both ${selectedPokemon.cost} pts)`}
                            {netCost < 0 && `+${Math.abs(netCost)} pts refund (drop ${dropPick.cost} → pick up ${selectedPokemon.cost})`}
                            {netCost > 0 && canAffordSwap && `Costs ${netCost} extra pts from budget (drop ${dropPick.cost} → pick up ${selectedPokemon.cost})`}
                            {netCost > 0 && !canAffordSwap && `Can't afford: need ${netCost} pts but only have ${userBudget} pts`}
                            {swap?.ok && <span className="block font-medium">{swap.after} pts left after this swap</span>}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex gap-2">
                    <Button
                      onClick={handleClaim}
                      disabled={!canClaim || isClaiming || !dropPick || !canAffordSwap || !!rosterProblem || taken || noPrice}
                    >
                      {isClaiming ? 'Claiming...' : weekly ? 'Queue claim' : `Swap for ${formatPokemonName(selectedPokemon.name)}`}
                    </Button>
                    <Button variant="outline" onClick={() => { setSelectedPokemon(null); setDropPickId(null) }}>
                      Cancel
                    </Button>
                  </div>

                  {taken && <p role="alert" className="mt-2 text-sm text-destructive">{formatPokemonName(takenName)} was just taken. Choose another Pokémon.</p>}
                  {noPrice && !taken && canClaim && <p role="alert" className="mt-2 text-sm text-destructive">{NO_PRICE}</p>}
                  {!canClaim && (
                    <p className="text-xs text-destructive mt-2 flex items-center gap-1">
                      <Lock className="h-3 w-3" />
                      {!userTeamId ? 'You are not part of this league.' : claimsOff ? 'Free agent claims are off in this league.' : unpriced ? `Free agents cannot be claimed: ${unpriced}.` : isLocked ? (lockReason || 'Free agent claims are locked.') : `Free agent pick limit reached (${maxClaims} allowed).`}
                    </p>
                  )}
                  {!dropPickId && userTeamPicks.length > 0 && (
                    <p className="text-xs text-muted-foreground mt-2">
                      Select a Pokemon to drop — free agent claims require a like-for-like swap.
                    </p>
                  )}
                </CardContent>
              </Card>
              </Reveal>
            )}

            {/* Pokemon grid */}
            {pokemonLoading || movesLoading ? (
              <div className="text-center py-8 text-sm text-muted-foreground">Loading Pokemon data...</div>
            ) : !allPokemon?.length ? (
              // No pool is not an empty pool: it failed to load, or the draft that says which one is gone.
              <div role="alert" className="py-8 text-center text-muted-foreground">
                <p>{draftMissing
                  ? "This league's draft was deleted, so its Pokemon pool can't be loaded. Free agents are unavailable."
                  : 'The Pokemon list could not be loaded, so free agents are not shown.'}</p>
                {(formatId || customFormatId) && !draftMissing && <Button variant="outline" className="mt-3" onClick={() => void reloadPool()}>Try again</Button>}
              </div>
            ) : (
              <>
              <p className="text-xs text-muted-foreground mb-2">
                Showing {Math.min(filteredPokemon.length, 100)} of {filteredPokemon.length} available
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
                {filteredPokemon.slice(0, 100).map(pokemon => (
                  <Card
                    key={pokemon.id}
                    className={`cursor-pointer hover:bg-muted/50 transition-colors ${
                      selectedPokemon?.id === pokemon.id ? 'border-blue-500 border-2' : ''
                    }`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selectedPokemon?.id === pokemon.id}
                    onClick={() => setSelectedPokemon(pokemon)}
                    onKeyDown={e => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      setSelectedPokemon(pokemon)
                    }}
                  >
                    <CardContent className="pt-3 pb-2 px-3 text-center">
                      <PokemonSprite
                        pokemonId={pokemon.id}
                        pokemonName={pokemon.name}
                        className="w-12 h-12 mx-auto object-contain"
                      />
                      <div className="font-medium text-xs mt-1 truncate">{formatPokemonName(pokemon.name)}</div>
                      <div className="flex justify-center gap-0.5 mt-1">
                        {pokemon.types.map(t => (
                          <span
                            key={t.name}
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: TYPE_COLORS[t.name] || '#68A090' }}
                            title={t.name}
                          />
                        ))}
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-1">{priceOf(pokemon)}</div>
                      {needs.length > 0 && (
                        <div className="mt-1 text-[11px] leading-snug text-green-800 dark:text-green-400">{needsMet(pokemon, needs, prepData).map(n => n.label).join(', ')}</div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
              </>
            )}

            {filteredPokemon.length > 100 && (
              <p className="text-center text-sm text-muted-foreground">
                Showing first 100 of {filteredPokemon.length} results. Use search to narrow down.
              </p>
            )}

            {filteredPokemon.length === 0 && !pokemonLoading && !!allPokemon?.length && searchQuery && (
              <p className="text-center py-8 text-muted-foreground">No Pokemon matching &ldquo;{searchQuery}&rdquo;</p>
            )}
            {filteredPokemon.length === 0 && !pokemonLoading && !movesLoading && !!allPokemon?.length && !searchQuery && (
              <p className="text-center py-8 text-muted-foreground">
                {availablePokemon.length > 0
                  ? 'No free agent fills these needs. Remove one to see more.'
                  : 'All Pokemon have been drafted!'}
              </p>
            )}
          </TabsContent>

          {/* History Tab */}
          <TabsContent value="history" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <History className="h-5 w-5" />
                  Claim history
                </CardTitle>
              </CardHeader>
              <CardContent>
                {pastClaims.length === 0 ? (
                  <p className="text-center text-muted-foreground py-6">No claims yet.</p>
                ) : (
                  <div className="space-y-2">
                    {pastClaims.map(claim => {
                      const team = league.teams.find(t => t.id === claim.teamId)
                      const colors = teamColorMap.get(claim.teamId)
                      return (
                        <div key={claim.id} className="flex items-center justify-between p-3 border rounded-lg">
                          <div className="flex items-center gap-3">
                            <PokemonSprite
                              pokemonId={claim.claimedPokemonId}
                              pokemonName={claim.claimedPokemonName}
                              className="w-8 h-8 object-contain"
                            />
                            <div>
                              <div className="text-sm font-medium">{formatPokemonName(claim.claimedPokemonName)}</div>
                              <div className="text-xs text-muted-foreground">
                                <span className={colors?.badge ? `px-1 rounded ${colors.badge}` : ''}>
                                  {team?.name || 'Unknown'}
                                </span>
                                {claim.notes && <span className="block break-words">{claim.notes}</span>}
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                            <Badge
                              variant={
                                claim.status === 'completed' ? 'default' :
                                claim.status === 'pending' ? 'secondary' :
                                claim.status === 'rejected' ? 'destructive' : 'outline'
                              }
                            >
                              {claim.status}
                            </Badge>
                            <div className="text-xs text-muted-foreground mt-1">
                              {new Date(claim.claimedAt).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
