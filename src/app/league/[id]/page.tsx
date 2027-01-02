'use client'
import { matchScore, reportedSeries } from '@/lib/league-standings'
import { CARRY_OVER_NOTE, FixtureClock } from '@/components/league/FixtureClock'

/**
 * League Hub Page
 *
 * Clean dashboard showing standings + this week's fixtures at a glance.
 * Deep features (stats, trades, free agents) live on dedicated sub-pages.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { loadFailed } from '@/components/ui/load-failed'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { LeagueService, type LeagueSchedule } from '@/lib/league-service'
import { withSettingDefaults } from '@/lib/league-settings'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import { StartPlayoffsModal } from '@/components/league/StartPlayoffsModal'
// COST: the playoffs render only when a bracket exists — lazy-load so
// non-playoff visitors don't ship the chunk.
const LeaguePlayoffs = dynamic(() => import('@/components/league/LeaguePlayoffs').then(m => m.LeaguePlayoffs, loadFailed), { ssr: false })
// Dialogs are rendered only while open, so their code loads on the first tap.
const MatchRecorderModal = dynamic(() => import('@/components/league/MatchRecorderModal').then(m => m.MatchRecorderModal, loadFailed), { ssr: false })
const LeagueSettingsModal = dynamic(() => import('@/components/league/LeagueSettingsModal').then(m => m.LeagueSettingsModal, loadFailed), { ssr: false })
const LeagueMvp = dynamic(() => import('@/components/league/LeagueMvp').then(m => m.LeagueMvp, loadFailed), { ssr: false })
import { TeamIcon } from '@/components/league/TeamIcon'
import { StandingsRow, type StandingStat } from '@/components/team-hq/StandingsRow'
import { SectionHeader } from '@/components/team-hq/ui'
import { TiebreakersInfo } from '@/components/league/TiebreakersInfo'
import { TeamFixtureList } from '@/components/league/TeamFixtureList'
import { NoSchedule } from '@/components/league/NoSchedule'
import { isMatchDue, matchFacts, teamFixtures } from '@/lib/league-schedule-view'
import {
  groupByDivision,
  rankStandings,
  readStandingsTiebreak,
  tieExplainer,
  type RankedRow,
  type StandingsGame,
  type StandingsMatch,
} from '@/lib/league-standings'
import type { Tournament } from '@/lib/tournament-service'
import { LoadingScreen } from '@/components/ui/loading-states'
import { LeagueNav } from '@/components/league/LeagueNav'
import { VsBanner } from '@/components/league/VsBanner'
import { KillLeadersCard } from '@/components/league/KillLeadersCard'
import {
  ArrowLeft, Trophy, TrendingUp, Loader2,
  ChevronLeft, ChevronRight, CalendarDays, Megaphone, Users,
} from 'lucide-react'
import { seasonRecord } from '@/lib/league-standings'
import { formatPokemonName } from '@/utils/pokemon'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import type { League, Match, Standing, Team, Pick, ExtendedLeagueSettings } from '@/types'
import type { Announcement } from '@/lib/commissioner-service'
import { createLogger } from '@/lib/logger'
import { buildTeamColorMap } from '@/utils/team-colors'
import { countryFlag } from '@/lib/countries'
import { LeagueTradeHistory } from '@/components/league/trades/TradeTimeline'
import { PlayerProfileService } from '@/lib/player-profile-service'
import { supabase } from '@/lib/supabase'
import { useViewerId } from '@/hooks/useViewerId'

const log = createLogger('LeaguePage')

type RosterMon = globalThis.Pick<Pick, 'id' | 'teamId' | 'pokemonId' | 'pokemonName'>
type FixtureRosters = { home: RosterMon[]; away: RosterMon[] }

export default function LeaguePage() {
  const params = useParams()
  const router = useRouter()
  const leagueId = params.id as string

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [standings, setStandings] = useState<(Standing & { team: Team })[]>([])
  const [weekFixtures, setWeekFixtures] = useState<(Match & { homeTeam: Team; awayTeam: Team })[]>([])
  const [leagueSettings, setLeagueSettings] = useState<ExtendedLeagueSettings | null>(null)
  const [selectedMatch, setSelectedMatch] = useState<(Match & { homeTeam: Team; awayTeam: Team }) | null>(null)
  const [homeTeamPicks, setHomeTeamPicks] = useState<Pick[]>([])
  const [awayTeamPicks, setAwayTeamPicks] = useState<Pick[]>([])
  const [viewingWeek, setViewingWeek] = useState<number | null>(null)
  /** The week asked for while its matches load: the heading changes together with them. */
  const [openingWeek, setOpeningWeek] = useState<number | null>(null)
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [showSchedule, setShowSchedule] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // The commissioner menu on the other league pages links here with ?settings=1.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('settings') === '1') setSettingsOpen(true)
  }, [])
  const [isLoading, setIsLoading] = useState(true)
  // The page shows a loader first, so the browser cannot find the part a link names (#playoffs) by itself.
  useEffect(() => {
    if (!isLoading && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView()
  }, [isLoading])
  const [error, setError] = useState<string | null>(null)
  const [canAdvance, setCanAdvance] = useState(false)
  const [isAdvancing, setIsAdvancing] = useState(false)
  const [siblingLeague, setSiblingLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [siblingStandings, setSiblingStandings] = useState<(Standing & { team: Team })[]>([])
  /** By week: a late answer never lands under another week's heading. */
  const [siblingWeeks, setSiblingWeeks] = useState<Record<number, (Match & { homeTeam: Team; awayTeam: Team })[]>>({})
  const [siblingFailed, setSiblingFailed] = useState(false)
  const [playoffTournament, setPlayoffTournament] = useState<Tournament | null>(null)
  const [showStartPlayoffs, setShowStartPlayoffs] = useState(false)
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  // null until the first read has settled: the banner is taller with the rosters, so the page waits for them.
  const [fixtureRosters, setFixtureRosters] = useState<Record<string, FixtureRosters> | null>(null)
  const [rostersFailed, setRostersFailed] = useState(false)
  const [rosterVersion, setRosterVersion] = useState(0)
  const [fullSchedule, setFullSchedule] = useState<LeagueSchedule>([])
  // Standings row whose schedule is open. undefined = default (the viewer's own team).
  const [openScheduleTeamId, setOpenScheduleTeamId] = useState<string | null | undefined>(undefined)
  const [ownerFlags, setOwnerFlags] = useState<Map<string, string>>(new Map())
  const [standingsData, setStandingsData] = useState<{ matches: StandingsMatch[]; games: StandingsGame[]; gamesUnavailable: boolean }>({ matches: [], games: [], gamesUnavailable: false })
  const [standingsView, setStandingsView] = useState<'division' | 'overall'>('division')

  const [board, setBoard] = useState<'standings' | 'mvp'>('standings')

  const viewerId = useViewerId()
  const userTeamId = (viewerId && league?.teams.find(t => t.ownerId === viewerId)?.id) || null
  const queryClient = useQueryClient()

  const tiebreak = readStandingsTiebreak(leagueSettings)
  const rankedStandings = useMemo(
    () => rankStandings(standings, standingsData.matches, tiebreak, standingsData.games),
    [standings, standingsData, tiebreak]
  )
  const points = useMemo(() => ({ win: leagueSettings?.pointsPerWin ?? 3, draw: leagueSettings?.pointsPerDraw ?? 1 }), [leagueSettings])
  const explainTie = useMemo(
    () => tieExplainer(rankedStandings, standingsData.matches, tiebreak, points),
    [rankedStandings, standingsData, tiebreak, points]
  )
  const seasonMatches = useMemo(() => fullSchedule.flatMap(w => w.matches), [fullSchedule])
  const teamColorMap = useMemo(
    () => buildTeamColorMap([...(league?.teams ?? []), ...(siblingLeague?.teams ?? [])].map(t => t.id)),
    [league, siblingLeague]
  )
  const teamHex = useCallback((id: string) => teamColorMap.get(id)?.hex ?? '#3b82f6', [teamColorMap])
  const onPlayoffsChange = useCallback((t: Tournament, matchesChanged: boolean) => {
    setPlayoffTournament(t)
    if (matchesChanged) LeagueService.getFullSchedule(leagueId).then(setFullSchedule).catch(() => {})
  }, [leagueId])
  const mvpTeams = useMemo(
    () => [...(league?.teams ?? []), ...(siblingLeague?.teams ?? [])].map(t => ({ id: t.id, name: t.name })),
    [league, siblingLeague]
  )
  const divisionGroups = useMemo(
    () => groupByDivision(rankedStandings, r => r.row.team?.divisionName),
    [rankedStandings]
  )

  // Owner nationality flags for the standings tables (best-effort)
  useEffect(() => {
    const ownerIds = [...new Set(
      [...standings, ...siblingStandings].map(s => s.team?.ownerId).filter(Boolean) as string[]
    )]
    if (ownerIds.length === 0) return
    PlayerProfileService.getNationalities(ownerIds).then(setOwnerFlags).catch(() => {})
  }, [standings, siblingStandings])

  // Subscribe to trade events to invalidate cached rosters
  useEffect(() => {
    if (!supabase) return
    const channel = supabase
      // private: true — gated by realtime.messages RLS (migration 029):
      // league team owners + commissioner only.
      .channel(`league-roster-invalidate:${leagueId}`, { config: { private: true } })
      .on('broadcast', { event: 'trade_update' }, () => {
        setRosterVersion(v => v + 1)
      })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [leagueId])

  useEffect(() => {
    if (!viewerId || !league) return
    let live = true
    LeagueService.isLeagueCommissioner(leagueId, viewerId, league)
      .then(result => { if (live) setIsCommissioner(result) })
      .catch(() => { if (live) setIsCommissioner(false) })
    return () => { live = false }
  }, [viewerId, leagueId, league])

  // Rosters of the fixtures on screen: again for another week and after a trade.
  useEffect(() => {
    if (weekFixtures.length === 0) return
    let live = true
    const loadAllRosters = async () => {
      let picks: RosterMon[] = []
      let failed = false
      if (supabase) {
        const { data, error } = await supabase
          .from('picks')
          .select('id, team_id, pokemon_id, pokemon_name')
          .in('team_id', [...new Set(weekFixtures.flatMap(m => [m.homeTeamId, m.awayTeamId]))])
          .order('pick_order')
        if (error) log.error('Failed to load fixture rosters:', error)
        failed = !!error
        picks = (data ?? []).map(p => ({ id: p.id, teamId: p.team_id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name }))
      }
      if (!live) return
      setRostersFailed(failed)
      setFixtureRosters(failed ? {} : Object.fromEntries(weekFixtures.map(m => [m.id, {
        home: picks.filter(p => p.teamId === m.homeTeamId),
        away: picks.filter(p => p.teamId === m.awayTeamId),
      }])))
    }
    void loadAllRosters()
    return () => { live = false }
  }, [weekFixtures, rosterVersion])

  // Another account opens a fresh copy of the page (league layout): the old one stops reading.
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const loadSiblingTables = useCallback(async (sibling: League, week: number) => {
    try {
      const [sibStandings, sibFixtures] = await Promise.all([
        LeagueService.getStandings(sibling.id, null),
        LeagueService.getWeekFixtures(sibling.id, week, sibling),
      ])
      setSiblingStandings(sibStandings)
      setSiblingWeeks(prev => ({ ...prev, [week]: sibFixtures }))
    } catch (err) {
      log.warn('Other conference unavailable:', err)
      setSiblingFailed(true)
    }
  }, [])

  /** `shownWeek`: the week the viewer has open, so a reload does not put the current week's matches under its heading. */
  const weekAsk = useRef(0)
  const loadLeagueData = useCallback(async (shownWeek: number | null = null) => {
    weekAsk.current++
    setOpeningWeek(null)
    try {
      setIsLoading(true)
      setError(null)

      // All of it at once. The schedule also holds this week's matches and what strength of schedule needs.
      const leagueRead = LeagueService.getLeague(leagueId)
      const scheduleRead = LeagueService.getFullSchedule(leagueId, leagueRead)
      const standingsRead = LeagueService.getStandings(leagueId, scheduleRead)
      // Handled by the awaits below; this keeps the later ones from counting as unhandled when an earlier one fails.
      void Promise.allSettled([scheduleRead, standingsRead])

      const leagueData = await leagueRead
      if (!leagueData) { setError('League not found'); return }
      const currentWeek = leagueData.currentWeek || 1
      const settings = withSettingDefaults(leagueData.settings)
      const [schedule, standingsRows, sibling, playoffs] = await Promise.all([
        scheduleRead,
        standingsRead,
        // This conference's page must still render when the other one cannot be read.
        leagueData.leagueType === 'split_conference_a' || leagueData.leagueType === 'split_conference_b'
          ? LeagueService.getSiblingConference(leagueId, leagueData).catch(err => {
              log.warn('Other conference unavailable:', err)
              return 'failed' as const
            })
          : null,
        LeagueService.getPlayoffState(leagueId, settings).catch(() => null),
      ])
      if (!mounted.current) return

      // Record / game difference / head-to-head ordering is computed client-side.
      if (readStandingsTiebreak(settings) !== 'ko_diff') {
        try {
          setStandingsData(await LeagueService.getStandingsMatchData(leagueId, schedule))
        } catch (err) {
          log.warn('Standings match data unavailable:', err)
          setStandingsData({ matches: [], games: [], gamesUnavailable: true })
        }
      }

      const matchesOf = (week: number) => schedule.find(w => w.weekNumber === week)?.matches ?? []
      const thisWeek = matchesOf(currentWeek)
      setLeague(leagueData)
      setLeagueSettings(settings)
      setStandings(standingsRows)
      setFullSchedule(schedule)
      setWeekFixtures(matchesOf(shownWeek ?? currentWeek))
      setCanAdvance(thisWeek.length > 0 && thisWeek.every(m => m.status === 'completed'))
      setAnnouncements((leagueData.settings as { announcements?: Announcement[] } | null)?.announcements ?? [])
      setPlayoffTournament(playoffs)
      setSiblingFailed(sibling === 'failed')
      if (sibling !== 'failed') {
        setSiblingLeague(sibling)
        // At the foot of the page, so nothing waits for it.
        if (sibling) void loadSiblingTables(sibling, shownWeek ?? currentWeek)
      }
    } catch (err) {
      log.error('Error loading league data:', err)
      setError(friendlyError(err, 'Failed to load league'))
    } finally {
      setIsLoading(false)
    }
  }, [leagueId, loadSiblingTables])

  useEffect(() => { loadLeagueData() }, [loadLeagueData])

  const handleAdvanceWeek = async () => {
    try {
      setIsAdvancing(true)
      await LeagueService.advanceToNextWeek(leagueId)
      setViewingWeek(null)
      await loadLeagueData()
    } catch (err) {
      log.error('Error advancing week:', err)
      notify.error("Week not advanced", friendlyError(err, 'Failed to advance to next week'))
    } finally {
      setIsAdvancing(false)
    }
  }

  const currentViewWeek = viewingWeek ?? league?.currentWeek ?? 1
  const askedWeek = openingWeek ?? currentViewWeek
  const siblingFixtures = siblingWeeks[currentViewWeek] ?? []

  const handleChangeWeek = async (newWeek: number) => {
    if (!league || newWeek < 1 || newWeek > league.totalWeeks) return
    const ask = ++weekAsk.current
    setOpeningWeek(newWeek)
    try {
      const [fixtures, sibFixtures] = await Promise.all([
        LeagueService.getWeekFixtures(leagueId, newWeek, league),
        siblingLeague ? LeagueService.getWeekFixtures(siblingLeague.id, newWeek, siblingLeague) : null,
      ])
      if (sibFixtures) setSiblingWeeks(prev => ({ ...prev, [newWeek]: sibFixtures }))
      if (ask !== weekAsk.current) return // another week was opened meanwhile
      // Clear cached rosters from previous week
      setFixtureRosters({})
      setWeekFixtures(fixtures)
      setViewingWeek(newWeek)
      setOpeningWeek(null)
    } catch (err) {
      log.error('Error loading week fixtures:', err)
      if (ask !== weekAsk.current) return
      setOpeningWeek(null)
      notify.error('Could not open that week', friendlyError(err, 'Try again.'))
    }
  }

  const handleRecordMatch = async (match: Match & { homeTeam: Team; awayTeam: Team }) => {
    const { data, error } = await supabase!.from('picks').select('*').in('team_id', [match.homeTeamId, match.awayTeamId])
    if (error) {
      log.error('Failed to load the rosters to record:', error)
      notify.error('Could not open the result form', 'The rosters did not load. Try again.')
      return
    }
    const picks = data.map((p): Pick => ({
      id: p.id, draftId: p.draft_id, teamId: p.team_id,
      pokemonId: p.pokemon_id, pokemonName: p.pokemon_name,
      cost: p.cost, pickOrder: p.pick_order, round: p.round,
      createdAt: p.created_at,
    }))
    setHomeTeamPicks(picks.filter(p => p.teamId === match.homeTeamId))
    setAwayTeamPicks(picks.filter(p => p.teamId === match.awayTeamId))
    setSelectedMatch(match)
  }

  if (isLoading || (!error && weekFixtures.length > 0 && !fixtureRosters)) {
    return <LoadingScreen title="Loading League..." description="Fetching standings and fixtures." />
  }

  if (error || !league || !leagueSettings) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader><CardTitle><h1>Could not open this league</h1></CardTitle></CardHeader>
          <CardContent>
            <p className="text-muted-foreground mb-4">{error || 'League not found'}</p>
            {error && error !== 'League not found' && <Button onClick={() => void loadLeagueData(viewingWeek)} className="mb-2 w-full">Try again</Button>}
            <Button variant={error && error !== 'League not found' ? 'outline' : 'default'} onClick={() => router.push('/')} className="w-full">
              <ArrowLeft className="h-4 w-4 mr-2" />Go Home
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const allTeamIds = [...league.teams.map(t => t.id), ...(siblingLeague?.teams.map(t => t.id) || [])]
  const isConference = league.leagueType !== 'single'
  const recordMode = tiebreak === 'record_game_diff_h2h'
  // sm and up only: phones get stacked rows (StandingsRow).
  const standingsGrid = recordMode
    ? 'grid-cols-[2rem_minmax(0,1fr)_2.5rem_2.5rem_3.5rem_4rem_1.75rem]'
    : 'grid-cols-[2rem_minmax(0,1fr)_5.5rem_4rem_4.5rem_4rem_1.75rem]'
  const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
  const signColour = (n: number) =>
    n > 0 ? 'text-green-700 dark:text-green-400' : n < 0 ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'
  const standingStats = (entry: RankedRow<Standing & { team: Team }>): StandingStat[] => {
    const standing = entry.row
    const record = entry.record
    if (recordMode) {
      return [
        { key: 'wl', label: 'W-L', value: `${record.wins}-${record.losses}`, title: 'Wins-Losses', desktop: false },
        { key: 'w', label: 'W', value: record.wins, title: 'Wins', mobile: false },
        { key: 'l', label: 'L', value: record.losses, title: 'Losses', mobile: false },
        {
          key: 'gd', label: 'GD', className: signColour(record.gameDiff),
          title: record.gameDiffEstimated ? 'Some results have no game scores: each of those wins counts as +1' : `${record.gamesWon} won, ${record.gamesLost} lost`,
          value: <>{signed(record.gameDiff)}{record.gameDiffEstimated && <span aria-hidden>*</span>}</>,
        },
        { key: 'ko', label: 'KO +/-', value: signed(record.koDiff), className: signColour(record.koDiff), title: 'KO difference' },
      ]
    }
    return [
      { key: 'record', label: 'Record', value: `${standing.wins}-${standing.losses}-${standing.draws}` },
      { key: 'pf', label: 'PF', value: standing.pointsFor, title: 'Points for' },
      { key: 'diff', label: '+/-', value: signed(standing.pointDifferential), className: signColour(standing.pointDifferential) },
      {
        key: 'sos', label: 'SoS', mobile: false, className: 'text-xs font-mono text-muted-foreground',
        title: typeof standing.strengthOfSchedule === 'number'
          ? `Average opponent winning %: ${(standing.strengthOfSchedule * 100).toFixed(1)}%`
          : 'Not enough data',
        value: typeof standing.strengthOfSchedule === 'number' ? standing.strengthOfSchedule.toFixed(3) : '—',
      },
    ]
  }
  const renderStandingRow = (entry: RankedRow<Standing & { team: Team }>, index: number, shown: RankedRow<Standing & { team: Team }>[], isLast: boolean) => {
    const standing = entry.row
    const colors = teamColorMap.get(standing.teamId)
    const teamIndex = allTeamIds.indexOf(standing.teamId)
    const scheduleOpen = (openScheduleTeamId === undefined ? userTeamId : openScheduleTeamId) === standing.teamId
    const flag = standing.team.ownerId ? ownerFlags.get(standing.team.ownerId) : null
    return (
      <StandingsRow
        key={standing.id}
        rank={index + 1}
        name={standing.team.name}
        flag={flag ? countryFlag(flag) : null}
        icon={<TeamIcon teamName={standing.team.name} teamIndex={teamIndex >= 0 ? teamIndex : index} size="md" />}
        streak={standing.currentStreak && (
          <Badge
            variant={standing.currentStreak.startsWith('W') ? 'default' : 'destructive'}
            className="text-[10px] px-1.5 py-0 h-4 mt-0.5"
          >
            {standing.currentStreak}
          </Badge>
        )}
        borderClass={colors?.border}
        gridClass={standingsGrid}
        stats={standingStats(entry)}
        tieNote={shown[index + 1] && explainTie(entry, shown[index + 1])}
        scheduleOpen={scheduleOpen}
        onOpen={() => router.push(`/league/${leagueId}/team/${standing.teamId}`)}
        onToggleSchedule={() => setOpenScheduleTeamId(scheduleOpen ? null : standing.teamId)}
        isLast={isLast}
      >
        <div className="border-t bg-muted/20">
          <TeamFixtureList
            hrefFor={f => `/league/${leagueId}/matchup/${f.matchId}`}
            fixtures={teamFixtures(fullSchedule, standing.teamId)}
            currentWeek={league.currentWeek || 1}
          />
        </div>
      </StandingsRow>
    )
  }
  const conferenceName = league.leagueType === 'split_conference_a' ? 'Conference A' : 'Conference B'
  const siblingConferenceName = league.leagueType === 'split_conference_a' ? 'Conference B' : 'Conference A'
  const myTeam = league.teams.find(team => team.id === userTeamId)
  const mine = weekFixtures.filter(m => m.homeTeamId === userTeamId || m.awayTeamId === userTeamId)
  const upcoming = mine.find(m => m.status === 'in_progress') ?? mine.find(m => m.status === 'scheduled')
  const openFixtures = fullSchedule.flatMap(w => w.matches).filter(m =>
    (m.status === 'scheduled' || m.status === 'in_progress') && (userTeamId === m.homeTeamId || userTeamId === m.awayTeamId))
  const videos = fullSchedule.flatMap(w => w.matches).filter(m => m.youtubeUrl)
  // My match first; a viewer without one sees the week's next match.
  const featured = upcoming ?? mine.find(m => m.status === 'completed') ?? mine[0]
    ?? weekFixtures.find(m => m.status === 'in_progress') ?? weekFixtures.find(m => m.status === 'scheduled') ?? weekFixtures[0]
  const featuredSide = !featured || !userTeamId ? null : featured.homeTeamId === userTeamId ? 'home' : featured.awayTeamId === userTeamId ? 'away' : null
  const otherOpen = openFixtures.filter(m => m.id !== featured?.id)
  // `upcoming` is always a match I play in, and it is the featured one.
  const myPrep = upcoming && `team=${userTeamId}&opponent=${upcoming.homeTeamId === userTeamId ? upcoming.awayTeamId : upcoming.homeTeamId}`
  // Prep comes first until the match is due, then recording it does.
  const due = !!upcoming && isMatchDue(upcoming, league.currentWeek || 1)
  const bannerSide = (team: Team, side: 'home' | 'away') => {
    const standing = standings.find(s => s.teamId === team.id)
    return { name: team.name, color: teamHex(team.id), detail: standing && seasonRecord(standing), mons: fixtureRosters?.[featured!.id]?.[side] }
  }
  const base = '/league/' + leagueId
  const completedThisWeek = weekFixtures.filter(m => m.status === 'completed').length

  return (
    <div className="min-h-screen bg-background">
      <LeagueNav
        settings={leagueSettings}
        leagueName={league.name}
        currentWeek={league.currentWeek}
        totalWeeks={league.totalWeeks}
        teamCount={league.teams.length}
        isCommissioner={isCommissioner}
        myTeamId={userTeamId}
        onSettingsClick={() => setSettingsOpen(true)}
      />

      <div className="page-wide">

        {playoffTournament && league.leagueType !== 'knockout' && (
          <div id="playoffs" className="mb-6 scroll-mt-32">
            <LeaguePlayoffs leagueId={leagueId} leagueName={league.name} tournament={playoffTournament} matches={seasonMatches} teams={mvpTeams}
              colorOf={teamHex} isCommissioner={isCommissioner} myTeamId={userTeamId} onChange={onPlayoffsChange} onReseed={() => setShowStartPlayoffs(true)} />
          </div>
        )}
        <div className="grid gap-4 mb-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            {featured ? (
              <VsBanner
                eyebrow={`${featuredSide ? 'Your match' : 'Featured match'} · Week ${featured.weekNumber}`}
                home={bannerSide(featured.homeTeam, 'home')}
                away={bannerSide(featured.awayTeam, 'away')}
                you={featuredSide}
                score={featured.status === 'completed' ? matchScore(featured) : null}
                scoreLabel={reportedSeries(featured) ? 'Series' : 'KOs'}
                winner={featured.status !== 'completed' ? null : featured.winnerTeamId === featured.homeTeamId ? 'home' : featured.winnerTeamId === featured.awayTeamId ? 'away' : null}
                meta={matchFacts(featured)}
                primary={myPrep && upcoming
                  ? due
                    ? <Button onClick={() => handleRecordMatch(upcoming)}>Record result</Button>
                    : <Button asChild><Link href={`${base}/prep?${myPrep}`}>Prep this match</Link></Button>
                  : featured.status !== 'cancelled' && <Button asChild><Link href={base + '/matchup/' + featured.id}>{featured.status === 'completed' ? 'View result' : 'Match preview'}</Link></Button>}
                actions={myPrep && upcoming && <>
                  {due
                    ? <Button asChild variant="outline"><Link href={`${base}/prep?${myPrep}`}>Prep this match</Link></Button>
                    : <Button variant="outline" onClick={() => handleRecordMatch(upcoming)}>Record result</Button>}
                  <Button asChild variant="outline"><Link href={base + '/matchup/' + upcoming.id}>Match preview</Link></Button>
                  <Button asChild variant="outline"><Link href={`${base}/prep?tab=games&${myPrep}`}>Game notes</Link></Button>
                </>}
              />
            ) : (
              <div className="rounded-xl border bg-card p-4">
                {fullSchedule.length > 0
                  ? <p className="text-sm text-muted-foreground">No matches in week {currentViewWeek}.</p>
                  : <NoSchedule leagueId={leagueId} canImport={isCommissioner && league.leagueType !== 'knockout'} />}
              </div>
            )}
            {rostersFailed && weekFixtures.length > 0 && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-2 text-sm">
                The rosters of this week&apos;s matches did not load.
                <Button variant="outline" size="sm" className="h-11 md:h-9" onClick={() => setRosterVersion(v => v + 1)}>Try again</Button>
              </div>
            )}
            {isCommissioner && weekFixtures.length > 0 && <a className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline" href="#record-week">Record this week&apos;s results</a>}
        {otherOpen.length > 0 && <section className="rounded-xl border bg-card px-4">
          <div className="py-3">
            <h2 className="section-heading">{myPrep ? 'My other open matches' : 'My open matches'}</h2>
            <p className="text-xs text-muted-foreground">{CARRY_OVER_NOTE}</p>
          </div>
          {otherOpen.map(m => <div key={m.id} className="border-t py-3">
            <Link href={base + '/matchup/' + m.id} className="block py-1 font-semibold text-foreground hover:underline">Week {m.weekNumber} · {m.homeTeamId === userTeamId ? m.awayTeam.name : m.homeTeam.name} →</Link>
            {m.status === 'in_progress' ? 'In progress' : <FixtureClock match={m} carryNote={false} />}
          </div>)}
        </section>}
        {videos.length > 0 && (
          <details className="rounded-xl border bg-card px-4">
            <summary className="cursor-pointer py-4 font-semibold">Match videos · {videos.length}</summary>
            {videos.map(m => <a key={m.id} href={m.youtubeUrl!} target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-between gap-3 border-t py-3 text-sm hover:text-primary">
              <span className="min-w-0 break-words"><span className="block text-xs text-muted-foreground">Week {m.weekNumber}</span>{m.homeTeam.name} vs {m.awayTeam.name}</span>
              <span className="shrink-0 text-primary font-semibold">Watch ↗</span>
            </a>)}
          </details>
        )}
        {/* Standings and best performers share one place: two views of the season so far. */}
        <div id="standings" role="group" aria-label="League table" className="scroll-mt-32 flex gap-0.5 rounded-lg border bg-muted p-0.5 text-sm">
          {([['standings', 'Standings'], ['mvp', 'MVP']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={board === value} onClick={() => setBoard(value)}
              className={`min-h-11 flex-1 rounded-md px-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9 ${board === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {label}
            </button>
          ))}
        </div>
        {board === 'mvp' && (
          <section aria-labelledby="mvp-title" className="space-y-3">
            <h2 id="mvp-title" className="section-heading">Best performers</h2>
            <LeagueMvp leagueId={leagueId} draftId={league.draftId} teams={mvpTeams} standings={{
              league: league.name,
              week: league.currentWeek || 1,
              teams: rankedStandings.map(({ row, record }) => ({
                name: row.team.name,
                record: recordMode ? `${record.wins}-${record.losses}` : seasonRecord(row),
                diff: recordMode ? record.gameDiff : row.pointDifferential,
                color: teamColorMap.get(row.teamId)?.hex ?? '#3b82f6',
              })),
            }} />
          </section>
        )}
        {board === 'standings' && <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="section-heading flex items-center gap-2">
                <TrendingUp className="h-4 w-4" />
                {isConference ? conferenceName + ' standings' : 'Standings'}
              </h2>
              {tiebreak === 'record_game_diff_h2h' && (
                <p className="text-xs text-muted-foreground">Record, then game difference, then head-to-head</p>
              )}
              {tiebreak !== 'ko_diff' && standingsData.gamesUnavailable && (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">Game data unavailable: standings may be estimated.</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <TiebreakersInfo tiebreak={tiebreak} points={points} />
            {divisionGroups && standings.length > 0 && (
              <div className="flex rounded-md border p-0.5 text-xs" role="group" aria-label="Standings view">
                {(['division', 'overall'] as const).map(view => (
                  <button
                    key={view}
                    type="button"
                    aria-pressed={standingsView === view}
                    onClick={() => setStandingsView(view)}
                    className={`h-11 md:h-8 rounded px-3 font-medium transition-colors ${standingsView === view ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    {view === 'division' ? 'Divisions' : 'Overall'}
                  </button>
                ))}
              </div>
            )}
            </div>
          </div>

          {standings.length === 0 ? (
            <Card>
              <CardContent className="py-8">
                <div className="flex flex-col items-center text-center">
                  <TrendingUp className="h-10 w-10 text-muted-foreground/40 mb-3" />
                  <p className="font-medium">No standings yet</p>
                  <p className="text-sm text-muted-foreground mt-1">Rankings appear after matches are played</p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="p-0">
                {/* Table header (sm and up; phone rows carry their own labels) */}
                <div className={`hidden sm:grid ${standingsGrid} items-center gap-3 px-4 py-2 border-b text-[11px] font-medium text-muted-foreground uppercase tracking-wider`}>
                  <div className="text-center">#</div>
                  <div>Team</div>
                  {recordMode ? (
                    <>
                      <div className="text-right" title="Wins">W</div>
                      <div className="text-right" title="Losses">L</div>
                      <div className="text-right" title="Game difference: games won minus games lost">GD</div>
                      <div className="text-right" title="KO difference">KO +/-</div>
                    </>
                  ) : (
                    <>
                      <div className="text-right">Record</div>
                      <div className="text-right">PF</div>
                      <div className="text-right">+/-</div>
                      <div className="text-right" title="Strength of Schedule (avg opponent winning %)">SoS</div>
                    </>
                  )}
                  <div><span className="sr-only">Schedule</span></div>
                </div>

                {divisionGroups && standingsView === 'division'
                  ? divisionGroups.map((group, g) => (
                      <div key={group.division ?? 'none'}>
                        <SectionHeader
                          as="h3"
                          icon={Users}
                          title={group.division ?? 'No division'}
                          action={<span className="text-xs text-muted-foreground tabular-nums">{group.rows.length} {group.rows.length === 1 ? 'team' : 'teams'}</span>}
                          className="px-3 sm:px-4 py-2 border-b bg-muted/40"
                        />
                        {group.rows.map((entry, i) =>
                          renderStandingRow(entry, i, group.rows, g === divisionGroups.length - 1 && i === group.rows.length - 1))}
                      </div>
                    ))
                  : rankedStandings.map((entry, i) => renderStandingRow(entry, i, rankedStandings, i === rankedStandings.length - 1))}
              </CardContent>
            </Card>
          )}
        </div>}


          </div>
          <aside className="space-y-4 min-w-0">
            <section className="rounded-xl bg-card border px-4 pt-4">
              <h2 className="section-heading pb-2">Week {currentViewWeek}</h2>
              {weekFixtures.length === 0 && <p className="pb-4 text-sm text-muted-foreground">No fixtures scheduled.</p>}
              {weekFixtures.map(match => (
                <Link key={match.id} href={base + '/matchup/' + match.id} className="block py-3 border-t text-sm hover:text-primary break-words">
                  <span className="font-medium">{match.homeTeam.name} vs {match.awayTeam.name}</span>
                  <span className="block text-xs capitalize text-muted-foreground">{match.status.replace('_', ' ')}</span>
                </Link>
              ))}
            </section>
            {/* Desktop only: in one column the full table is already next. */}
            {rankedStandings.length > 0 && (
              <section aria-labelledby="table-now" data-compact-standings className="hidden rounded-xl border bg-card px-4 pt-4 lg:block">
                <div className="flex items-baseline justify-between gap-2 pb-2">
                  <h2 id="table-now" className="section-heading">Table now</h2>
                  <a href="#standings" onClick={() => setBoard('standings')} className="text-xs font-semibold text-muted-foreground hover:text-foreground hover:underline">Full table</a>
                </div>
                <ol>
                  {rankedStandings.map(({ row, record }, i) => (
                    <li key={row.id} className="border-t">
                      <Link href={`${base}/team/${row.teamId}`} className={`flex items-center gap-2.5 py-2 text-sm hover:underline ${row.teamId === userTeamId ? 'font-bold' : 'font-medium'}`}>
                        <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{i + 1}</span>
                        <span aria-hidden className="h-5 w-1 shrink-0 rounded-full" style={{ backgroundColor: teamHex(row.teamId) }} />
                        <span className="min-w-0 flex-1 break-words">{row.team.name}{row.teamId === userTeamId && ' (you)'}</span>
                        <span className="shrink-0 tabular-nums">{recordMode ? `${record.wins}-${record.losses}` : seasonRecord(row)}</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            <LeagueTradeHistory leagueId={leagueId} />
          </aside>
        </div>
        <div id="record-week" className="scroll-mt-32" />
        {/* Announcements */}
        {announcements.filter(a => a.pinned).length > 0 && (
          <div className="mb-4">
            {announcements.filter(a => a.pinned).map(ann => (
              <div key={ann.id} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-blue-500/30 bg-blue-500/5">
                <Megaphone className="h-3.5 w-3.5 text-blue-500 mt-0.5 shrink-0" />
                <div className="min-w-0 break-words">
                  <span className="font-medium text-sm">{ann.title}</span>
                  {ann.body && <span className="text-xs text-muted-foreground ml-1.5">{ann.body}</span>}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* This Week's Match */}
        {(weekFixtures.length > 0 || league.totalWeeks > 1) && (
          <div className={weekFixtures.length > 0 ? 'mb-6' : 'mb-3'}>
            <div className="flex items-center flex-wrap justify-between gap-1 mb-3">
              <div className="flex items-center gap-1 sm:gap-2">
                <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-7 sm:w-7" aria-label="Previous week" disabled={askedWeek <= 1} onClick={() => handleChangeWeek(askedWeek - 1)}>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <h2 className="section-heading">Week {currentViewWeek}</h2>
                <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-7 sm:w-7" aria-label="Next week" disabled={askedWeek >= league.totalWeeks} onClick={() => handleChangeWeek(askedWeek + 1)}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <span role="status" className="text-xs text-muted-foreground">{openingWeek && `Opening week ${openingWeek}…`}</span>
                {!openingWeek && currentViewWeek === league.currentWeek && (
                  <Badge variant="default" size="sm">Current</Badge>
                )}
              </div>
              {completedThisWeek > 0 && (
                <span className="text-xs text-muted-foreground">{completedThisWeek}/{weekFixtures.length} done</span>
              )}
            </div>

            <div className="grid gap-2 sm:gap-4">
              {weekFixtures.map(match => {
                const homeColors = teamColorMap.get(match.homeTeamId)
                const awayColors = teamColorMap.get(match.awayTeamId)
                const rosters = fixtureRosters?.[match.id]
                const isUserInMatch = userTeamId === match.homeTeamId || userTeamId === match.awayTeamId
                const canRecord = (match.status === 'scheduled' || match.status === 'in_progress') && (isUserInMatch || isCommissioner)

                return (
                  <Card
                    key={match.id}
                    className={`min-w-0 overflow-hidden hover:shadow-md transition-shadow ${isUserInMatch ? 'max-sm:order-first border-primary/50' : ''}`}
                  >
                    <Link
                      href={`/league/${leagueId}/matchup/${match.id}`}
                      prefetch={false}
                      className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="sr-only">View matchup:</span>
                      {/* Match header — teams + score */}
                      <div className="px-3 sm:px-4 py-3 bg-muted/20">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5 flex-1 min-w-0">
                            <div className={`w-2 h-8 rounded-full shrink-0 ${homeColors?.bg || 'bg-muted'}`} />
                            <div className="min-w-0">
                              <div className="font-semibold text-sm break-words sm:truncate">{match.homeTeam.name}</div>
                              <div className="text-xs text-muted-foreground">{userTeamId === match.homeTeamId ? 'Your team · Home' : 'Home'}</div>
                            </div>
                          </div>
                          <div className="px-2 sm:px-4 text-center shrink-0">
                            {match.status === 'completed' ? (
                              <div className="flex items-center gap-2">
                                <span className={`text-2xl font-bold tabular-nums ${match.winnerTeamId === match.homeTeamId ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground'}`}>{matchScore(match)[0]}</span>
                                <span className="text-muted-foreground">—</span>
                                <span className={`text-2xl font-bold tabular-nums ${match.winnerTeamId === match.awayTeamId ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground'}`}>{matchScore(match)[1]}</span>
                              </div>
                            ) : match.status === 'cancelled' ? (
                              <Badge variant="outline" size="sm">Cancelled</Badge>
                            ) : (
                              <div className="text-lg font-semibold text-muted-foreground">vs</div>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 flex-1 min-w-0 justify-end">
                            <div className="min-w-0 text-right">
                              <div className="font-semibold text-sm break-words sm:truncate">{match.awayTeam.name}</div>
                              <div className="text-xs text-muted-foreground">{userTeamId === match.awayTeamId ? 'Your team · Away' : 'Away'}</div>
                            </div>
                            <div className={`w-2 h-8 rounded-full shrink-0 ${awayColors?.bg || 'bg-muted'}`} />
                          </div>
                        </div>
                      </div>

                      {/* Rosters side-by-side */}
                      {!rostersFailed && <div className={`grid-cols-2 divide-x border-t ${isUserInMatch ? 'grid' : 'hidden sm:grid'}`}>
                        <div className="p-3 space-y-1">
                          {rosters ? (
                            rosters.home.length > 0 ? (
                              rosters.home.map(pick => (
                                <div key={pick.id} className="flex items-center gap-2">
                                  <PokemonSprite pokemonId={pick.pokemonId} pokemonName={pick.pokemonName} className="w-7 h-7 object-contain" lazy />
                                  <span className="min-w-0 text-xs font-medium break-words sm:truncate">{formatPokemonName(pick.pokemonName)}</span>
                                </div>
                              ))
                            ) : (
                              <p className="text-xs text-muted-foreground py-2">No Pokemon drafted</p>
                            )
                          ) : (
                            <div className="flex items-center justify-center py-4">
                              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                            </div>
                          )}
                        </div>
                        <div className="p-3 space-y-1">
                          {rosters ? (
                            rosters.away.length > 0 ? (
                              rosters.away.map(pick => (
                                <div key={pick.id} className="flex items-center gap-2 justify-end">
                                  <span className="min-w-0 text-xs font-medium break-words sm:truncate">{formatPokemonName(pick.pokemonName)}</span>
                                  <PokemonSprite pokemonId={pick.pokemonId} pokemonName={pick.pokemonName} className="w-7 h-7 object-contain" lazy />
                                </div>
                              ))
                            ) : (
                              <p className="text-xs text-muted-foreground py-2 text-right">No Pokemon drafted</p>
                            )
                          ) : (
                            <div className="flex items-center justify-center py-4">
                              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                            </div>
                          )}
                        </div>
                      </div>}
                      <span className="flex sm:hidden min-h-11 items-center justify-center gap-1 border-t text-xs font-medium text-primary">
                        View matchup <ChevronRight className="h-4 w-4" />
                      </span>
                    </Link>

                    {/* Action bar */}
                    {canRecord && (
                      <div className="border-t px-4 py-2 bg-muted/10">
                        <Button
                          size="sm"
                          variant={isMatchDue(match, league.currentWeek || 1) ? 'default' : 'outline'}
                          className="w-full h-11 sm:h-8"
                          onClick={() => handleRecordMatch(match)}
                        >
                          Record Result
                        </Button>
                      </div>
                    )}
                  </Card>
                )
              })}
            </div>

            {/* Advance week */}
            {isCommissioner && canAdvance && league.status !== 'completed' && currentViewWeek === league.currentWeek && (
              <AlertDialog>
              <AlertDialogTrigger asChild>
              <Button
                disabled={isAdvancing}
                size="sm"
                variant="outline"
                className="w-full mt-3 min-h-11 sm:min-h-0"
              >
                {isAdvancing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : league.currentWeek === league.totalWeeks ? (
                  <><Trophy className="mr-1.5 h-3.5 w-3.5" />End Season</>
                ) : (
                  `Advance to Week ${league.currentWeek + 1}`
                )}
              </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{league.currentWeek === league.totalWeeks ? 'End the season?' : `Advance to Week ${league.currentWeek + 1}?`}</AlertDialogTitle>
                  <AlertDialogDescription>
                    Every match of Week {league.currentWeek} has a result. This applies to the whole league and cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={handleAdvanceWeek}>{league.currentWeek === league.totalWeeks ? 'End season' : 'Advance week'}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        )}

        {weekFixtures.length === 0 && fullSchedule.length > 0 && (
          <Card className="mb-6">
            <CardContent className="py-8">
              <div className="flex flex-col items-center text-center">
                <CalendarDays className="h-10 w-10 text-muted-foreground/40 mb-3" />
                <p className="font-medium">No fixtures this week</p>
                <p className="text-sm text-muted-foreground mt-1">Use the week arrows to browse the schedule</p>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Season Schedule — all weeks at a glance */}
        {fullSchedule.length > 0 && (
          <div className="mb-6">
            <h2 className="section-heading mb-3 hidden sm:flex items-center gap-2">
              <CalendarDays className="h-4 w-4" />
              Season Schedule
            </h2>
            <Button
              variant="outline"
              className="sm:hidden w-full min-h-11 justify-start gap-2"
              aria-expanded={showSchedule}
              aria-controls="season-schedule"
              onClick={() => setShowSchedule(shown => !shown)}
            >
              <CalendarDays className="h-4 w-4" />
              Season Schedule
              <ChevronRight className={`ml-auto h-4 w-4 transition-transform ${showSchedule ? 'rotate-90' : ''}`} />
            </Button>
            <Card id="season-schedule" className={showSchedule ? 'mt-2 sm:mt-0' : 'hidden sm:block'}>
              <CardContent className="p-0">
                {fullSchedule.map((week, weekIdx) => {
                  const isCurrent = week.weekNumber === league.currentWeek
                  const isPast = week.weekNumber < (league.currentWeek || 1)
                  const allDone = week.matches.every(m => m.status === 'completed' || m.status === 'cancelled')

                  return (
                    <div
                      key={week.weekNumber}
                      className={`${weekIdx < fullSchedule.length - 1 ? 'border-b' : ''} ${isCurrent ? 'bg-primary/5' : ''}`}
                    >
                      {/* Week header row */}
                      <div className="flex items-center gap-2 px-4 py-2">
                        <span className={`text-sm font-semibold ${isCurrent ? 'text-primary' : isPast && allDone ? 'text-muted-foreground' : ''}`}>
                          Week {week.weekNumber}
                        </span>
                        {isCurrent && <Badge variant="default" className="text-[10px] px-1.5 py-0 h-4">Now</Badge>}
                        {isPast && allDone && <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">Done</Badge>}
                        {isPast && !allDone && <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">Partial</Badge>}
                      </div>

                      {/* Matches */}
                      <div className="px-4 pb-2 space-y-1">
                        {week.matches.map(match => (
                          <Link
                            key={match.id}
                            href={`/league/${leagueId}/matchup/${match.id}`}
                            prefetch={false}
                            className="flex items-center text-sm min-h-11 sm:min-h-0 py-1 hover:bg-muted/50 rounded px-2 -mx-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className={`min-w-0 flex-1 break-words sm:truncate font-medium ${match.winnerTeamId === match.homeTeamId ? 'text-green-700 dark:text-green-400' : ''}`}>
                              {match.homeTeam.name}
                            </span>
                            <span className="px-3 text-center shrink-0 tabular-nums text-xs">
                              {match.status === 'completed'
                                ? <span className="font-bold">{matchScore(match).join(' – ')}</span>
                                : <span className="text-muted-foreground">{match.status === 'cancelled' ? 'Cancelled' : 'vs'}</span>
                              }
                            </span>
                            <span className={`min-w-0 flex-1 break-words sm:truncate font-medium text-right ${match.winnerTeamId === match.awayTeamId ? 'text-green-700 dark:text-green-400' : ''}`}>
                              {match.awayTeam.name}
                            </span>
                            <span className="ml-2 w-12 shrink-0 text-right text-xs font-medium text-primary">
                              {match.status === 'completed' ? 'Recap' : match.status !== 'cancelled' && (myTeam?.id === match.homeTeamId || myTeam?.id === match.awayTeamId) ? 'Prep' : 'View'}
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          </div>
        )}

        {standings.length > 0 && league && (
          <div className="mb-6">
            <KillLeadersCard
              leagueId={leagueId}
              teams={(league.teams ?? []).map(t => ({
                id: t.id,
                name: t.name,
                abbreviation: t.abbreviation,
                draftOrder: t.draftOrder,
              }))}
              limit={8}
            />
          </div>
        )}

        {/* Sibling conference */}
        {isConference && siblingFailed && (
          <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
            <span className="min-w-0">{siblingConferenceName} could not be loaded. Its teams are missing from this page, including the MVP table.</span>
            <Button variant="outline" size="sm" className="h-11 md:h-9" onClick={() => void loadLeagueData(viewingWeek)}>Try again</Button>
          </div>
        )}
        {isConference && siblingLeague && siblingStandings.length > 0 && (
          <div className="mb-6">
            <div className="flex items-center justify-between mb-3">
              <h2 className="section-heading flex items-center gap-2">
                <TrendingUp className="h-4 w-4" />
                {siblingConferenceName}
              </h2>
              <Button variant="ghost" size="sm" onClick={() => router.push(`/league/${siblingLeague.id}`)}>
                View
              </Button>
            </div>
            <Card>
              <CardContent className="p-0">
                {siblingStandings.map((standing, index) => {
                  const colors = teamColorMap.get(standing.teamId)
                  const teamIndex = allTeamIds.indexOf(standing.teamId)
                  // Same row as the main standings: stacked with the full name on phones, never truncated.
                  return (
                    <StandingsRow
                      key={standing.id}
                      rank={index + 1}
                      name={standing.team.name}
                      icon={<TeamIcon teamName={standing.team.name} teamIndex={teamIndex >= 0 ? teamIndex : index} size="md" />}
                      borderClass={colors?.border}
                      gridClass="grid-cols-[2rem_minmax(0,1fr)_6rem]"
                      stats={[{ key: 'record', label: 'W-L-D', value: `${standing.wins}-${standing.losses}-${standing.draws}`, title: 'Wins-Losses-Draws' }]}
                      onOpen={() => router.push(`/league/${siblingLeague.id}/team/${standing.teamId}`)}
                      isLast={index === siblingStandings.length - 1}
                    />
                  )
                })}
              </CardContent>
            </Card>
          </div>
        )}

        {/* Sibling conference fixtures */}
        {isConference && siblingLeague && siblingFixtures.length > 0 && (
          <div className="mb-6">
            <h2 className="section-heading mb-3">{siblingConferenceName} Fixtures</h2>
            <Card>
              <CardContent className="p-0">
                {siblingFixtures.map((match, index) => (
                  <div key={match.id} className={`flex items-center justify-between px-4 py-2.5 text-sm ${index < siblingFixtures.length - 1 ? 'border-b' : ''}`}>
                    <span className="min-w-0 font-medium break-words sm:truncate flex-1">{match.homeTeam.name}</span>
                    <span className="px-3 text-center shrink-0">
                      {match.status === 'completed'
                        ? <span className="font-bold tabular-nums">{matchScore(match).join(' – ')}</span>
                        : <span className="text-xs text-muted-foreground">vs</span>
                      }
                    </span>
                    <span className="min-w-0 font-medium break-words sm:truncate flex-1 text-right">{match.awayTeam.name}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        )}

        {!playoffTournament && isCommissioner && league.leagueType !== 'knockout' && (
          <div id="playoffs" className="mt-6 scroll-mt-32">
            <button
              onClick={() => setShowStartPlayoffs(true)}
              className="w-full flex items-center justify-center gap-2 p-3 border border-dashed rounded-lg text-sm text-muted-foreground hover:text-foreground hover:border-foreground/20 transition-colors"
            >
              <Trophy className="h-4 w-4" />
              Seed playoffs
            </button>
          </div>
        )}

        {/* Modals */}
        {settingsOpen && isCommissioner && leagueSettings && (
          <LeagueSettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            leagueId={leagueId}
            currentSettings={leagueSettings}
            totalWeeks={league.totalWeeks}
            onSave={() => { setSettingsOpen(false); loadLeagueData(viewingWeek) }}
          />
        )}

        <StartPlayoffsModal
          open={showStartPlayoffs}
          onOpenChange={setShowStartPlayoffs}
          leagueId={leagueId}
          leagueName={league.name}
          ranked={rankedStandings.map(({ row, record }) => ({ id: row.teamId, name: row.team.name, record: seasonRecord(recordMode ? record : row) }))}
          onSeeded={setPlayoffTournament}
        />

        {selectedMatch && leagueSettings && (
          <MatchRecorderModal
            isOpen={!!selectedMatch}
            onClose={() => setSelectedMatch(null)}
            match={selectedMatch}
            homeTeamPicks={homeTeamPicks}
            awayTeamPicks={awayTeamPicks}
            currentUserTeamId={userTeamId}
            isCommissioner={isCommissioner}
            advanceTournamentBracket={league.leagueType === 'knockout'}
            onSuccess={() => { setSelectedMatch(null); loadLeagueData(viewingWeek); void queryClient.invalidateQueries({ queryKey: ['league-mvp'] }) }}
          />
        )}
      </div>
    </div>
  )
}
