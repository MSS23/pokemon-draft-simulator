'use client'

import { shownReplayUrl } from '@/lib/showdown-replay'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Trophy, Users, Calendar, Crown, Clock, CheckCircle, AlertTriangle, ExternalLink } from 'lucide-react'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LeagueService, type MatchConfirmationStatus } from '@/lib/league-service'
import { UserSessionService } from '@/lib/user-session'
import { matchScore } from '@/lib/league-standings'
import type { Match, League, Team, Standing, Pick } from '@/types'
import { format } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { createLogger } from '@/lib/logger'
import { getPokemonAnimatedUrl, advancePokemonImage } from '@/utils/pokemon'

const log = createLogger('MatchPage')

interface MatchDetails extends Match {
  league: League
  homeTeam: Team & { picks: Pick[] }
  awayTeam: Team & { picks: Pick[] }
}

export default function MatchDetailPage() {
  const params = useParams()
  const router = useRouter()
  const matchId = params.id as string

  const [match, setMatch] = useState<MatchDetails | null>(null)
  const [standings, setStandings] = useState<(Standing & { team: Team })[]>([])
  const [submissionStatus, setSubmissionStatus] = useState<{
    homeSubmitted: boolean; awaySubmitted: boolean
    confirmationStatus: 'none' | MatchConfirmationStatus
  }>({ homeSubmitted: false, awaySubmitted: false, confirmationStatus: 'none' })
  const [isLoading, setIsLoading] = useState(true)
  const [userId, setUserId] = useState<string | null>(null)

  useEffect(() => {
    const loadMatchData = async () => {
      try {
        const session = await UserSessionService.getSession()
        setUserId(session?.userId || null)

        // Load match details
        const matchData = await LeagueService.getMatch(matchId)
        if (!matchData) return

        // Load team picks
        if (!supabase) {
          throw new Error('Supabase not configured')
        }
        const { data: homePicks } = await supabase
          .from('picks')
          .select('*')
          .eq('team_id', matchData.homeTeam.id)
          .order('pick_order', { ascending: true })

        const { data: awayPicks } = await supabase
          .from('picks')
          .select('*')
          .eq('team_id', matchData.awayTeam.id)
          .order('pick_order', { ascending: true })

        const mapPicks = (rows: typeof homePicks): Pick[] =>
          (rows || []).map(p => ({
            id: p.id,
            draftId: p.draft_id,
            teamId: p.team_id,
            pokemonId: p.pokemon_id,
            pokemonName: p.pokemon_name,
            cost: p.cost,
            pickOrder: p.pick_order,
            round: p.round,
            createdAt: p.created_at,
          }))

        setMatch({
          ...matchData,
          homeTeam: { ...matchData.homeTeam, picks: mapPicks(homePicks) },
          awayTeam: { ...matchData.awayTeam, picks: mapPicks(awayPicks) }
        })

        // Load league standings and submission status
        const [standingsData, statusData] = await Promise.all([
          LeagueService.getStandings(matchData.leagueId),
          LeagueService.getMatchSubmissionStatus(matchId),
        ])
        setStandings(standingsData)
        setSubmissionStatus(statusData)
      } catch (error) {
        log.error('Failed to load match data:', error)
      } finally {
        setIsLoading(false)
      }
    }

    loadMatchData()
  }, [matchId])

  if (isLoading) {
    return <LoadingScreen title="Loading Match..." description="Fetching match details." />
  }

  if (!match) {
    return (
      <div className="mx-auto flex min-h-[65dvh] max-w-md items-center p-4">
        <Card>
          <CardHeader>
            <CardTitle>Match unavailable</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p role="alert" className="text-sm text-muted-foreground">
              We couldn’t load this match. Check the link or try again.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button className="min-h-11" onClick={() => window.location.reload()}>Try again</Button>
              <Button variant="outline" className="min-h-11" onClick={() => router.push('/dashboard')}>Dashboard</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const isUserHomeTeam = match.homeTeam.ownerId === userId
  const isUserAwayTeam = match.awayTeam.ownerId === userId
  const _userTeam = isUserHomeTeam ? match.homeTeam : isUserAwayTeam ? match.awayTeam : null
  const _opponentTeam = isUserHomeTeam ? match.awayTeam : isUserAwayTeam ? match.homeTeam : null

  const homeStanding = standings.find(s => s.teamId === match.homeTeam.id)
  const awayStanding = standings.find(s => s.teamId === match.awayTeam.id)

  return (
    <div className="min-h-screen bg-background pb-16 [overflow-wrap:anywhere]">
      <div className="page-container space-y-4 sm:space-y-6">
        {/* Back Button */}
        <Button variant="ghost" className="min-h-11" onClick={() => router.push(match.league.leagueType === 'knockout' ? `/tournament/${match.leagueId}` : '/dashboard')}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          {match.league.leagueType === 'knockout' ? 'Back to Tournament' : 'Back to Dashboard'}
        </Button>

        {/* Match Header */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <Trophy className="h-6 w-6 text-yellow-500" />
                <div>
                  <h1 className="page-title break-words">{match.homeTeam.name} vs {match.awayTeam.name}</h1>
                  <p className="text-sm text-muted-foreground">{match.league.name} • Week {match.weekNumber} • Match #{match.matchNumber}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant={match.status === 'completed' ? 'default' : 'outline'}>
                  {match.status.replace('_', ' ').toUpperCase()}
                </Badge>
                <Badge variant="outline">{match.battleFormat.replace(/^best_of_/, 'Best of ').replace(/_/g, ' ')}</Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {/* Matchup Display */}
            <div className="grid grid-cols-[1fr_auto_1fr] gap-2 sm:gap-8 items-center my-4 sm:my-6">
              {/* Home Team */}
              <div className="text-center">
                <div className={`text-lg sm:text-3xl font-bold tracking-tight mb-2 line-clamp-2 break-words ${isUserHomeTeam ? 'text-primary' : 'text-foreground'}`}>
                  {match.homeTeam.name}
                </div>
                {isUserHomeTeam && (
                  <Badge className="bg-primary text-primary-foreground mb-2 whitespace-normal">Your Team</Badge>
                )}
                {homeStanding && (
                  <p className="text-sm text-muted-foreground">
                    {homeStanding.wins}W - {homeStanding.losses}L
                    {homeStanding.rank && <span className="block sm:inline"><span className="hidden sm:inline"> • </span>Rank {homeStanding.rank}</span>}
                  </p>
                )}
              </div>

              {/* Score / VS */}
              <div className="text-center">
                {match.status === 'completed' ? (
                  <>
                    <div className="text-2xl sm:text-5xl font-bold text-foreground">
                      {matchScore(match).join(' - ')}
                    </div>
                  </>
                ) : (
                  <div className="text-2xl sm:text-4xl font-semibold text-muted-foreground">VS</div>
                )}
              </div>

              {/* Away Team */}
              <div className="text-center">
                <div className={`text-lg sm:text-3xl font-bold tracking-tight mb-2 line-clamp-2 break-words ${isUserAwayTeam ? 'text-primary' : 'text-foreground'}`}>
                  {match.awayTeam.name}
                </div>
                {isUserAwayTeam && (
                  <Badge className="bg-primary text-primary-foreground mb-2 whitespace-normal">Your Team</Badge>
                )}
                {awayStanding && (
                  <p className="text-sm text-muted-foreground">
                    {awayStanding.wins}W - {awayStanding.losses}L
                    {awayStanding.rank && <span className="block sm:inline"><span className="hidden sm:inline"> • </span>Rank {awayStanding.rank}</span>}
                  </p>
                )}
              </div>

              {/* Full-width row: inside the narrow score column the pill wrapped to three lines on phones. */}
              {match.status === 'completed' && match.winnerTeamId && (
                <div className="col-span-3 flex justify-center">
                  <Badge className="bg-yellow-500 text-yellow-950 max-w-full">
                    <Crown className="h-3 w-3 mr-1 shrink-0" />
                    <span className="truncate">{match.winnerTeamId === match.homeTeam.id ? match.homeTeam.name : match.awayTeam.name} Wins</span>
                  </Badge>
                </div>
              )}
            </div>

            {/* Showdown Replays */}
            {(() => {
              const notes = typeof match.notes === 'string' ? LeagueService.parseMatchNotes(match.notes) : match.notes
              // Participant links live in each side's submission; commissioner links at top level.
              const subs = (notes?.submissions ?? {}) as Record<string, { replayUrls?: Record<string, string> }>
              const urls = Object.entries({
                ...subs.home?.replayUrls,
                ...subs.away?.replayUrls,
                ...(notes?.replayUrls as Record<string, string> | undefined),
              }).flatMap(([game, url]) => { const shown = shownReplayUrl(url); return shown ? [[game, shown]] : [] })
              if (urls.length === 0) return null
              return (
                <div className="flex flex-col items-center gap-1 mt-3">
                  <span className="text-xs font-medium text-muted-foreground">Showdown Replays</span>
                  <div className="flex flex-wrap gap-2">
                    {urls.map(([game, url]) => (
                      <a
                        key={game}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex min-h-11 items-center gap-1 px-2 text-sm text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Game {game} Replay
                      </a>
                    ))}
                  </div>
                </div>
              )
            })()}

            {/* Match Date */}
            {match.scheduledDate && (
              <div className="flex items-center justify-center gap-2 text-slate-600 dark:text-slate-400 mt-4">
                <Calendar className="h-4 w-4" />
                {format(new Date(match.scheduledDate), 'EEEE, MMMM d, yyyy • h:mm a')}
              </div>
            )}

            {/* Submission Status */}
            {match.status !== 'completed' && submissionStatus.confirmationStatus !== 'none' && (
              <div className="flex items-center justify-center gap-3 mt-4 p-3 bg-muted/50 rounded-lg">
                {submissionStatus.confirmationStatus === 'pending' && (
                  <>
                    <Clock className="h-4 w-4 text-yellow-500" />
                    <span className="text-sm">
                      Waiting for {!submissionStatus.homeSubmitted ? 'home' : 'away'} team to submit result
                    </span>
                  </>
                )}
                {submissionStatus.confirmationStatus === 'awaiting_approval' && (
                  <>
                    <Clock className="h-4 w-4 text-yellow-500" />
                    <span className="text-sm">Both teams agree. Waiting for the commissioner to approve.</span>
                  </>
                )}
                {submissionStatus.confirmationStatus === 'disputed' && (
                  <>
                    <AlertTriangle className="h-4 w-4 text-red-500" />
                    <span className="text-sm text-red-600 dark:text-red-400">
                      Results disputed - both teams submitted different scores
                    </span>
                  </>
                )}
              </div>
            )}
            {match.status === 'completed' && submissionStatus.confirmationStatus === 'confirmed' && (
              <div className="flex items-center justify-center gap-2 mt-3">
                <CheckCircle className="h-4 w-4 text-green-500" />
                <span className="text-xs text-green-600 dark:text-green-400">Both teams confirmed this result</span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Tabs: Teams & Standings */}
        <Tabs defaultValue="teams" className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-2 max-w-md [&>button]:min-h-11">
            <TabsTrigger value="teams">Teams</TabsTrigger>
            <TabsTrigger value="standings">Standings</TabsTrigger>
          </TabsList>

          {/* Teams Tab */}
          <TabsContent value="teams" className="mt-6">
            <div className="grid md:grid-cols-2 gap-6">
              {/* Home Team Roster */}
              <TeamRoster
                team={match.homeTeam}
                isUserTeam={isUserHomeTeam}
                title={`${match.homeTeam.name} Roster`}
              />

              {/* Away Team Roster */}
              <TeamRoster
                team={match.awayTeam}
                isUserTeam={isUserAwayTeam}
                title={`${match.awayTeam.name} Roster`}
              />
            </div>
          </TabsContent>

          {/* Standings Tab */}
          <TabsContent value="standings" className="mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <Trophy className="h-5 w-5 text-yellow-500" />
                  League Standings
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50">
                        <th className="text-left py-2 px-1 sm:px-3 whitespace-nowrap">Rank</th>
                        <th className="text-left py-2 px-1 sm:px-3">Team</th>
                        <th className="text-right py-2 px-1 sm:px-3">W</th>
                        <th className="text-right py-2 px-1 sm:px-3">L</th>
                        <th className="text-right py-2 px-1 sm:px-3">D</th>
                        <th className="text-right py-2 px-1 sm:px-3 hidden sm:table-cell">PF</th>
                        <th className="text-right py-2 px-1 sm:px-3 hidden sm:table-cell">PA</th>
                        <th className="text-right py-2 px-1 sm:px-3 hidden sm:table-cell">Diff</th>
                        {standings.some(s => s.currentStreak) && (
                          <th className="text-center py-2 px-1 sm:px-3 hidden sm:table-cell">Streak</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {standings.map((standing, index) => {
                        const isCurrentTeam = standing.teamId === match.homeTeam.id || standing.teamId === match.awayTeam.id
                        return (
                          <tr
                            key={standing.id}
                            className={`border-b hover:bg-muted/50 ${
                              isCurrentTeam ? 'bg-blue-50 dark:bg-blue-950/20' : ''
                            }`}
                          >
                            <td className="py-3 px-1 sm:px-3 text-left font-semibold">{standing.rank || index + 1}</td>
                            <td className="py-3 px-1 sm:px-3 font-medium">{standing.team.name}</td>
                            <td className="py-3 px-1 sm:px-3 text-right tabular-nums">{standing.wins}</td>
                            <td className="py-3 px-1 sm:px-3 text-right tabular-nums">{standing.losses}</td>
                            <td className="py-3 px-1 sm:px-3 text-right tabular-nums">{standing.draws}</td>
                            <td className="py-3 px-1 sm:px-3 text-right tabular-nums hidden sm:table-cell">{standing.pointsFor}</td>
                            <td className="py-3 px-1 sm:px-3 text-right tabular-nums hidden sm:table-cell">{standing.pointsAgainst}</td>
                            <td className={`py-3 px-1 sm:px-3 text-right tabular-nums font-semibold hidden sm:table-cell ${
                              standing.pointDifferential > 0 ? 'text-green-600' :
                              standing.pointDifferential < 0 ? 'text-red-600' : ''
                            }`}>
                              {standing.pointDifferential > 0 ? '+' : ''}{standing.pointDifferential}
                            </td>
                            {standings.some(s => s.currentStreak) && (
                              <td className="py-3 px-1 sm:px-3 text-center hidden sm:table-cell">
                                {standing.currentStreak && (
                                  <Badge variant={standing.currentStreak.startsWith('W') ? 'default' : 'destructive'}>
                                    {standing.currentStreak}
                                  </Badge>
                                )}
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

function TeamRoster({ team, isUserTeam, title }: { team: Team & { picks: Pick[] }, isUserTeam: boolean, title: string }) {
  return (
    <Card className={isUserTeam ? 'border-primary border-2' : ''}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Users className="h-5 w-5" />
          {title}
          {isUserTeam && <Badge className="bg-primary text-primary-foreground">Your Team</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {team.picks.length === 0 ? (
          <p className="text-center text-muted-foreground py-4">No Pokémon drafted</p>
        ) : (
          <div className="space-y-2">
            {team.picks.map((pick, index) => (
              <div
                key={pick.id}
                className="flex items-center gap-2 justify-between p-2 sm:p-3 bg-muted/50 rounded-lg"
              >
                <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                  <span className="text-sm font-semibold text-muted-foreground w-6">#{index + 1}</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getPokemonAnimatedUrl(pick.pokemonId, pick.pokemonName)}
                    alt={pick.pokemonName}
                    className="w-10 h-10 shrink-0 pixelated"
                    loading="lazy"
                    onError={(e) => { advancePokemonImage(e.currentTarget, pick.pokemonId, pick.pokemonName) }}
                  />
                  <span className="font-medium text-sm sm:text-base capitalize">{pick.pokemonName}</span>
                </div>
                <Badge variant="outline">{pick.cost} pts</Badge>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
