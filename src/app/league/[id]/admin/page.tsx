'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Reveal } from '@/components/ui/reveal'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LeagueService } from '@/lib/league-service'
import { CommissionerService, type Announcement } from '@/lib/commissioner-service'
import { TradeService, type TradeWithDetails } from '@/lib/trade-service'
import { LoadingScreen } from '@/components/ui/loading-states'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { supabase } from '@/lib/supabase'
import {
  Swords, Megaphone, Trophy, AlertTriangle,
  Check, Pin, PinOff, Trash2, Edit2, SkipForward,
  Lock, Unlock, CalendarX2, Timer, ShieldX, Settings, ListOrdered, CalendarDays
} from 'lucide-react'
import { LeagueLoadError } from '@/components/league/LeagueLoadError'
import { LeagueNav } from '@/components/league/LeagueNav'
import type { ExtendedLeagueSettings, League, Team, Standing } from '@/types'
import { useAuth } from '@/contexts/AuthContext'
import { useLeaveUnreadableLeague } from '@/hooks/useLeaveUnreadableLeague'
import { unreadableLeagueHref } from '@/lib/safe-redirect'
import { UserSessionService } from '@/lib/user-session'
import { overrideWinnerId } from '@/lib/league-schedule-view'
import { STANDINGS_TIEBREAK_OPTIONS, isPlayoffMatch, matchScore, readStandingsTiebreak, type StandingsTiebreak } from '@/lib/league-standings'
import { fixtureDate, parseScheduleImport, planScheduleReplacement } from '@/lib/league-schedule-import'
import { createLogger } from '@/lib/logger'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import { waiverDeadlineToIso, waiverDeadlineToLocalInput } from './waiver-deadline'
import { SheetsImporter } from '@/components/sheets-import/SheetsImporter'
import { TradeReviewSettings, WaiverRunSettings } from '@/components/league/MoveReviewSettings'
import { TradeReviewStatus } from '@/components/league/trades/TradeReviewStatus'
import { leagueTimeZone } from '@/lib/trade-deadline'
import { readTradeReview } from '@/lib/trade-rules'
import { LeaguePowerRulesPanel } from '@/components/league/LeaguePowerRulesPanel'

const log = createLogger('CommissionerPage')

