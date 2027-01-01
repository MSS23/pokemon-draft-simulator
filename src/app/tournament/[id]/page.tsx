'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { KnockoutService } from '@/lib/knockout-service'
import { getFormatById } from '@/lib/formats'
import { MatchRecorderModal } from '@/components/league/MatchRecorderModal'
// COST: bracket is render-conditional on tournament state — keep its chunk
// out of the initial bundle.
const PlayoffBracket = dynamic(
  () => import('@/components/league/PlayoffBracket').then(m => m.PlayoffBracket, loadFailed),
  { ssr: false }
)
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { loadFailed } from '@/components/ui/load-failed'
import { LoadingScreen } from '@/components/ui/loading-states'
import { buildTeamColorMap } from '@/utils/team-colors'
import { useAuth } from '@/contexts/AuthContext'
import { UserSessionService } from '@/lib/user-session'
import { copyText } from '@/lib/copy-text'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { createLogger } from '@/lib/logger'
import { TeamSheetService, type TeamSheet } from '@/lib/teamsheet-service'
import { TeamSheetModal } from '@/components/tournament/TeamSheetModal'
import { TeamSheetView } from '@/components/tournament/TeamSheetView'
import { TournamentMatchView } from '@/components/tournament/TournamentMatchView'
import {
  ArrowLeft, Trophy, Swords, Copy, Check, Crown, Users, Play, Loader2, FileText, ClipboardList, Eye,
  AlertCircle, RefreshCw,
} from 'lucide-react'
import type { League, Match, Team, Pick } from '@/types'
import { sentResults, sentResultsText, shouldPollTournament, type Tournament } from '@/lib/tournament-service'

const log = createLogger('TournamentPage')
const TOURNAMENT_REQUEST_TIMEOUT_MS = 12_000

