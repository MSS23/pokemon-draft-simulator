'use client'

/**
 * Power Rankings Page
 *
 * Shows all teams ranked by overall power score,
 * considering record, form, and performance metrics.
 */

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { LeagueStatsService } from '@/lib/league-stats-service'
import { LoadingScreen } from '@/components/ui/loading-states'
import { TeamIcon } from '@/components/league/TeamIcon'
import type { LeagueSettings } from '@/types'
import { LeagueNav } from '@/components/league/LeagueNav'
import {
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  Minus,
  Trophy,
  Flame,
  Snowflake,
  Target,
  ChevronUp as VoteUp
} from 'lucide-react'
import type { AdvancedTeamStats, TeamFormIndicator } from '@/lib/league-stats-service'
import type { Team } from '@/types'
import { groupByDivision } from '@/lib/league-standings'
import { createLogger } from '@/lib/logger'
import { friendlyError } from '@/lib/friendly-error'
import { useAuth } from '@/contexts/AuthContext'
import { UserSessionService } from '@/lib/user-session'

const log = createLogger('LeagueRankingsPage')

interface PowerRanking {
  rank: number
  previousRank: number
  team: Team
  stats: AdvancedTeamStats
  form: TeamFormIndicator
  powerScore: number
  trend: 'up' | 'down' | 'same'
}