export default function CommissionerPage() {
  const params = useParams()
  const router = useRouter()
  const leagueId = params.id as string
  const { user, loading: authLoading } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof CommissionerService.getAllMatches>>>([])
  const [standings, setStandings] = useState<(Standing & { team: Team })[]>([])
  const [pendingTrades, setPendingTrades] = useState<TradeWithDetails[]>([])
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  // Override modal state
  const [editingMatch, setEditingMatch] = useState<string | null>(null)
  const [editHomeScore, setEditHomeScore] = useState(0)
  const [editAwayScore, setEditAwayScore] = useState(0)
  const [editWinner, setEditWinner] = useState<'home' | 'away' | 'draw'>('draw')

  // Announcement form
  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [newPinned, setNewPinned] = useState(false)

  // Commissioner settings state
  const [rosterLocked, setRosterLocked] = useState(false)
  const [waiverDeadline, setWaiverDeadline] = useState('')
  const [allowInSeasonWaivers, setAllowInSeasonWaivers] = useState(false)
  const [savingRosterLock, setSavingRosterLock] = useState(false)
  const [savingWaiverDeadline, setSavingWaiverDeadline] = useState(false)
  const [savingInSeasonWaivers, setSavingInSeasonWaivers] = useState(false)
  // For the draft's night-pause time zone, which the weekly waiver run uses.
  const [draftSettings, setDraftSettings] = useState<unknown>(null)
  const [tiebreak, setTiebreak] = useState<StandingsTiebreak>('ko_diff')
  const [savingTiebreak, setSavingTiebreak] = useState(false)
  const [scheduleText, setScheduleText] = useState('')
  const [importing, setImporting] = useState(false)

  const draftId = league?.draftId
  useEffect(() => {
    if (!supabase || !draftId) return
    void supabase.from('drafts').select('settings').eq('id', draftId).maybeSingle().then(({ data }) => setDraftSettings(data?.settings ?? null))
  }, [draftId])

  const tab = useSearchParams()?.get('tab') ?? 'matches'
  const teamNameOf = useCallback(
    (id: string) => league?.teams.find(t => t.id === id)?.name ?? 'Unknown team',
    [league]
  )
  const schedulePreview = useMemo(
    () => (league && scheduleText.trim() ? parseScheduleImport(scheduleText, league.teams) : null),
    [league, scheduleText]
  )
  const schedulePlan = useMemo(
    () => schedulePreview && schedulePreview.errors.length === 0
      ? planScheduleReplacement(
          // Playoff matches are never part of an import, as in importFixedSchedule.
          matches.filter(m => !isPlayoffMatch(m.notes)).map(m => ({ id: m.id, weekNumber: m.weekNumber, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, status: m.status, scheduledDate: null })),
          schedulePreview.fixtures,
          teamNameOf
        )
      : null,
    [schedulePreview, matches, teamNameOf]
  )
  const importErrors = [...(schedulePreview?.errors ?? []), ...(schedulePlan?.errors ?? [])]

  const leaveUnreadable = useLeaveUnreadableLeague()
  const loadData = useCallback(async () => {
    try {
      const userId = user?.id
      // Only a signed-in commissioner has anything here: sign in and come back.
      if (!userId) { router.replace(unreadableLeagueHref(false)); return }

      const commCheck = await LeagueService.isLeagueCommissioner(leagueId, userId)
      setIsCommissioner(commCheck)
      if (!commCheck) { leaveUnreadable(`/league/${leagueId}`); return }

      const [leagueData, matchesData, standingsData, tradesData, announcementsData] = await Promise.all([
        LeagueService.getLeague(leagueId),
        CommissionerService.getAllMatches(leagueId),
        LeagueService.getStandings(leagueId),
        TradeService.getTradesPendingApproval(leagueId).catch((): TradeWithDetails[] => []),
        CommissionerService.getAnnouncements(leagueId).catch(() => []),
      ])

      if (!leagueData) { leaveUnreadable(); return }
      setLeague(leagueData)
      // Initialize commissioner settings from league settings
      const settings = leagueData.settings || {}
      setRosterLocked(!!settings.rosterLocked)
      setWaiverDeadline(waiverDeadlineToLocalInput(settings.waiverDeadline as string | undefined))
      setAllowInSeasonWaivers(!!settings.allowInSeasonWaivers)
      setTiebreak(readStandingsTiebreak(settings))
      setMatches(matchesData)
      setStandings(standingsData)
      setPendingTrades(tradesData)
      setAnnouncements(announcementsData)
    } catch (err) {
      log.error('Failed to load commissioner data:', err)
      setLoadFailed(true)
    } finally {
      setIsLoading(false)
    }
  }, [leagueId, router, user?.id, leaveUnreadable])

  useEffect(() => { if (!authLoading) loadData() }, [loadData, authLoading])

  const handleOverrideMatch = async (matchId: string) => {
    try {
      const match = matches.find(m => m.id === matchId)
      if (!match) return
      // Scores are KO totals: the commissioner names the winner, the score never decides it.
      await CommissionerService.overrideMatchResult(matchId, editHomeScore, editAwayScore, overrideWinnerId(match, editWinner))
      notify.success('Match Result Overridden', 'Standings have been recalculated.')
      setEditingMatch(null)
      loadData()
    } catch (err) {
      log.error('Failed to override match:', err)
      notify.error('Override Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handleForceAdvance = async () => {
    try {
      await CommissionerService.forceAdvanceWeek(leagueId)
      notify.success('Week Advanced', 'Incomplete matches were cancelled.')
      loadData()
    } catch (err) {
      log.error('Failed to force advance:', err)
      notify.error('Advance Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handleApproveTrade = async (tradeId: string, approved: boolean) => {
    try {
      let userId = user?.id
      if (!userId) {
        const session = await UserSessionService.getOrCreateSession()
        userId = session.userId
      }
      await TradeService.approveTrade(tradeId, userId, approved, approved ? 'Commissioner approved' : 'Commissioner vetoed this trade')
      notify.success(approved ? 'Trade Approved' : 'Trade Vetoed', approved ? '' : 'The trade has been blocked by the commissioner.')
      loadData()
    } catch (err) {
      log.error('Failed to handle trade:', err)
      notify.error('Action Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handlePostAnnouncement = async () => {
    if (!newTitle.trim()) return
    try {
      await CommissionerService.postAnnouncement(leagueId, newTitle.trim(), newBody.trim(), newPinned)
      setNewTitle('')
      setNewBody('')
      setNewPinned(false)
      notify.success('Announcement Posted', '')
      loadData()
    } catch (err) {
      log.error('Failed to post announcement:', err)
      notify.error('Post Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handleDeleteAnnouncement = async (id: string) => {
    try {
      await CommissionerService.deleteAnnouncement(leagueId, id)
      loadData()
    } catch (err) {
      log.error('Failed to delete announcement:', err)
      notify.error('Announcement not deleted', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handleTogglePin = async (id: string) => {
    try {
      await CommissionerService.togglePinAnnouncement(leagueId, id)
      loadData()
    } catch (err) {
      log.error('Failed to toggle pin:', err)
      notify.error('Pin not changed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handleRecalculate = async () => {
    try {
      await LeagueService.recalculateStandings(leagueId)
      notify.success('Standings Recalculated', '')
      loadData()
    } catch (err) {
      log.error('Failed to recalculate:', err)
      notify.error('Recalculate Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  /** A veto window ended while this page was open. The server refuses what the cron would refuse, so that is no error. */
  const handleTradeDue = async (tradeId: string) => {
    await TradeService.executeTrade(tradeId).catch(err => log.warn('Trade not completed:', err))
    loadData()
  }

  const saveSettings = async (patch: Partial<ExtendedLeagueSettings>) => {
    await LeagueService.updateLeagueSettings(leagueId, patch)
    setLeague(prev => prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev)
  }

  const handleToggleRosterLock = async () => {
    if (!supabase || !leagueId || !league) return
    setSavingRosterLock(true)
    try {
      const newState = !rosterLocked
      await saveSettings({ rosterLocked: newState })
      setRosterLocked(newState)
      notify.success(newState ? 'Rosters Locked' : 'Rosters Unlocked', newState ? 'No trades or roster changes allowed.' : 'Trades and roster changes are now open.')
    } catch (err) {
      log.error('Failed to toggle roster lock:', err)
      notify.error('Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setSavingRosterLock(false)
    }
  }

  const handleAdvanceWeek = async () => {
    if (!supabase || !leagueId || !league) return
    const nextWeek = (league.currentWeek || 1) + 1
    try {
      const { error } = await supabase
        .from('leagues')
        .update({ current_week: nextWeek })
        .eq('id', leagueId)
      if (error) throw error
      setLeague(prev => prev ? { ...prev, currentWeek: nextWeek } : prev)
      notify.success('Week Advanced', `Now on Week ${nextWeek}`)
    } catch (err) {
      log.error('Failed to advance week:', err)
      notify.error('Advance Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    }
  }

  const handleToggleInSeasonWaivers = async () => {
    if (!supabase || !leagueId || !league) return
    setSavingInSeasonWaivers(true)
    try {
      const newState = !allowInSeasonWaivers
      await saveSettings({ allowInSeasonWaivers: newState })
      setAllowInSeasonWaivers(newState)
      notify.success(
        newState ? 'In-Season Claims Enabled' : 'In-Season Claims Disabled',
        newState
          ? 'Free agent claims stay open all season (until the deadline, if set).'
          : 'Free agent claims lock once the first match has been played.'
      )
    } catch (err) {
      log.error('Failed to toggle in-season waivers:', err)
      notify.error('Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setSavingInSeasonWaivers(false)
    }
  }

  const handleSaveTiebreak = async () => {
    if (!supabase || !leagueId || !league) return
    setSavingTiebreak(true)
    try {
      await saveSettings({ standingsTiebreak: tiebreak })
      notify.success('Saved', 'Standings order updated')
    } catch (err) {
      log.error('Failed to save standings order:', err)
      notify.error('Save Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setSavingTiebreak(false)
    }
  }

  const handleImportSchedule = async () => {
    if (!schedulePreview || importErrors.length > 0) return
    setImporting(true)
    try {
      const result = await LeagueService.importFixedSchedule(leagueId, schedulePreview.fixtures, teamNameOf)
      notify.success(
        'Schedule Imported',
        `${result.inserted} new, ${result.kept} unchanged, ${result.deleted} removed. ${result.totalWeeks} weeks.`
      )
      setScheduleText('')
      loadData()
    } catch (err) {
      log.error('Failed to import schedule:', err)
      notify.error('Import Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setImporting(false)
    }
  }

  const handleSaveWaiverDeadline = async () => {
    if (!supabase || !leagueId || !league) return
    setSavingWaiverDeadline(true)
    try {
      await saveSettings({ waiverDeadline: waiverDeadlineToIso(waiverDeadline) })
      notify.success('Saved', 'Claim deadline updated')
    } catch (err) {
      log.error('Failed to save waiver deadline:', err)
      notify.error('Save Failed', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setSavingWaiverDeadline(false)
    }
  }

  if (isLoading) return <LoadingScreen title="Loading Commissioner Tools..." description="Checking permissions." />
  if (loadFailed) return <>
    <h1 className="sr-only">Commissioner tools</h1>
    <LeagueLoadError
      leagueId={leagueId}
      message="Could not load commissioner tools."
      retry={() => {
        setIsLoading(true)
        setLoadFailed(false)
        void loadData()
      }}
    />
  </>
  if (!league || !isCommissioner) return null

  return (
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      <LeagueNav
        settings={league?.settings}
        leagueName={league.name || 'Commissioner'}
        currentWeek={league.currentWeek}
        totalWeeks={league.totalWeeks}
        isCommissioner={true}
        myTeamId={league.teams.find(t => t.ownerId === user?.id)?.id}
      />
      <div className="page-wide">
        {/* Keyed by ?tab=: the commissioner menu can open another tab while this page is showing. */}
        <Tabs key={tab} defaultValue={tab} className="space-y-4">
          <TabsList className="grid grid-cols-3 md:flex md:justify-start w-full h-auto md:overflow-x-auto max-md:[&>button]:min-h-11 max-md:[&>button]:px-1">
            <TabsTrigger value="matches" className="flex-1 text-xs sm:text-sm">Matches</TabsTrigger>
            <TabsTrigger value="trades" className="flex-1 text-xs sm:text-sm">Trades{pendingTrades.length > 0 && <Badge variant="destructive" className="ml-1 h-5 min-w-5 px-1 text-xs">{pendingTrades.length}</Badge>}</TabsTrigger>
            <TabsTrigger value="announcements" className="flex-1 text-xs sm:text-sm"><span className="md:hidden">News</span><span className="hidden md:inline">Announcements</span></TabsTrigger>
            <TabsTrigger value="standings" className="flex-1 text-xs sm:text-sm">Standings</TabsTrigger>
            <TabsTrigger value="week" className="flex-1 text-xs sm:text-sm">Week</TabsTrigger>
            <TabsTrigger value="settings" className="flex-1 text-xs sm:text-sm">
              <Settings className="h-3 w-3 mr-1 hidden sm:inline" />
              Settings
            </TabsTrigger>
          </TabsList>

          {/* Matches Tab */}
          <TabsContent value="matches" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Swords className="h-5 w-5" />
                  Match Management
                </CardTitle>
                <CardDescription>Override results or force-complete disputed matches</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {matches.map(match => (
                  <div key={match.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 border rounded-lg">
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 flex-1 min-w-0">
                      <span className="text-xs text-muted-foreground shrink-0">Wk {match.weekNumber}</span>
                      <span className="text-sm font-medium min-w-0 break-words sm:truncate">{match.homeTeamName}</span>
                      <span className="text-sm tabular-nums font-bold shrink-0 whitespace-nowrap">{match.status === 'completed' ? matchScore(match).join(' - ') : 'vs'}</span>
                      <span className="text-sm font-medium min-w-0 break-words sm:truncate">{match.awayTeamName}</span>
                    </div>
                    <div className="flex items-center justify-between sm:justify-start gap-2 shrink-0">
                      <Badge variant={match.status === 'completed' ? 'default' : match.status === 'scheduled' ? 'outline' : 'secondary'}>
                        {match.status.charAt(0).toUpperCase() + match.status.slice(1).replace('_', ' ')}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingMatch(match.id)
                          setEditHomeScore(match.homeScore)
                          setEditAwayScore(match.awayScore)
                          setEditWinner(
                            match.winnerTeamId === match.homeTeamId ? 'home'
                              : match.winnerTeamId === match.awayTeamId ? 'away'
                                : match.status === 'completed' || match.homeScore === match.awayScore ? 'draw'
                                  : match.homeScore > match.awayScore ? 'home' : 'away',
                          )
                        }}
                        aria-label="Edit result"
                        className="max-sm:h-11"
                        title="Edit result"
                      >
                        <Edit2 className="h-4 w-4" />
                        <span className="ml-1 sm:hidden">Edit result</span>
                      </Button>
                    </div>
                  </div>
                ))}

                {/* Override modal */}
                {editingMatch && (() => {
                  const match = matches.find(m => m.id === editingMatch)
                  if (!match) return null
                  return (
                    <Reveal key={match.id} label={`Edit result: ${match.homeTeamName} vs ${match.awayTeamName}`}>
                    <Card className="border-yellow-500 dark:border-yellow-500/60 mt-4">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 text-yellow-500" />
                          Override: {match.homeTeamName} vs {match.awayTeamName}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="flex items-center gap-4 mb-4">
                          <div className="flex-1">
                            <label className="text-xs text-muted-foreground">{match.homeTeamName}</label>
                            <input
                              type="number"
                              min={0}
                              value={editHomeScore}
                              onChange={e => setEditHomeScore(Number(e.target.value))}
                              aria-label="Home team score"
                              className="w-full mt-1 px-3 py-2 border rounded-md bg-background text-sm"
                            />
                          </div>
                          <span className="text-muted-foreground mt-4">-</span>
                          <div className="flex-1">
                            <label className="text-xs text-muted-foreground">{match.awayTeamName}</label>
                            <input
                              type="number"
                              min={0}
                              value={editAwayScore}
                              onChange={e => setEditAwayScore(Number(e.target.value))}
                              aria-label="Away team score"
                              className="w-full mt-1 px-3 py-2 border rounded-md bg-background text-sm"
                            />
                          </div>
                        </div>
                        <div className="mb-4">
                          <label htmlFor="override-winner" className="text-xs text-muted-foreground">Winner</label>
                          <select
                            id="override-winner"
                            value={editWinner}
                            onChange={e => setEditWinner(e.target.value as 'home' | 'away' | 'draw')}
                            className="w-full mt-1 px-3 py-2 border rounded-md bg-background text-sm"
                          >
                            <option value="home">{match.homeTeamName}</option>
                            <option value="away">{match.awayTeamName}</option>
                            <option value="draw">Draw</option>
                          </select>
                          <p className="mt-1 text-xs text-muted-foreground">Scores are KO totals, so the winner is set here, not worked out from the score.</p>
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => handleOverrideMatch(editingMatch)}>
                            <Check className="h-3 w-3 mr-1" />
                            Confirm Override
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setEditingMatch(null)}>
                            Cancel
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                    </Reveal>
                  )
                })()}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Trades Tab */}
          <TabsContent value="trades" className="space-y-4">
            <TradeReviewSettings settings={league.settings} save={saveSettings} />
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShieldX className="h-5 w-5" />
                  Trade Management
                </CardTitle>
                <CardDescription>Approve or veto accepted trades. A veto window ends by itself.</CardDescription>
              </CardHeader>
              <CardContent>
                {pendingTrades.length === 0 ? (
                  <p className="text-center text-muted-foreground py-6">No trades pending approval.</p>
                ) : (
                  <div className="space-y-3">
                    {pendingTrades.map(trade => (
                      <Card key={trade.id} className="border-yellow-500/50 dark:border-yellow-500/30">
                        <CardContent className="pt-4">
                          <div className="text-sm mb-3">
                            <span className="font-medium">{trade.teamAName || 'Team A'}</span>
                            <span className="text-muted-foreground mx-2">&harr;</span>
                            <span className="font-medium">{trade.teamBName || 'Team B'}</span>
                          </div>
                          <TradeReviewStatus
                            trade={trade}
                            review={readTradeReview(league.settings, league.currentWeek)}
                            canComplete
                            isCommissioner
                            onDue={handleTradeDue}
                            onDecide={handleApproveTrade}
                          />
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Announcements Tab */}
          <TabsContent value="announcements" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Megaphone className="h-5 w-5" />
                  Post Announcement
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <input
                    type="text"
                    placeholder="Announcement title"
                    value={newTitle}
                    onChange={e => setNewTitle(e.target.value)}
                    className="w-full px-3 py-2 border rounded-md bg-background text-sm"
                  />
                  <textarea
                    placeholder="Announcement body (optional)"
                    value={newBody}
                    onChange={e => setNewBody(e.target.value)}
                    rows={3}
                    className="w-full px-3 py-2 border rounded-md bg-background text-sm resize-none"
                  />
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={newPinned}
                        onChange={e => setNewPinned(e.target.checked)}
                        className="rounded"
                      />
                      Pin announcement
                    </label>
                    <Button size="sm" onClick={handlePostAnnouncement} disabled={!newTitle.trim()}>
                      Post
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            {announcements.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Existing Announcements</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {announcements.map(ann => (
                    <div key={ann.id} className="flex items-start justify-between p-3 border rounded-lg">
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          {ann.pinned && <Pin className="h-3 w-3 text-blue-500" />}
                          <span className="font-medium text-sm">{ann.title}</span>
                        </div>
                        {ann.body && <p className="text-xs text-muted-foreground mt-1">{ann.body}</p>}
                        <span className="text-xs text-muted-foreground">
                          {new Date(ann.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button variant="ghost" size="sm" aria-label={ann.pinned ? 'Unpin announcement' : 'Pin announcement'} onClick={() => handleTogglePin(ann.id)}>
                          {ann.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                        </Button>
                        <Button variant="ghost" size="sm" aria-label="Delete announcement" onClick={() => handleDeleteAnnouncement(ann.id)}>
                          <Trash2 className="h-3 w-3 text-red-500" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {/* Standings Tab */}
          <TabsContent value="standings" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Trophy className="h-5 w-5" />
                  Standings Management
                </CardTitle>
                <CardDescription>Recalculate standings or make manual adjustments</CardDescription>
              </CardHeader>
              <CardContent>
                <Button size="sm" onClick={handleRecalculate} className="mb-4">
                  Recalculate Standings
                </Button>

                <div className="space-y-2">
                  {standings.map(s => (
                    <div key={s.id} className="flex items-center justify-between p-3 border rounded-lg">
                      <div>
                        <span className="font-medium text-sm">{s.team.name}</span>
                        <span className="text-xs text-muted-foreground ml-2">
                          {s.wins}W-{s.losses}L-{s.draws}D
                        </span>
                      </div>
                      <div className="text-sm tabular-nums">
                        PF: {s.pointsFor} PA: {s.pointsAgainst} Diff: {s.pointDifferential > 0 ? '+' : ''}{s.pointDifferential}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Week Management Tab */}
          <TabsContent value="week" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <SkipForward className="h-5 w-5" />
                  Week Management
                </CardTitle>
                <CardDescription>
                  Currently on Week {league.currentWeek} of {league.totalWeeks}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 border rounded-lg border-yellow-500/50 bg-yellow-500/5">
                    <h2 className="font-medium text-sm flex items-center gap-2 mb-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500" />
                      Cancel unplayed matches and move on
                    </h2>
                    <p className="text-xs text-muted-foreground mb-3">
                      This will cancel any incomplete matches for Week {league.currentWeek} and {league.currentWeek >= league.totalWeeks ? 'end the season' : `advance to Week ${league.currentWeek + 1}`}.
                      This action cannot be undone. To keep them open, use &ldquo;Advance and keep matches open&rdquo; in the Settings tab.
                    </p>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={league.status === 'completed'}
                        >
                          <SkipForward className="h-3 w-3 mr-1" />
                          {league.currentWeek >= league.totalWeeks ? 'Cancel unplayed and end season' : `Cancel unplayed and go to Week ${league.currentWeek + 1}`}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Cancel unplayed matches?</AlertDialogTitle>
                          <AlertDialogDescription>
                            This will mark all incomplete matches in the current week as cancelled and advance to the next week. This action cannot be undone.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction onClick={handleForceAdvance}>Cancel matches and move on</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>

                  <div className="text-sm text-muted-foreground">
                    <p>Current week matches:</p>
                    <ul className="list-disc list-inside mt-1">
                      {matches.filter(m => m.weekNumber === league.currentWeek).map(m => (
                        <li key={m.id}>
                          {m.homeTeamName} vs {m.awayTeamName} — <Badge variant="outline" className="text-[10px]">{m.status}</Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Settings Tab */}
          <TabsContent value="settings" className="space-y-4">
            {league.draftId && (
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-2 py-4">
                  <div>
                    <p className="text-sm font-semibold">Discord</p>
                    <p className="text-xs text-muted-foreground">Post picks, trades, results, matchups and standings to your server.</p>
                  </div>
                  <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                    <Link href={`/draft/${league.draftId}/discord`}>Discord settings</Link>
                  </Button>
                </CardContent>
              </Card>
            )}
            {league.draftId && <SheetsImporter purpose="rosters" draftId={league.draftId} />}
            <LeaguePowerRulesPanel draftId={league.draftId} />
            {/* Roster Lock */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {rosterLocked ? <Lock className="h-5 w-5" /> : <Unlock className="h-5 w-5" />}
                  Roster Management
                </CardTitle>
                <CardDescription>Lock rosters to prevent trades and roster changes</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between p-3 rounded-lg border">
                  <div>
                    <div className="font-medium text-sm">Roster Lock</div>
                    <div className="text-xs text-muted-foreground">
                      {rosterLocked
                        ? 'Rosters are locked \u2014 no trades or changes allowed'
                        : 'Rosters are unlocked \u2014 trades and changes are open'}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant={rosterLocked ? 'destructive' : 'outline'}
                    onClick={handleToggleRosterLock}
                    disabled={savingRosterLock}
                  >
                    {rosterLocked ? (
                      <><Unlock className="h-3 w-3 mr-1" />Unlock Rosters</>
                    ) : (
                      <><Lock className="h-3 w-3 mr-1" />Lock Rosters</>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Standings order */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ListOrdered className="h-5 w-5" />
                  Standings Order
                </CardTitle>
                <CardDescription>How tied teams are separated in the standings</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2" role="radiogroup" aria-label="Standings order">
                  {STANDINGS_TIEBREAK_OPTIONS.map(option => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${tiebreak === option.value ? 'border-primary bg-primary/5' : ''}`}
                    >
                      <input
                        type="radio"
                        name="standings-tiebreak"
                        value={option.value}
                        checked={tiebreak === option.value}
                        onChange={() => setTiebreak(option.value)}
                        className="mt-1"
                      />
                      <span>
                        <span className="block text-sm font-medium">{option.label}</span>
                        <span className="block text-xs text-muted-foreground">{option.order}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <Button
                  size="sm"
                  className="h-11 md:h-8"
                  onClick={handleSaveTiebreak}
                  disabled={savingTiebreak || tiebreak === readStandingsTiebreak(league.settings)}
                >
                  {savingTiebreak ? 'Saving...' : 'Save order'}
                </Button>
              </CardContent>
            </Card>

            {/* Fixed schedule import */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CalendarDays className="h-5 w-5" />
                  Import Schedule
                </CardTitle>
                <CardDescription>
                  Paste a fixed schedule to replace the unplayed matches. Played matches are kept.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Label htmlFor="schedule-import" className="text-xs text-muted-foreground">
                  One fixture per line as <code>week,home,away</code> (optional 4th column <code>YYYY-MM-DD</code>),
                  or a <code>Week 1</code> line followed by <code>Home v Away</code> lines. Team names or abbreviations,
                  any case. Without a date, week N is played {league.startDate ? 'on league start + (N - 1) weeks' : 'with no date (the league has no start date)'}.
                </Label>
                <Textarea
                  id="schedule-import"
                  value={scheduleText}
                  onChange={e => setScheduleText(e.target.value)}
                  rows={8}
                  className="font-mono text-xs"
                  placeholder={'Week 1\nATA v BOS\nCHI v DEN\n\nWeek 2\nBOS, CHI'}
                />
                {scheduleText.trim() && importErrors.length > 0 && (
                  <div className="rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-xs" role="alert">
                    <p className="mb-1 font-semibold text-destructive">Fix these before importing:</p>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {importErrors.slice(0, 20).map((e, i) => (
                        <li key={i}>{e.line ? `Line ${e.line}: ` : ''}{e.message}</li>
                      ))}
                      {importErrors.length > 20 && <li>…and {importErrors.length - 20} more</li>}
                    </ul>
                  </div>
                )}
                {schedulePreview && schedulePreview.fixtures.length > 0 && (
                  <div className="space-y-2">
                    {schedulePlan && (
                      <p className="text-xs text-muted-foreground">
                        {schedulePreview.totalWeeks} weeks, {schedulePreview.fixtures.length} fixtures:{' '}
                        {schedulePlan.insert.length} new, {schedulePlan.keep.length} unchanged,{' '}
                        {schedulePlan.alreadyPlayed.length} already played, {schedulePlan.deleteIds.length} unplayed removed.
                      </p>
                    )}
                    <div className="max-h-72 overflow-auto rounded-lg border">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-muted">
                          <tr>
                            <th className="px-2 py-1.5 text-left font-medium">Week</th>
                            <th className="px-2 py-1.5 text-left font-medium">Home</th>
                            <th className="px-2 py-1.5 text-left font-medium">Away</th>
                            <th className="px-2 py-1.5 text-left font-medium">Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {schedulePreview.fixtures.map((f, i) => {
                            const date = fixtureDate(f, league.startDate)
                            return (
                              <tr key={i} className="border-t">
                                <td className="px-2 py-1 tabular-nums">{f.week}</td>
                                <td className="px-2 py-1">{teamNameOf(f.homeTeamId)}</td>
                                <td className="px-2 py-1">{teamNameOf(f.awayTeamId)}</td>
                                <td className="px-2 py-1 text-muted-foreground">{date ? new Date(date).toLocaleDateString() : '-'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      size="sm"
                      className="h-11 md:h-8"
                      disabled={importing || !schedulePreview || schedulePreview.fixtures.length === 0 || importErrors.length > 0}
                    >
                      {importing ? 'Importing...' : 'Import schedule'}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Replace the schedule?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {schedulePlan?.deleteIds.length ?? 0} unplayed matches will be removed and{' '}
                        {schedulePlan?.insert.length ?? 0} new ones added. The season becomes{' '}
                        {schedulePreview?.totalWeeks ?? 0} weeks. Played matches and their results stay.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={handleImportSchedule}>Replace schedule</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </CardContent>
            </Card>

            {/* Schedule Management */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CalendarX2 className="h-5 w-5" />
                  Schedule Management
                </CardTitle>
                <CardDescription>Quick week advancement and schedule adjustments</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-3">
                  <span className="text-sm">
                    Current Week: <strong>{league.currentWeek || 1}</strong> of {league.totalWeeks}
                  </span>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={league.currentWeek >= league.totalWeeks}
                      >
                        <SkipForward className="h-3 w-3 mr-1" />
                        Advance and keep matches open
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Advance Week?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Advancing the week moves the league to the next gameweek. Unplayed matches stay open and can still be reported. This action cannot be undone.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={handleAdvanceWeek}>Advance Week</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
                <p className="text-xs text-muted-foreground">
                  Advancing the week moves the league to the next gameweek; unplayed matches stay open.
                </p>
              </CardContent>
            </Card>

            {/* Waiver Wire Deadline */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Timer className="h-5 w-5" />
                  Free agency
                </CardTitle>
                <CardDescription>Set deadlines for free agent claims</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">In-season claims</p>
                    <p className="text-xs text-muted-foreground">
                      {allowInSeasonWaivers
                        ? 'Free agency stays open all season (until the deadline, if set).'
                        : 'Free agency locks once the first match has been played.'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={allowInSeasonWaivers ? 'default' : 'outline'}
                    onClick={handleToggleInSeasonWaivers}
                    disabled={savingInSeasonWaivers}
                  >
                    {allowInSeasonWaivers ? 'Enabled' : 'Disabled'}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Label htmlFor="waiver-deadline" className="text-sm whitespace-nowrap">Claim deadline</Label>
                  <Input
                    id="waiver-deadline"
                    type="datetime-local"
                    value={waiverDeadline}
                    onChange={(e) => setWaiverDeadline(e.target.value)}
                    className="min-w-0 max-w-full w-full sm:w-auto sm:flex-1 sm:min-w-[10rem] h-11 sm:h-8 text-base sm:text-xs"
                    aria-describedby="waiver-deadline-desc"
                  />
                  <Button size="sm" onClick={handleSaveWaiverDeadline} disabled={savingWaiverDeadline}>
                    Save
                  </Button>
                </div>
                {waiverDeadline ? (
                  <p id="waiver-deadline-desc" className="text-xs text-muted-foreground">
                    Free agent claims close at {new Date(waiverDeadline).toLocaleString()}
                  </p>
                ) : (
                  <p id="waiver-deadline-desc" className="text-xs text-muted-foreground">
                    No claim deadline set. Free agent claims are open indefinitely.
                  </p>
                )}
                <WaiverRunSettings leagueId={leagueId} settings={league.settings} timeZone={leagueTimeZone(league.settings, draftSettings)} save={saveSettings} />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