async function withTournamentTimeout<T>(request: PromiseLike<T>, message: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), TOURNAMENT_REQUEST_TIMEOUT_MS)
  })

  try {
    return await Promise.race([Promise.resolve(request), timeout])
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

export default function TournamentPage() {
  const params = useParams()
  const router = useRouter()
  const tournamentId = params.id as string

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [tournament, setTournament] = useState<Tournament | null>(null)
  const [matches, setMatches] = useState<(Match & { homeTeam: Team; awayTeam: Team })[]>([])
  const [teamPicks, setTeamPicks] = useState<Record<string, Pick[]>>({})
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copiedCode, setCopiedCode] = useState(false)

  // Lobby state
  const [lobbyPlayers, setLobbyPlayers] = useState<{ id: string; name: string; ownerId: string | null }[]>([])
  const [isLobby, setIsLobby] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [roomCode, setRoomCode] = useState<string | null>(null)

  // Team sheets
  const [teamSheets, setTeamSheets] = useState<Record<string, TeamSheet>>({})
  const [showSheetModal, setShowSheetModal] = useState(false)
  const [viewingSheet, setViewingSheet] = useState<{ name: string; sheet: TeamSheet; teamId: string } | null>(null)

  // Match recorder
  const [selectedMatch, setSelectedMatch] = useState<(Match & { homeTeam: Team; awayTeam: Team }) | null>(null)
  const [homeTeamPicks, setHomeTeamPicks] = useState<Pick[]>([])
  const [awayTeamPicks, setAwayTeamPicks] = useState<Pick[]>([])

  // OTS Match View (player-facing)
  const [viewingMatch, setViewingMatch] = useState<(Match & { homeTeam: Team; awayTeam: Team }) | null>(null)
  const loadInFlightRef = useRef(false)
  const hasLoadedRef = useRef(false)
  const reloadQueuedRef = useRef(false)
  const loadDataRef = useRef<((showLoading?: boolean) => Promise<void>) | null>(null)

  const { user } = useAuth()
  const players = isLobby ? lobbyPlayers : league?.teams
  const userTeamId = user?.id ? players?.find(player => player.ownerId === user.id)?.id ?? null : null

  const loadData = useCallback(async (showLoading = true) => {
    // Prevent overlapping requests when a slow network crosses the lobby's
    // refresh interval. Overlaps were multiplying Clerk and PostgREST calls.
    if (loadInFlightRef.current) {
      // A full load skipped here is the one that follows sign-in resolving: it
      // must still run, or "your team" and commissioner stay unset.
      if (showLoading) reloadQueuedRef.current = true
      return
    }
    loadInFlightRef.current = true

    try {
      if (showLoading) {
        setIsLoading(true)
        setError(null)
      }

      // First try loading as an active tournament
      const data = await withTournamentTimeout(
        KnockoutService.getFullTournament(tournamentId),
        'The tournament service took too long to respond. Check your connection and try again.',
      )

      if (data) {
        // Active tournament with bracket
        setLeague(data.league)
        setTournament(data.tournament)
        setMatches(data.matches)
        setIsLobby(false)

        // Load team rosters
        const teamIds = data.league.teams.map(t => t.id)
        const picks = await withTournamentTimeout(
          KnockoutService.getTeamPicks(teamIds),
          'Player rosters took too long to load.',
        )
        setTeamPicks(picks)

        // Get room code from settings
        const settings = data.league.settings as Record<string, unknown>
        if (settings?.roomCode) setRoomCode(settings.roomCode as string)

        // Load team sheets
        try {
          const sheets = await withTournamentTimeout(
            TeamSheetService.getAllTeamSheets(data.league.draftId),
            'Team sheets took too long to load.',
          )
          setTeamSheets(sheets)
        } catch { /* ignore */ }

      } else {
        // Might be a lobby (no bracket yet) — try loading league directly
        const { supabase } = await import('@/lib/supabase')
        if (!supabase) { setError('Not connected'); return }

        const { data: leagueRow, error: leagueError } = await withTournamentTimeout(supabase
          .from('leagues')
          .select('*')
          .eq('id', tournamentId)
          .maybeSingle(), 'The tournament lobby took too long to load.')

        if (leagueError) throw leagueError
        if (!leagueRow) { setError('Tournament not found'); return }

        const settings = (leagueRow.settings ?? {}) as Record<string, unknown>
        const code = settings.roomCode as string | undefined

        if (leagueRow.status === 'scheduled' && code) {
          // It's a lobby
          setIsLobby(true)
          setRoomCode(code)

          // Load players from teams table via draft
          const { data: teamRows, error: teamsError } = await withTournamentTimeout(supabase
            .from('teams')
            .select('id, name, owner_id')
            .eq('draft_id', leagueRow.draft_id)
            .order('draft_order'), 'The tournament player list took too long to load.')

          if (teamsError) throw teamsError
          setLobbyPlayers(teamRows?.map(t => ({ id: t.id, name: t.name, ownerId: t.owner_id })) || [])

          // Load team sheets
          try {
            const sheets = await withTournamentTimeout(
              TeamSheetService.getAllTeamSheets(leagueRow.draft_id),
              'Team sheets took too long to load.',
            )
            setTeamSheets(sheets)
          } catch { /* ignore */ }

          // Create a minimal league object for display
          setLeague({
            id: leagueRow.id,
            draftId: leagueRow.draft_id,
            name: leagueRow.name,
            leagueType: leagueRow.league_type,
            seasonNumber: leagueRow.season_number,
            status: leagueRow.status,
            startDate: leagueRow.start_date,
            endDate: leagueRow.end_date,
            currentWeek: leagueRow.current_week,
            totalWeeks: leagueRow.total_weeks,
            settings: leagueRow.settings,
            createdAt: leagueRow.created_at,
            updatedAt: leagueRow.updated_at,
            teams: [],
          })
        } else {
          setError('Tournament not found')
          return
        }
      }

      // Check commissioner
      let userId = user?.id
      if (!userId) {
        try {
          const session = await UserSessionService.getOrCreateSession()
          userId = session.userId
        } catch { /* ignore */ }
      }
      if (userId) {
        const result = await withTournamentTimeout(
          KnockoutService.isCommissioner(tournamentId, userId),
          'Tournament permissions took too long to load.',
        )
        setIsCommissioner(result)
      }
      hasLoadedRef.current = true
    } catch (err) {
      log.error('Error loading tournament:', err)
      if (showLoading || !hasLoadedRef.current) {
        setError(friendlyError(err, 'Could not load this tournament. Check your connection and try again.'))
      }
    } finally {
      loadInFlightRef.current = false
      if (showLoading) setIsLoading(false)
      if (reloadQueuedRef.current) {
        reloadQueuedRef.current = false
        void loadDataRef.current?.(false)
      }
    }
  }, [tournamentId, user?.id])

  useEffect(() => {
    loadDataRef.current = loadData
    void loadData(true)
  }, [loadData])

  // Poll the lobby for new players and the live bracket for results other people record
  const shouldPoll = shouldPollTournament(isLobby, league?.status, !!tournament?.winner)
  useEffect(() => {
    if (!shouldPoll) return
    const interval = setInterval(() => { void loadData(false) }, 5000)
    return () => clearInterval(interval)
  }, [shouldPoll, loadData])

  const handleCopyCode = async () => {
    if (!roomCode) return
    if (!await copyText(roomCode, 'the room code')) return
    setCopiedCode(true)
    setTimeout(() => setCopiedCode(false), 2000)
  }

  const handleStart = useCallback(async () => {
    if (!user) return
    setIsStarting(true)
    try {
      const response = await fetch('/api/tournament/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId: tournamentId }),
      })
      const result = await response.json().catch(() => ({})) as { error?: string; convertedToSingle?: boolean }
      if (!response.ok) throw new Error(result.error || 'Could not start tournament')
      if (result.convertedToSingle) {
        notify.success('Tournament Started!', 'Converted to a production-ready single-elimination bracket')
      } else {
        notify.success('Tournament Started!', 'Bracket generated')
      }
      await loadData(false)
    } catch (err) {
      log.error('Failed to start tournament:', err)
      notify.error('Failed', friendlyError(err, 'Could not start tournament'))
    } finally {
      setIsStarting(false)
    }
  }, [user, tournamentId, loadData])

  // F-03: start's active branch idempotently reconciles league_teams and matches with the bracket.
  const [isResyncing, setIsResyncing] = useState(false)
  const handleResync = useCallback(async () => {
    setIsResyncing(true)
    try {
      const response = await fetch('/api/tournament/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId: tournamentId }),
      })
      const result = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not re-sync bracket')
      notify.success('Bracket Re-synced', 'Teams and matches reconciled with the bracket')
      await loadData(false)
    } catch (err) {
      log.error('Failed to re-sync bracket:', err)
      notify.error('Failed', friendlyError(err, 'Could not re-sync bracket'))
    } finally {
      setIsResyncing(false)
    }
  }, [tournamentId, loadData])

  // F-03: a DB match can be completed while its bracket match is still pending; re-report the DB winner to heal it.
  const [healingMatchId, setHealingMatchId] = useState<string | null>(null)
  const handleHealMatch = useCallback(async (match: Match & { homeTeam: Team; awayTeam: Team }) => {
    if (!match.winnerTeamId) return
    setHealingMatchId(match.id)
    try {
      await KnockoutService.reportResult(tournamentId, match.id, match.winnerTeamId, {
        home: match.homeScore,
        away: match.awayScore,
      })
      notify.success('Match Recorded', 'Bracket updated')
      await loadData(false)
    } catch (err) {
      log.error('Failed to heal bracket match:', err)
      notify.error('Failed', friendlyError(err, 'Could not record result'))
    } finally {
      setHealingMatchId(null)
    }
  }, [tournamentId, loadData])

  const handleRecordMatch = useCallback((match: Match & { homeTeam: Team; awayTeam: Team }) => {
    setHomeTeamPicks(teamPicks[match.homeTeamId] || [])
    setAwayTeamPicks(teamPicks[match.awayTeamId] || [])
    setSelectedMatch(match)
  }, [teamPicks])

  const handleMatchRecorded = useCallback(async () => {
    if (!selectedMatch) return
    setSelectedMatch(null)
    try {
      await loadData()
      notify.success('Match Recorded', 'Bracket updated')
    } catch (err) {
      log.error('Error updating bracket:', err)
    }
  }, [selectedMatch, loadData])

  /** Open the OTS match view for a player's match */
  const handleViewMatch = useCallback((match: Match & { homeTeam: Team; awayTeam: Team }) => {
    setViewingMatch(match)
  }, [])

  const activeMatches = useMemo(() => {
    if (!tournament) return []
    return matches.filter(m => m.status === 'scheduled' || m.status === 'in_progress')
  }, [tournament, matches])

  const completedMatches = useMemo(() => {
    return matches.filter(m => m.status === 'completed')
  }, [matches])

  const teamColorMap = useMemo(() => {
    if (!league) return new Map<string, { bg: string; text: string; border: string }>()
    const teamIds = isLobby
      ? lobbyPlayers.map(p => p.id)
      : league.teams.map(t => t.id)
    return buildTeamColorMap(teamIds)
  }, [league, isLobby, lobbyPlayers])

  if (isLoading) {
    return <LoadingScreen title="Loading Tournament..." description="Fetching tournament data." />
  }

  if (error || !league) {
    return (
      <div className="min-h-screen bg-background pokemon-bg flex items-center justify-center p-4">
        <Card className="w-full max-w-md border-destructive/30">
          <CardHeader className="space-y-3">
            <div className="h-11 w-11 rounded-full bg-destructive/10 text-destructive flex items-center justify-center">
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <CardTitle>Tournament unavailable</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm leading-6 text-muted-foreground">
              {error || 'Tournament not found'}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button onClick={() => { void loadData(true) }} className="min-h-11">
                <RefreshCw className="h-4 w-4 mr-2" aria-hidden="true" />Try again
              </Button>
              <Button variant="outline" onClick={() => router.push('/dashboard')} className="min-h-11">
                <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />Dashboard
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const formatId = (league.settings as Record<string, unknown>)?.formatId as string | undefined
  const tournamentFormat = formatId ? getFormatById(formatId) : null
  const tournamentType = (league.settings as Record<string, unknown>)?.tournamentType as string | undefined

  // ═══════════════════ LOBBY VIEW ═══════════════════
  if (isLobby) {
    return (
      <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
        <div className="page-narrow">
          {/* Header */}
          <div className="flex flex-wrap items-center gap-3 mb-5">
            <Button variant="ghost" size="icon" aria-label="Back to dashboard" className="shrink-0 h-11 w-11" onClick={() => router.push('/dashboard')}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="flex-1 min-w-0 basis-[calc(100%-4rem)] sm:basis-0">
              <h1 className="page-title [overflow-wrap:anywhere]">{league.name}</h1>
              <div className="flex flex-wrap items-center gap-2 mt-0.5">
                {tournamentFormat && <Badge variant="outline">{tournamentFormat.shortName}</Badge>}
                {tournamentType && (
                  <Badge variant="secondary" className="text-[10px] capitalize">
                    {tournamentType.replace('-', ' ')}
                  </Badge>
                )}
                <Badge variant="outline" className="text-yellow-600 border-yellow-500/30">Waiting for players</Badge>
              </div>
            </div>
          </div>

          {/* Room Code */}
          <Card className="mb-4 border-2 border-primary/30 bg-primary/5">
            <CardContent className="py-5 text-center space-y-2">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Room Code</p>
              <button
                onClick={handleCopyCode}
                className="min-h-11 text-3xl sm:text-4xl font-mono slashed-zero font-bold tracking-[0.3em] hover:text-primary transition-colors"
              >
                {roomCode}
              </button>
              <p className="text-xs text-muted-foreground">
                {copiedCode ? (
                  <span className="text-green-500 flex items-center justify-center gap-1">
                    <Check className="h-3 w-3" /> Copied!
                  </span>
                ) : (
                  'Tap to copy — share with players'
                )}
              </p>
            </CardContent>
          </Card>

          {/* Players */}
          <Card className="mb-4">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-primary" />
                Players
                <Badge variant="outline" className="ml-auto">{lobbyPlayers.length}/32</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {lobbyPlayers.map((player, i) => {
                const colors = teamColorMap.get(player.id)
                return (
                  <div key={player.id} className="flex items-center gap-1.5 sm:gap-3 p-2 sm:p-2.5 border rounded-lg">
                    <div className={`w-2 h-8 rounded-full shrink-0 ${colors?.bg || 'bg-muted'}`} />
                    <span className="text-xs text-muted-foreground font-mono w-5 shrink-0">{i + 1}</span>
                    <span className="font-medium text-sm flex-1 min-w-0 [overflow-wrap:anywhere]">{player.name}</span>
                    {teamSheets[player.id] ? (
                      <Button variant="ghost" size="sm" className="min-h-11 text-xs px-2" onClick={(e) => { e.stopPropagation(); setViewingSheet({ name: player.name, sheet: teamSheets[player.id], teamId: player.id }) }}>
                        <FileText className="h-3 w-3 mr-0.5 text-green-500" />Team
                      </Button>
                    ) : (
                      <Badge variant="outline" size="sm" className="text-[10px] text-muted-foreground">No team</Badge>
                    )}
                    {i === 0 && (
                      <Badge variant="outline" size="sm" className="text-amber-500 border-amber-500/30">
                        <Crown className="h-3 w-3 mr-0.5" /> Host
                      </Badge>
                    )}
                  </div>
                )
              })}

              {lobbyPlayers.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-4">No players yet</p>
              )}
            </CardContent>
          </Card>

          {/* Submit Team Sheet */}
          {userTeamId && (
            <Card className="mb-4">
              <CardContent className="py-4 flex flex-col gap-3 sm:flex-row sm:items-center justify-between [&>button]:min-h-11">
                <div className="flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-primary" />
                  <div>
                    <p className="text-sm font-medium">Open Team Sheet</p>
                    <p className="text-xs text-muted-foreground">
                      {teamSheets[userTeamId] ? `${teamSheets[userTeamId].length} Pokemon submitted` : 'Submit your team before the tournament starts'}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant={teamSheets[userTeamId] ? 'outline' : 'default'} onClick={() => setShowSheetModal(true)}>
                  {teamSheets[userTeamId] ? 'Edit Team' : 'Submit Team'}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Start Button */}
          {tournamentType === 'double-elimination' && isCommissioner && (
            <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <p className="leading-5 text-muted-foreground">
                  This lobby was created with the old unfinished double-elimination option. Starting it will safely
                  convert it to the tested single-elimination bracket so every round can complete.
                </p>
              </div>
            </div>
          )}
          {isCommissioner && (
            <Button
              className="w-full h-auto min-h-12 text-sm sm:text-base whitespace-normal"
              onClick={handleStart}
              disabled={isStarting || lobbyPlayers.length < 2}
            >
              {isStarting ? (
                <><Loader2 className="h-5 w-5 mr-2 animate-spin" />Generating Bracket...</>
              ) : lobbyPlayers.length < 2 ? (
                <><Users className="h-5 w-5 mr-2" />Need at least 2 players</>
              ) : (
                <><Play className="h-5 w-5 mr-2" />{tournamentType === 'double-elimination' ? 'Convert & Start' : 'Start Tournament'} ({lobbyPlayers.length} players)</>
              )}
            </Button>
          )}

          {!isCommissioner && (
            <div className="text-center text-sm text-muted-foreground py-4">
              Waiting for the host to start the tournament...
            </div>
          )}

          {/* Modals */}
          {showSheetModal && userTeamId && (
            <TeamSheetModal
              key={userTeamId}
              isOpen={showSheetModal}
              onClose={() => setShowSheetModal(false)}
              draftId={league.draftId}
              teamId={userTeamId}
              existingSheet={teamSheets[userTeamId]}
              onSubmitted={loadData}
            />
          )}
          {viewingSheet && (
            <TeamSheetView
              isOpen={!!viewingSheet}
              onClose={() => setViewingSheet(null)}
              playerName={viewingSheet.name}
              sheet={viewingSheet.sheet}
              isOwner={viewingSheet.teamId === userTeamId}
            />
          )}
        </div>
      </div>
    )
  }

  // ═══════════════════ ACTIVE TOURNAMENT VIEW ═══════════════════
  const currentRoundName = tournament?.rounds.find(r =>
    r.matches.some(m => m.status === 'pending' || m.status === 'in-progress')
  )?.name || (tournament?.status === 'completed' ? 'Complete' : 'Round 1')

  return (
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      <div className="page-wide">

        {/* Header */}
        <div className="flex flex-wrap items-center gap-3 mb-5">
          <Button variant="ghost" size="icon" aria-label="Back to dashboard" className="shrink-0 h-11 w-11" onClick={() => router.push('/dashboard')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1 min-w-0 basis-[calc(100%-4rem)] sm:basis-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="page-title [overflow-wrap:anywhere] max-w-full">{league.name}</h1>
              {tournamentFormat && (
                <Badge variant="outline" className="whitespace-nowrap">{tournamentFormat.shortName}</Badge>
              )}
              {tournament?.status === 'completed' && (
                <Badge variant="default" className="bg-yellow-500 text-yellow-950">Complete</Badge>
              )}
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              {tournamentType ? tournamentType.replace('-', ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Knockout'} &middot; {league.teams.length} players &middot; {currentRoundName}
            </p>
          </div>
          {isCommissioner && league.status === 'active' && (
            <Button variant="outline" size="sm" className="min-h-11 shrink-0 text-xs" onClick={handleResync} disabled={isResyncing}>
              {isResyncing ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1" />}
              Re-sync bracket
            </Button>
          )}
          {roomCode && (
            <Button variant="ghost" size="sm" className="min-h-11 shrink-0 font-mono slashed-zero text-xs" onClick={handleCopyCode}>
              {copiedCode ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
              {roomCode}
            </Button>
          )}
        </div>

        {/* Champion Banner */}
        {tournament?.winner && (
          <Card className="mb-6 border-2 border-yellow-500/50 bg-gradient-to-r from-yellow-50 to-amber-50 dark:from-yellow-950/20 dark:to-amber-950/20">
            <CardContent className="py-4 flex items-center justify-center gap-3">
              <Crown className="h-6 w-6 shrink-0 text-yellow-500" />
              <p className="min-w-0 text-center text-muted-foreground">
                <span className="text-lg font-bold text-foreground break-words">{tournament.winner.name}</span>{' '}
                wins the tournament!
              </p>
              <Trophy className="h-6 w-6 shrink-0 text-yellow-500" />
            </CardContent>
          </Card>
        )}

        {/* Submit Team Sheet (active tournament) */}
        {userTeamId && !teamSheets[userTeamId] && !tournament?.winner && (
          <Card className="mb-4 border-primary/30">
            <CardContent className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center justify-between [&>button]:min-h-11">
              <p className="text-sm"><ClipboardList className="h-4 w-4 inline mr-1.5 text-primary" />Submit your open team sheet</p>
              <Button size="sm" onClick={() => setShowSheetModal(true)}>Submit Team</Button>
            </CardContent>
          </Card>
        )}

        {/* Bracket */}
        {tournament && <PlayoffBracket tournament={tournament} className="mb-6" />}

        {/* Open Team Sheets */}
        {Object.keys(teamSheets).length > 0 && (
          <Card className="mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-4 w-4 text-primary" />
                Open Team Sheets
                <Badge variant="outline" className="ml-auto">{Object.keys(teamSheets).length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {league.teams.filter(t => teamSheets[t.id]).map(team => {
                const sheet = teamSheets[team.id]
                const colors = teamColorMap.get(team.id)
                return (
                  <button
                    key={team.id}
                    onClick={() => setViewingSheet({ name: team.name, sheet, teamId: team.id })}
                    className="w-full flex flex-wrap items-center gap-1.5 sm:gap-3 p-2 sm:p-2.5 border rounded-lg hover:bg-muted/50 transition-colors text-left"
                  >
                    <div className={`w-1.5 h-8 rounded-full shrink-0 ${colors?.bg || 'bg-muted'}`} />
                    <span className="font-medium text-sm flex-1 min-w-0 truncate">{team.name}</span>
                    <div className="flex basis-full sm:basis-auto justify-center items-center gap-0.5 shrink-0">
                      {sheet.slice(0, 6).map((mon, i) => (
                        <PokemonSprite
                          key={i}
                          pokemonId="0"
                          pokemonName={mon.name}
                          className="w-7 h-7 object-contain"
                          lazy
                        />
                      ))}
                    </div>
                  </button>
                )
              })}
            </CardContent>
          </Card>
        )}

        {/* Active Matches */}
        {activeMatches.length > 0 && (
          <Card className="mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Swords className="h-4 w-4 text-red-500" />
                Upcoming Matches
                <Badge variant="outline" className="ml-auto">{activeMatches.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {activeMatches.map(match => {
                const homeColors = teamColorMap.get(match.homeTeamId)
                const awayColors = teamColorMap.get(match.awayTeamId)
                // Room-code tournaments have no picks — fall back to team sheets
                const sheetToPicks = (teamId: string) =>
                  (teamSheets[teamId] || []).map((mon, i) => ({
                    id: `${teamId}-sheet-${i}`,
                    pokemonId: '0',
                    pokemonName: mon.name,
                  }))
                const homePicks = (teamPicks[match.homeTeamId]?.length ? teamPicks[match.homeTeamId] : sheetToPicks(match.homeTeamId)) as Array<{ id: string; pokemonId: string; pokemonName: string }>
                const awayPicks = (teamPicks[match.awayTeamId]?.length ? teamPicks[match.awayTeamId] : sheetToPicks(match.awayTeamId)) as Array<{ id: string; pokemonId: string; pokemonName: string }>
                const sent = sentResults(match, userTeamId)

                return (
                  <div key={match.id} className="border rounded-lg overflow-hidden">
                    {/* Teams + Score bar */}
                    <div className="flex items-center justify-between px-3 py-2.5 bg-muted/30">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <div className={`w-1.5 h-6 rounded-full shrink-0 ${homeColors?.bg || 'bg-muted'}`} />
                        <span className="font-semibold text-sm [overflow-wrap:anywhere]">{match.homeTeam.name}</span>
                      </div>
                      <div className="px-3 shrink-0">
                        <Badge variant="outline" size="sm">vs</Badge>
                      </div>
                      <div className="flex items-center gap-2 flex-1 min-w-0 justify-end">
                        <span className="font-semibold text-sm [overflow-wrap:anywhere]">{match.awayTeam.name}</span>
                        <div className={`w-1.5 h-6 rounded-full shrink-0 ${awayColors?.bg || 'bg-muted'}`} />
                      </div>
                    </div>

                    {/* Rosters */}
                    <div className="grid grid-cols-2 gap-0 divide-x">
                      <div className="px-2.5 py-2 space-y-0.5">
                        {homePicks.slice(0, 6).map(pick => (
                          <div key={pick.id} className="flex items-center gap-1.5">
                            <PokemonSprite pokemonId={pick.pokemonId} pokemonName={pick.pokemonName} className="w-6 h-6 shrink-0 object-contain" lazy />
                            <span className="text-xs capitalize [overflow-wrap:anywhere]">{pick.pokemonName}</span>
                          </div>
                        ))}
                        {homePicks.length === 0 && <p className="text-xs text-muted-foreground py-1">No Pokemon</p>}
                      </div>
                      <div className="px-2.5 py-2 space-y-0.5">
                        {awayPicks.slice(0, 6).map(pick => (
                          <div key={pick.id} className="flex items-center gap-1.5 justify-end">
                            <span className="text-xs capitalize [overflow-wrap:anywhere]">{pick.pokemonName}</span>
                            <PokemonSprite pokemonId={pick.pokemonId} pokemonName={pick.pokemonName} className="w-6 h-6 shrink-0 object-contain" lazy />
                          </div>
                        ))}
                        {awayPicks.length === 0 && <p className="text-xs text-muted-foreground py-1 text-right">No Pokemon</p>}
                      </div>
                    </div>

                    {sent && (
                      <div className="border-t px-3 py-2 flex flex-wrap items-center gap-2 bg-primary/5">
                        <p role="status" className="text-sm flex-1 basis-48 min-w-0 [overflow-wrap:anywhere]">
                          {sentResultsText(sent, (userTeamId === match.homeTeamId ? match.awayTeam : match.homeTeam).name)}
                        </p>
                        {(sent.kind === 'confirm' || sent.kind === 'differ') && (
                          <Button size="sm" className="min-h-11 grow sm:grow-0" onClick={() => handleViewMatch(match)}>
                            {sent.noWinner ? 'Send your result' : sent.kind === 'confirm' ? 'Confirm or send yours' : 'Settle the result'}
                          </Button>
                        )}
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="border-t px-2 py-2 bg-muted/10 flex flex-wrap gap-2">
                      {/* Any player involved in this match can view OTS + record */}
                      {(userTeamId === match.homeTeamId || userTeamId === match.awayTeamId) && (
                        <Button
                          size="sm"
                          variant="default"
                          className="text-xs grow min-h-11 px-2"
                          onClick={() => handleViewMatch(match)}
                        >
                          <Eye className="h-3 w-3 mr-1" />
                          View Matchup
                        </Button>
                      )}
                      {/* Anyone NOT in the match can still view if they want */}
                      {userTeamId && userTeamId !== match.homeTeamId && userTeamId !== match.awayTeamId && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-xs grow min-h-11 px-2"
                          onClick={() => handleViewMatch(match)}
                        >
                          <Eye className="h-3 w-3 mr-1" />
                          View Teams
                        </Button>
                      )}
                      {isCommissioner && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-xs grow min-h-11 px-2"
                          onClick={() => handleRecordMatch(match)}
                        >
                          Record Result
                        </Button>
                      )}
                      <Button asChild size="sm" variant="ghost" className="text-xs grow min-h-11 px-2">
                        <Link href={`/match/${match.id}`} aria-label={`Match page: ${match.homeTeam.name} vs ${match.awayTeam.name}`}>Match page</Link>
                      </Button>
                    </div>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}

        {/* Completed Matches */}
        {completedMatches.length > 0 && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Trophy className="h-4 w-4 text-green-500" />
                Completed Matches
                <Badge variant="secondary" className="ml-auto">{completedMatches.length}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {completedMatches.map(match => {
                const homeColors = teamColorMap.get(match.homeTeamId)
                const awayColors = teamColorMap.get(match.awayTeamId)
                const roundInfo = tournament?.rounds.find(r =>
                  r.matches.some(m =>
                    (m.participant1?.teamId === match.homeTeamId && m.participant2?.teamId === match.awayTeamId) ||
                    (m.participant1?.teamId === match.awayTeamId && m.participant2?.teamId === match.homeTeamId)
                  )
                )
                const bracketPending = !!roundInfo?.matches.some(m =>
                  m.status !== 'completed' && (
                    (m.participant1?.teamId === match.homeTeamId && m.participant2?.teamId === match.awayTeamId) ||
                    (m.participant1?.teamId === match.awayTeamId && m.participant2?.teamId === match.homeTeamId)
                  )
                )

                return (
                  <div key={match.id} className="flex items-center justify-between p-2.5 border rounded-lg">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <div className={`w-1.5 h-5 rounded-full shrink-0 ${homeColors?.bg || 'bg-muted'}`} />
                      <span className={`text-sm line-clamp-2 break-words ${match.winnerTeamId === match.homeTeamId ? 'font-bold' : 'text-muted-foreground'}`}>
                        {match.homeTeam.name}
                      </span>
                    </div>
                    {/* Phones: the round badge sits under the score, so the names keep their width. */}
                    <div className="px-2 sm:px-3 text-center shrink-0 flex flex-col sm:flex-row items-center gap-1 sm:gap-2">
                      <span className="flex items-center gap-2">
                        <span className={`text-sm font-bold tabular-nums ${match.winnerTeamId === match.homeTeamId ? 'text-green-500' : ''}`}>
                          {match.homeScore}
                        </span>
                        <span className="text-xs text-muted-foreground">-</span>
                        <span className={`text-sm font-bold tabular-nums ${match.winnerTeamId === match.awayTeamId ? 'text-green-500' : ''}`}>
                          {match.awayScore}
                        </span>
                      </span>
                      {roundInfo && (
                        <Badge variant="outline" size="sm" className="text-[10px] sm:ml-1">
                          {roundInfo.name}
                        </Badge>
                      )}
                      <Link
                        href={`/match/${match.id}`}
                        aria-label={`Match page: ${match.homeTeam.name} vs ${match.awayTeam.name}`}
                        className="inline-flex min-h-11 items-center px-1 text-xs font-medium text-primary hover:underline"
                      >
                        Details
                      </Link>
                    </div>
                    <div className="flex items-center gap-2 flex-1 min-w-0 justify-end">
                      <span className={`text-sm line-clamp-2 break-words text-right ${match.winnerTeamId === match.awayTeamId ? 'font-bold' : 'text-muted-foreground'}`}>
                        {match.awayTeam.name}
                      </span>
                      <div className={`w-1.5 h-5 rounded-full shrink-0 ${awayColors?.bg || 'bg-muted'}`} />
                      {isCommissioner && bracketPending && match.winnerTeamId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-xs min-h-11 shrink-0"
                          onClick={() => handleHealMatch(match)}
                          disabled={healingMatchId === match.id}
                        >
                          Record Result
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}

        {/* Match Recorder Modal */}
        {selectedMatch && (
          <MatchRecorderModal
            isOpen={!!selectedMatch}
            onClose={() => setSelectedMatch(null)}
            match={selectedMatch}
            homeTeamPicks={homeTeamPicks}
            awayTeamPicks={awayTeamPicks}
            currentUserTeamId={userTeamId}
            isCommissioner={isCommissioner}
            advanceTournamentBracket
            onSuccess={handleMatchRecorded}
          />
        )}

        {/* Team Sheet Modals */}
        {showSheetModal && userTeamId && (
          <TeamSheetModal
            key={userTeamId}
            isOpen={showSheetModal}
            onClose={() => setShowSheetModal(false)}
            draftId={league.draftId}
            teamId={userTeamId}
            existingSheet={teamSheets[userTeamId]}
            onSubmitted={loadData}
          />
        )}
        {viewingSheet && (
          <TeamSheetView
            isOpen={!!viewingSheet}
            onClose={() => setViewingSheet(null)}
            playerName={viewingSheet.name}
            sheet={viewingSheet.sheet}
            isOwner={viewingSheet.teamId === userTeamId}
          />
        )}

        {/* OTS Match View */}
        {viewingMatch && (() => {
          const isUserHome = userTeamId === viewingMatch.homeTeamId
          const opponentTeamId = isUserHome ? viewingMatch.awayTeamId : viewingMatch.homeTeamId
          const opponentTeam = isUserHome ? viewingMatch.awayTeam : viewingMatch.homeTeam
          const yourTeam = isUserHome ? viewingMatch.homeTeam : viewingMatch.awayTeam
          const opponentSheet = teamSheets[opponentTeamId] || []
          const yourSheet = userTeamId ? teamSheets[userTeamId] : null
          const isParticipant = userTeamId === viewingMatch.homeTeamId || userTeamId === viewingMatch.awayTeamId

          return (
            <TournamentMatchView
              isOpen={!!viewingMatch}
              onClose={() => setViewingMatch(null)}
              match={matches.find(m => m.id === viewingMatch.id) ?? viewingMatch}
              opponentSheet={opponentSheet}
              opponentName={opponentTeam.name}
              yourName={yourTeam.name}
              yourSheet={yourSheet}
              canRecordResult={isParticipant}
              currentUserTeamId={userTeamId}
              onResultRecorded={loadData}
            />
          )
        })()}
      </div>
    </div>
  )
}