export default function PowerRankingsPage() {
  const params = useParams()
  const router = useRouter()
  const leagueId = params.id as string

  const [rankings, setRankings] = useState<PowerRanking[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [userVotes, setUserVotes] = useState<Record<string, number>>({})
  const [showVoting, setShowVoting] = useState(false)
  const [voteSubmitted, setVoteSubmitted] = useState(false)
  const [currentWeek, setCurrentWeek] = useState<number>(1)
  const [leagueSettings, setLeagueSettings] = useState<LeagueSettings | null>(null)
  const [leagueName, setLeagueName] = useState('')
  // Team ids in league order: the hub colours a team by this position, so this page does too.
  const [teamOrder, setTeamOrder] = useState<string[]>([])
  const [totalWeeks, setTotalWeeks] = useState(0)
  const [userTeamId, setUserTeamId] = useState<string | null>(null)
  const [view, setView] = useState<'division' | 'overall'>('division')

  const { user } = useAuth()

  const loadRankings = useCallback(async () => {
    try {
      setIsLoading(true)
      setError(null)

      const { supabase } = await import('@/lib/supabase')
      if (!supabase) throw new Error('Supabase not available')

      // Get league to find draft_id and current week
      const leagueResponse = await supabase
        .from('leagues')
        .select('draft_id, current_week, name, total_weeks, settings')
        .eq('id', leagueId)
        .maybeSingle()

      if (leagueResponse.error) throw leagueResponse.error
      const league = leagueResponse.data as { draft_id: string; current_week: number; name: string; total_weeks: number; settings: LeagueSettings | null } | null
      if (!league) throw new Error('League not found')

      setCurrentWeek(league.current_week || 1)
      setLeagueSettings(league.settings)
      setLeagueName(league.name || 'League')
      setTotalWeeks(league.total_weeks || 0)

      // Get all teams
      // Teams of THIS league: a split draft has two conferences on one draft_id.
      const teamsResponse = await supabase
        .from('league_teams')
        .select('team:teams(*)')
        .eq('league_id', leagueId)

      if (teamsResponse.error) throw teamsResponse.error
      const teams = ((teamsResponse.data ?? []) as unknown as { team: Team }[]).map(row => row.team).filter(Boolean)
      if (!teams || teams.length === 0) throw new Error('No teams found')
      setTeamOrder(teams.map(t => t.id))

      // Determine membership from raw rows (owner_id is snake_case in DB)
      let userId = user?.id
      if (!userId) {
        try {
          const session = await UserSessionService.getOrCreateSession()
          userId = session.userId
        } catch { /* guest, no membership */ }
      }
      if (userId) {
        const rawTeams = teams as unknown as Array<{ id: string; owner_id: string | null }>
        const myTeam = rawTeams.find(t => t.owner_id === userId)
        setUserTeamId(myTeam?.id || null)
      }

      // Load stats and form for each team
      const teamRankings = await Promise.all(
        teams.map(async (team) => {
          const [stats, form] = await Promise.all([
            LeagueStatsService.getAdvancedTeamStats(team.id),
            LeagueStatsService.getTeamForm(team.id)
          ])

          if (!stats || !form) return null

          // Calculate power score (0-100). A team with no completed matches
          // scores 0 — its flat defensiveRating of 100 used to catapult it
          // above every team that had actually played.
          const winRate = stats.matchesPlayed > 0 ? stats.wins / stats.matchesPlayed : 0
          const recentWinRate = form.last5Wins / Math.max(form.form.length, 1)

          const powerScore = stats.matchesPlayed === 0 ? 0 :
            (winRate * 30) +  // 30% weight on overall win rate
            (recentWinRate * 20) +  // 20% on recent form
            (stats.offensiveRating * 2.5) +  // 25% on offense
            (stats.defensiveRating * 2.5) +  // 25% on defense
            ((stats.pythagoreanExpectation) * 10) // 10% on expected wins

          return {
            rank: 0,  // Will be set after sorting
            previousRank: 0,
            team,
            stats,
            form,
            powerScore,
            trend: 'same' as const
          }
        })
      )

      // Filter nulls and sort by power score
      const validRankings = teamRankings
        .filter((r) => r !== null)
        .sort((a, b) => b!.powerScore - a!.powerScore)
        .map((ranking, index) => ({
          ...ranking!,
          rank: index + 1,
          previousRank: index + 1
        }))

      // Calculate trend (for now, use form as indicator)
      const finalRankings = validRankings.map(ranking => ({
        ...ranking,
        trend: ranking.form.formType === 'hot' ? 'up' as const :
               ranking.form.formType === 'cold' ? 'down' as const :
               'same' as const
      }))

      setRankings(finalRankings)
    } catch (err) {
      log.error('Error loading rankings:', err)
      setError(friendlyError(err, 'Failed to load rankings'))
    } finally {
      setIsLoading(false)
    }
  }, [leagueId, user?.id])

  useEffect(() => {
    loadRankings()
  }, [loadRankings])

  // Load previously submitted votes from localStorage
  useEffect(() => {
    if (leagueId) {
      const voteKey = `power-rankings-vote-${leagueId}-${currentWeek}`
      const saved = localStorage.getItem(voteKey)
      if (saved) {
        try {
          setUserVotes(JSON.parse(saved))
          setVoteSubmitted(true)
        } catch { /* ignore malformed data */ }
      }
    }
  }, [leagueId, currentWeek])

  if (isLoading) {
    return (
      <LoadingScreen
        title="Calculating Power Rankings..."
        description="Analyzing team performance and statistics."
      />
    )
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle><h1>Could not load the power rankings</h1></CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {error !== 'League not found' && <Button onClick={() => void loadRankings()} className="w-full">Try again</Button>}
            <Button variant="outline" onClick={() => router.push(`/league/${leagueId}`)} className="w-full">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to League
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  // league_teams returns raw rows, so the division is snake_case here.
  const divisionGroups = groupByDivision(rankings, r => (r.team as unknown as { division_name?: string | null }).division_name)

  const getTrendIcon = (trend: 'up' | 'down' | 'same') => {
    if (trend === 'up') return <TrendingUp className="h-4 w-4 text-green-500" />
    if (trend === 'down') return <TrendingDown className="h-4 w-4 text-red-500" />
    return <Minus className="h-4 w-4 text-gray-400" />
  }

  const getFormIcon = (formType: string) => {
    if (formType === 'hot') return <Flame className="h-4 w-4 text-red-500" />
    if (formType === 'cold') return <Snowflake className="h-4 w-4 text-blue-400" />
    return <Target className="h-4 w-4 text-gray-400" />
  }

  const renderRanking = (ranking: PowerRanking, index: number) => {
    const isFirst = index === 0
    return (
      <div
        key={ranking.team.id}
        className={`relative flex items-center gap-1.5 sm:gap-3 p-2 sm:p-3 rounded-lg border hover:bg-muted/50 transition-colors ${
          isFirst ? 'border-yellow-500/50 bg-yellow-500/5' : ''
        }`}
      >
        {/* Rank */}
        <div className={`text-xl font-bold w-8 text-center shrink-0 ${
          index === 0 ? 'text-yellow-700 dark:text-yellow-400' :
          index === 1 ? 'text-muted-foreground' :
          index === 2 ? 'text-orange-700 dark:text-orange-400' :
          'text-muted-foreground'
        }`}>
          {index + 1}
        </div>

        {/* Trend */}
        <div className="shrink-0">
          {getTrendIcon(ranking.trend)}
        </div>

        {/* Vote input */}
        {showVoting && (
          <div className="relative z-10">
            <Input
              type="number"
              min={1}
              max={rankings.length}
              value={userVotes[ranking.team.id] || index + 1}
              onChange={(e) => setUserVotes(prev => ({
                ...prev,
                [ranking.team.id]: parseInt(e.target.value) || index + 1
              }))}
              inputMode="numeric"
              className="w-12 h-11 sm:h-7 px-1 text-base sm:text-xs text-center"
              aria-label={`Your rank for ${ranking.team.name}`}
            />
          </div>
        )}

        {/* Team icon + name */}
        <TeamIcon teamName={ranking.team.name} teamIndex={Math.max(0, teamOrder.indexOf(ranking.team.id))} size="md" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            {/* The link covers the whole row; the vote box sits above it. */}
            <Link href={`/league/${leagueId}/team/${ranking.team.id}`} prefetch={false}
              className="min-w-0 break-words rounded-lg text-sm font-semibold after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring sm:truncate">{ranking.team.name}</Link>
            {isFirst && <Trophy className="h-3.5 w-3.5 text-yellow-500 shrink-0" />}
            {getFormIcon(ranking.form.formType)}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xs text-muted-foreground">
              {ranking.stats.wins}-{ranking.stats.losses}-{ranking.stats.draws}
            </span>
            <div className="hidden sm:flex gap-0.5">
              {ranking.form.form.map((result, idx) => (
                <Badge
                  key={idx}
                  variant={result === 'W' ? 'default' : result === 'L' ? 'destructive' : 'secondary'}
                  className="text-[10px] px-1.5 py-0 h-4"
                >
                  {result}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {/* Stats -- desktop only */}
        <div className="hidden md:flex items-center gap-4 text-xs text-muted-foreground shrink-0">
          <div className="text-center">
            <div className="font-semibold text-foreground">{ranking.powerScore.toFixed(0)}</div>
            <div>PWR</div>
          </div>
          <div className="text-center">
            <div className="font-semibold text-foreground">{ranking.stats.offensiveRating.toFixed(1)}</div>
            <div>OFF</div>
          </div>
          <div className="text-center">
            <div className="font-semibold text-foreground">{ranking.stats.defensiveRating.toFixed(1)}</div>
            <div>DEF</div>
          </div>
          <div className="text-center">
            <div className={`font-semibold ${
              ranking.stats.pointDifferential >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'
            }`}>
              {ranking.stats.pointDifferential > 0 ? '+' : ''}{ranking.stats.pointDifferential}
            </div>
            <div>DIFF</div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      <LeagueNav
        settings={leagueSettings}
        leagueName={leagueName}
        currentWeek={currentWeek}
        totalWeeks={totalWeeks}
        myTeamId={userTeamId}
      />
      <div className="page-wide">
        {/* Page-specific header */}
        <div className="flex items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="section-heading">Power Rankings</h2>
            <p className="text-xs text-muted-foreground">Ranked by performance and form</p>
          </div>
          {rankings.length > 0 && (
            <Button
              size="sm"
              className="max-sm:min-h-11"
              aria-pressed={showVoting}
              variant={showVoting ? 'default' : 'outline'}
              onClick={() => {
                setShowVoting(!showVoting)
                if (!showVoting && Object.keys(userVotes).length === 0) {
                  const initial: Record<string, number> = {}
                  rankings.forEach((r) => { initial[r.team.id] = r.rank })
                  setUserVotes(initial)
                }
              }}
            >
              <VoteUp className="h-4 w-4 mr-1.5" />
              {showVoting ? 'Cancel' : 'Vote'}
            </Button>
          )}
        </div>

        {/* Vote submitted banner */}
        {voteSubmitted && !showVoting && (
          <div className="text-center py-2 mb-3 text-xs text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/30 rounded-lg border border-green-200 dark:border-green-900">
            Your Week {currentWeek} rankings are saved on this device.
          </div>
        )}

        {/* Rankings: one list per division when teams have divisions */}
        {divisionGroups && !showVoting && (
          <div className="mb-3 flex justify-end">
            <div className="flex rounded-md border p-0.5 text-xs" role="group" aria-label="Rankings view">
              {(['division', 'overall'] as const).map(v => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`h-11 md:h-8 rounded px-3 font-medium transition-colors ${view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {v === 'division' ? 'Divisions' : 'Overall'}
                </button>
              ))}
            </div>
          </div>
        )}
        {divisionGroups && view === 'division' && !showVoting ? (
          <div className="space-y-4">
            {divisionGroups.map(group => (
              <section key={group.division ?? 'none'} aria-label={group.division ?? 'No division'}>
                <h3 className="mb-1.5 text-sm font-semibold">{group.division ?? 'No division'}</h3>
                <div className="space-y-1.5">{group.rows.map(renderRanking)}</div>
              </section>
            ))}
          </div>
        ) : (
          <div className="space-y-1.5">{rankings.map(renderRanking)}</div>
        )}

        {/* Submit vote panel */}
        {showVoting && rankings.length > 0 && (
          <div className="mt-3 p-3 rounded-lg border flex flex-wrap items-center gap-2 justify-between bg-muted/30">
            <p className="text-xs text-muted-foreground">
              Rank each team from 1 (best) to {rankings.length} (worst)
            </p>
            <Button
              size="sm"
              className="max-sm:w-full max-sm:min-h-11"
              onClick={() => {
                const voteKey = `power-rankings-vote-${leagueId}-${currentWeek}`
                localStorage.setItem(voteKey, JSON.stringify(userVotes))
                setVoteSubmitted(true)
                setShowVoting(false)
              }}
            >
              Save on this device
            </Button>
          </div>
        )}

        {rankings.length === 0 && (
          <Card>
            <CardContent className="py-8 text-center">
              <Trophy className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
              <h3 className="font-medium mb-1">No Rankings Yet</h3>
              <p className="text-sm text-muted-foreground">
                Rankings will appear after teams play some matches
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
