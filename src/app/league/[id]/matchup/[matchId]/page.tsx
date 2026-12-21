'use client'
import { reportedSeries } from '@/lib/league-standings'
import { FixtureClock } from '@/components/league/FixtureClock'
import { matchVideo } from '@/lib/match-video'

import { useState, useEffect, useMemo } from 'react'
import { useParams, useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { LeagueService, mapTeamRowFull } from '@/lib/league-service'
import { LeagueStatsService } from '@/lib/league-stats-service'
import { MatchKOService } from '@/lib/match-ko-service'
import { MatchRecorderModal } from '@/components/league/MatchRecorderModal'
import { PokemonStatusBadge } from '@/components/league/PokemonStatusBadge'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Input } from '@/components/ui/input'
import { notify } from '@/lib/notifications'
import { ArrowLeft, Trophy, Swords, TrendingUp, Shield, Zap, CalendarClock, X, Crosshair } from 'lucide-react'
import type { League, Match, Team, Pick, TeamPokemonStatus } from '@/types'
import { LeagueIcon } from '@/components/ui/LeagueIcon'
import type { HeadToHeadRecord, TeamFormIndicator } from '@/lib/league-stats-service'
import { buildTeamColorMap, type TeamColorSet } from '@/utils/team-colors'
import { formatPokemonName, getTypeTextColor, TYPE_COLORS } from '@/utils/pokemon'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { MatchupDetails } from '@/components/league/MatchupDetails'
import { SpectatorMatch } from '@/components/league/SpectatorMatch'
import { createLogger } from '@/lib/logger'
import { MatchupStatTable } from '@/components/league/MatchupStatTable'
import { MatchupTypeChart } from '@/components/league/MatchupTypeChart'
// Type-only here: the two panels below load @smogon/calc in their own chunk.
import type { BaseStats, MatchupMon, MatchupTeams } from '@/lib/matchup-calc'
import { usePokemonIndexById } from '@/hooks/usePokemon'

const MatchupSpeedTiers = dynamic(
  () => import('@/components/league/MatchupSpeedTiers').then(m => m.MatchupSpeedTiers),
  { ssr: false }
)
const MatchupDamageCalc = dynamic(
  () => import('@/components/league/MatchupDamageCalc').then(m => m.MatchupDamageCalc),
  { ssr: false }
)

// PokeAPI stat names -> the short keys the matchup document uses.
const POKEAPI_STAT_KEYS: Record<string, keyof BaseStats> = {
  hp: 'hp', attack: 'atk', defense: 'def',
  'special-attack': 'spa', 'special-defense': 'spd', speed: 'spe',
}

const log = createLogger('MatchupPreview')

// All 18 Pokemon types
const ALL_TYPES = [
  'normal', 'fire', 'water', 'electric', 'grass', 'ice',
  'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug',
  'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy',
]

// Type effectiveness chart (attacking type -> defending type -> multiplier)
const TYPE_EFFECTIVENESS: Record<string, Record<string, number>> = {
  normal: { rock: 0.5, ghost: 0, steel: 0.5 },
  fire: { fire: 0.5, water: 0.5, grass: 2, ice: 2, bug: 2, rock: 0.5, dragon: 0.5, steel: 2 },
  water: { fire: 2, water: 0.5, grass: 0.5, ground: 2, rock: 2, dragon: 0.5 },
  electric: { water: 2, electric: 0.5, grass: 0.5, ground: 0, flying: 2, dragon: 0.5 },
  grass: { fire: 0.5, water: 2, grass: 0.5, poison: 0.5, ground: 2, flying: 0.5, bug: 0.5, rock: 2, dragon: 0.5, steel: 0.5 },
  ice: { fire: 0.5, water: 0.5, grass: 2, ice: 0.5, ground: 2, flying: 2, dragon: 2, steel: 0.5 },
  fighting: { normal: 2, ice: 2, poison: 0.5, flying: 0.5, psychic: 0.5, bug: 0.5, rock: 2, ghost: 0, dark: 2, steel: 2, fairy: 0.5 },
  poison: { grass: 2, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0, fairy: 2 },
  ground: { fire: 2, electric: 2, grass: 0.5, poison: 2, flying: 0, bug: 0.5, rock: 2, steel: 2 },
  flying: { electric: 0.5, grass: 2, fighting: 2, bug: 2, rock: 0.5, steel: 0.5 },
  psychic: { fighting: 2, poison: 2, psychic: 0.5, dark: 0, steel: 0.5 },
  bug: { fire: 0.5, grass: 2, fighting: 0.5, poison: 0.5, flying: 0.5, psychic: 2, ghost: 0.5, dark: 2, steel: 0.5, fairy: 0.5 },
  rock: { fire: 2, ice: 2, fighting: 0.5, ground: 0.5, flying: 2, bug: 2, steel: 0.5 },
  ghost: { normal: 0, psychic: 2, ghost: 2, dark: 0.5 },
  dragon: { dragon: 2, steel: 0.5, fairy: 0 },
  dark: { fighting: 0.5, psychic: 2, ghost: 2, dark: 0.5, fairy: 0.5 },
  steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 2, rock: 2, steel: 0.5, fairy: 2 },
  fairy: { fire: 0.5, fighting: 2, poison: 0.5, dragon: 2, dark: 2, steel: 0.5 },
}

function getTypeCoverage(picks: Pick[], pokemonTypes: Map<string, string[]>): Map<string, number> {
  const coverage = new Map<string, number>()
  for (const pick of picks) {
    const types = pokemonTypes.get(pick.pokemonId) || []
    for (const atkType of types) {
      const chart = TYPE_EFFECTIVENESS[atkType] || {}
      for (const [defType, mult] of Object.entries(chart)) {
        const existing = coverage.get(defType)
        // Keep the best (highest) multiplier for SE, or worst (lowest) for NVE.
        // NB: a stored 0 (immunity) is falsy — compare against undefined.
        if (mult >= 2) {
          if (existing === undefined || mult > existing) coverage.set(defType, mult)
        } else if (mult < 1 && (existing === undefined || existing < 1)) {
          // Only store NVE/immune if no SE coverage exists for this type
          if (existing === undefined || mult < existing) coverage.set(defType, mult)
        }
      }
    }
  }
  return coverage
}

function formatMultiplier(mult: number): string {
  if (mult === 0) return 'x0'
  if (mult === 0.25) return 'x\u00BC'
  if (mult === 0.5) return 'x\u00BD'
  if (mult === 2) return 'x2'
  if (mult === 4) return 'x4'
  return `x${mult}`
}

/** ISO timestamp → value for a datetime-local input (local time, minutes precision) */
function toDatetimeLocal(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function getMultiplierColor(mult: number): string {
  if (mult >= 4) return 'text-green-500 dark:text-green-400 font-bold'
  if (mult >= 2) return 'text-green-600 dark:text-green-400 font-bold'
  if (mult === 0) return 'text-gray-500'
  if (mult <= 0.25) return 'text-red-500 dark:text-red-400'
  if (mult <= 0.5) return 'text-orange-700 dark:text-orange-400'
  return 'text-muted-foreground'
}

export default function MatchupPreviewPage() {
  const params = useParams()
  const router = useRouter()
  const leagueId = params.id as string
  const matchId = params.matchId as string
  const { user } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [match, setMatch] = useState<(Match & { homeTeam: Team; awayTeam: Team }) | null>(null)
  const [homePicks, setHomePicks] = useState<Pick[]>([])
  const [awayPicks, setAwayPicks] = useState<Pick[]>([])
  const [homeStatuses, setHomeStatuses] = useState<TeamPokemonStatus[]>([])
  const [awayStatuses, setAwayStatuses] = useState<TeamPokemonStatus[]>([])
  const [h2h, setH2H] = useState<HeadToHeadRecord | null>(null)
  const [homeForm, setHomeForm] = useState<TeamFormIndicator | null>(null)
  const [awayForm, setAwayForm] = useState<TeamFormIndicator | null>(null)
  const [pokemonTypes, setPokemonTypes] = useState<Map<string, string[]>>(new Map())
  const [pokemonStats, setPokemonStats] = useState<Map<string, BaseStats>>(new Map())
  const [showRecorder, setShowRecorder] = useState(false)
  const currentUserId = user?.id
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [matchGames, setMatchGames] = useState<Awaited<ReturnType<typeof MatchKOService.getMatchGames>>>([])
  const [showReschedule, setShowReschedule] = useState(false)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [savingReschedule, setSavingReschedule] = useState(false)

  useEffect(() => {
    const load = async () => {
      try {
        setIsLoading(true)
        // Get current user
        const userId = user?.id
        setIsCommissioner(false)
        setMatchGames([])

        // Check commissioner status
        if (userId) {
          LeagueService.isLeagueCommissioner(leagueId, userId)
            .then(setIsCommissioner)
            .catch(() => setIsCommissioner(false))
        }

        // Load league
        const leagueData = await LeagueService.getLeague(leagueId)
        if (!leagueData) { router.push('/dashboard'); return }
        setLeague(leagueData)

        // Load match
        if (!supabase) throw new Error('Supabase not available')
        const { data: matchData, error: matchErr } = await supabase
          .from('matches')
          .select('*')
          .eq('id', matchId)
          .single()
        if (matchErr || !matchData) { router.push(`/league/${leagueId}`); return }

        // Cross-conference opponents are not in this league's team list —
        // fall back to fetching the team row directly instead of redirecting.
        const resolveTeam = async (teamId: string) => {
          const found = leagueData.teams.find(t => t.id === teamId)
          if (found) return found
          const { data: row } = await supabase!.from('teams').select('*').eq('id', teamId).single()
          return row ? mapTeamRowFull(row) : null
        }
        const [homeTeam, awayTeam] = await Promise.all([
          resolveTeam(matchData.home_team_id),
          resolveTeam(matchData.away_team_id),
        ])
        if (!homeTeam || !awayTeam) { router.push(`/league/${leagueId}`); return }

        const fullMatch = {
          id: matchData.id,
          leagueId: matchData.league_id,
          weekNumber: matchData.week_number,
          matchNumber: matchData.match_number || 1,
          homeTeamId: matchData.home_team_id,
          awayTeamId: matchData.away_team_id,
          scheduledDate: matchData.scheduled_date,
          status: matchData.status as Match['status'],
          homeScore: matchData.home_score || 0,
          awayScore: matchData.away_score || 0,
          winnerTeamId: matchData.winner_team_id,
          battleFormat: matchData.battle_format || 'best_of_3',
          youtubeUrl: matchVideo(matchData.youtube_url),
          notes: matchData.notes,
          createdAt: matchData.created_at,
          updatedAt: matchData.updated_at,
          completedAt: matchData.completed_at,
          homeTeam,
          awayTeam,
        }
        setMatch(fullMatch)

        // Per-game results (Bo3/Bo5 breakdown), best-effort
        MatchKOService.getMatchGames(matchId).then(setMatchGames).catch(() => {})

        // Load picks for both teams
        const { data: picks } = await supabase
          .from('picks')
          .select('*')
          .in('team_id', [homeTeam.id, awayTeam.id])
          .order('pick_order', { ascending: true })

        const allPicks = (picks || []).map(p => ({
          id: p.id,
          draftId: p.draft_id,
          teamId: p.team_id,
          pokemonId: p.pokemon_id,
          pokemonName: p.pokemon_name,
          cost: p.cost || 0,
          pickOrder: p.pick_order || 0,
          round: p.round || 1,
          createdAt: p.created_at,
        }))

        setHomePicks(allPicks.filter(p => p.teamId === homeTeam.id))
        setAwayPicks(allPicks.filter(p => p.teamId === awayTeam.id))

        if (!userId || (userId !== homeTeam.ownerId && userId !== awayTeam.ownerId)) return

        // Load pokemon statuses, H2H, forms in parallel
        const [homeStatusRes, awayStatusRes, h2hRes, homeFormRes, awayFormRes] = await Promise.all([
          MatchKOService.getTeamPokemonStatuses(homeTeam.id, leagueId).catch(() => []),
          MatchKOService.getTeamPokemonStatuses(awayTeam.id, leagueId).catch(() => []),
          LeagueStatsService.getHeadToHeadRecord(homeTeam.id, awayTeam.id).catch(() => null),
          LeagueStatsService.getTeamForm(homeTeam.id).catch(() => null),
          LeagueStatsService.getTeamForm(awayTeam.id).catch(() => null),
        ])

        setHomeStatuses(homeStatusRes)
        setAwayStatuses(awayStatusRes)
        setH2H(h2hRes)
        setHomeForm(homeFormRes)
        setAwayForm(awayFormRes)

        // Load pokemon types (type coverage) and base stats (matchup table,
        // speed tiers, damage calculator) from PokeAPI, all picks in parallel.
        const uniquePokemonIds = [...new Set(allPicks.map(p => p.pokemonId))]
        const typesMap = new Map<string, string[]>()
        const statsMap = new Map<string, BaseStats>()
        await Promise.all(uniquePokemonIds.map(async pid => {
          try {
            const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${pid}`)
            if (res.ok) {
              const data = await res.json()
              typesMap.set(pid, data.types.map((t: { type: { name: string } }) => t.type.name))
              const stats: Partial<BaseStats> = {}
              for (const s of data.stats as { base_stat: number; stat: { name: string } }[]) {
                const key = POKEAPI_STAT_KEYS[s.stat.name]
                if (key) stats[key] = s.base_stat
              }
              // Only keep a complete set, so every consumer can trust all six numbers.
              if (Object.keys(stats).length === 6) statsMap.set(pid, stats as BaseStats)
            }
          } catch { /* skip */ }
        }))
        setPokemonTypes(typesMap)
        setPokemonStats(statsMap)
      } catch (err) {
        log.error('Failed to load matchup:', err)
      } finally {
        setIsLoading(false)
      }
    }

    load()
  }, [leagueId, matchId, router, user?.id])

  const teamColorMap = useMemo(() => {
    if (!league) return new Map<string, TeamColorSet>()
    return buildTeamColorMap(league.teams.map(t => t.id))
  }, [league])

  const homeCoverage = useMemo(() => getTypeCoverage(homePicks, pokemonTypes), [homePicks, pokemonTypes])
  const awayCoverage = useMemo(() => getTypeCoverage(awayPicks, pokemonTypes), [awayPicks, pokemonTypes])

  // Both rosters as one list for the matchup table, speed tiers and calculator.
  // The static dex (species + forms) fills in Megas and forms PokeAPI does not have.
  const { data: pokemonById } = usePokemonIndexById()
  const matchupMons = useMemo(() => {
    const local = (id: string) => pokemonById?.get(id)
    const localStats = (id: string): BaseStats | null => {
      const st = local(id)?.stats
      return st ? { hp: st.hp, atk: st.attack, def: st.defense, spa: st.specialAttack, spd: st.specialDefense, spe: st.speed } : null
    }
    const toMon = (side: MatchupMon['side']) => (pick: Pick): MatchupMon => ({
      pickId: pick.id,
      pokemonId: pick.pokemonId,
      name: pick.pokemonName,
      types: pokemonTypes.get(pick.pokemonId) || local(pick.pokemonId)?.types.map(t => t.name) || [],
      stats: pokemonStats.get(pick.pokemonId) || localStats(pick.pokemonId),
      cost: pick.cost,
      side,
    })
    return [...homePicks.map(toMon('home')), ...awayPicks.map(toMon('away'))]
  }, [homePicks, awayPicks, pokemonTypes, pokemonStats, pokemonById])

  // Abilities from the static dex make the type chart ability-aware (Levitate, Flash Fire...).
  const typeChartMons = useMemo(
    () => matchupMons.map(m => ({ ...m, abilities: pokemonById?.get(m.pokemonId)?.abilities ?? [] })),
    [matchupMons, pokemonById],
  )

  const currentUserTeamId = useMemo(() => {
    if (!currentUserId || !match) return undefined
    if (match.homeTeam.ownerId === currentUserId) return match.homeTeamId
    if (match.awayTeam.ownerId === currentUserId) return match.awayTeamId
    return undefined
  }, [currentUserId, match])

  const handleReschedule = async () => {
    if (!match || !rescheduleDate) return
    setSavingReschedule(true)
    try {
      const iso = new Date(rescheduleDate).toISOString()
      await LeagueService.rescheduleMatch(matchId, iso)
      setMatch(prev => prev ? { ...prev, scheduledDate: iso } : prev)
      setShowReschedule(false)
      notify.success('Match rescheduled', new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))
    } catch (err) {
      log.error('Failed to reschedule match:', err)
      notify.error('Reschedule failed', err instanceof Error ? err.message : 'Try again')
    } finally {
      setSavingReschedule(false)
    }
  }

  if (isLoading) return <LoadingScreen title="Loading Matchup..." description="Preparing matchup preview." />
  if (!league || !match) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-medium">This matchup could not be loaded</p>
        <p className="text-sm text-muted-foreground">It may have been removed, or the connection dropped.</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>Try Again</Button>
          <Button size="sm" onClick={() => router.push(`/league/${leagueId}`)}>Back to League</Button>
        </div>
      </div>
    )
  }

  const homeColors = teamColorMap.get(match.homeTeamId)
  const awayColors = teamColorMap.get(match.awayTeamId)
  // Teams without chosen colours still get one pill each, so the two sides read apart.
  const homeBadge = 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200'
  const awayBadge = 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200'
  const matchupTeams: MatchupTeams = {
    home: { name: match.homeTeam.name, badge: homeColors?.badge || homeBadge },
    away: { name: match.awayTeam.name, badge: awayColors?.badge || awayBadge },
  }
  const series = reportedSeries(match)
  const scheduleControls = match.status !== 'completed' && match.status !== 'cancelled' && (currentUserTeamId || isCommissioner) && (
                  showReschedule ? (
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-1">
                      <Input
                        aria-label="New match date and time"
                        type="datetime-local"
                        value={rescheduleDate}
                        onChange={(e) => setRescheduleDate(e.target.value)}
                        className="h-11 sm:h-8 text-base sm:text-xs w-full sm:w-auto max-w-full"
                      />
                      <Button size="sm" className="h-11 sm:h-8" disabled={savingReschedule || !rescheduleDate} onClick={handleReschedule}>
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" aria-label="Cancel rescheduling" className="h-11 w-11 sm:h-8 sm:w-8 px-2" onClick={() => setShowReschedule(false)}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-1 h-11 sm:h-7 text-xs"
                      onClick={() => {
                        setRescheduleDate(toDatetimeLocal(match.scheduledDate))
                        setShowReschedule(true)
                      }}
                    >
                      <CalendarClock className="h-3.5 w-3.5 mr-1" />
                      Reschedule
                    </Button>
                  )
                )
  const canRecord = (match.status === 'scheduled' || match.status === 'in_progress') && (!!currentUserTeamId || isCommissioner)

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto px-4 py-6 max-w-5xl">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4 sm:mb-6 max-sm:[&>button]:min-h-11">
          <Button variant="ghost" size="icon" aria-label="Back to league" className="shrink-0 h-11 w-11 sm:h-8 sm:w-8" onClick={() => router.push(`/league/${leagueId}`)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1 min-w-[12rem] break-words">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{match.status === 'completed' ? 'Matchup Recap' : match.status === 'cancelled' ? 'Matchup' : 'Matchup Preview'}</h1>
            <p className="text-sm text-muted-foreground">
              {league.name} &middot; Week {match.weekNumber}
            </p>
          </div>
          {match.youtubeUrl && <a className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold text-primary" target="_blank" rel="noopener noreferrer" href={match.youtubeUrl}>Watch on YouTube ↗</a>}
          {canRecord && (
            <div className="flex items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-1 max-sm:[&>button]:min-h-11">
              <Button
                variant="default"
                onClick={() => router.push(`/league/${leagueId}/matchup/${matchId}/score`)}
              >
                <Swords className="h-4 w-4 mr-2" />
                Score Live
              </Button>
              <Button variant="outline" onClick={() => setShowRecorder(true)}>
                Record Final
              </Button>
            </div>
          )}
          {currentUserTeamId && (
            <Button
              variant="outline"
              className="min-h-11 flex-1 sm:flex-none"
              onClick={() => {
                const team = currentUserTeamId
                const opponent = team === match.homeTeamId ? match.awayTeamId : match.homeTeamId
                router.push(`/league/${leagueId}/prep?team=${team}&opponent=${opponent}`)
              }}
            >
              <Crosshair className="h-4 w-4 mr-2" />
              Prep this matchup
            </Button>
          )}
          {currentUserTeamId && <Button variant="outline" className="min-h-11" onClick={() => router.push('/league/' + leagueId + '/prep?tab=games&team=' + currentUserTeamId + '&opponent=' + (currentUserTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId))}>Game notes</Button>}
          {!canRecord && match.status === 'in_progress' && (
            <Button
              variant="outline"
              onClick={() => router.push(`/league/${leagueId}/matchup/${matchId}/score`)}
            >
              <Swords className="h-4 w-4 mr-2" />
              Watch Live
            </Button>
          )}
        </div>

        {!currentUserTeamId ? <>
          <SpectatorMatch key={match.id} match={match} home={homePicks} away={awayPicks} games={matchGames} settings={league.settings} />
          {scheduleControls}
        </> : <>
        {/* Main Matchup Header */}
        <Card className="mb-6">
          <CardContent className="pt-6">
            {/* Phones: teams side by side, score block on its own row below. */}
            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 sm:flex sm:items-center sm:justify-between sm:gap-0">
              <div className="flex-1 min-w-0 text-center">
                <div className={`inline-block px-3 py-1 rounded-full text-sm font-medium mb-2 ${homeColors?.badge || ''}`}>
                  Home
                </div>
                <h2 className="text-xl font-bold break-words">{match.homeTeam.name}</h2>
                {homeForm && (
                  <div className="flex flex-wrap items-center justify-center gap-1 mt-2">
                    {homeForm.form.map((r, i) => (
                      <span
                        key={i}
                        className={`w-6 h-6 rounded-full text-xs flex items-center justify-center font-bold ${
                          r === 'W' ? 'bg-green-500 dark:bg-green-600 text-white' :
                          r === 'L' ? 'bg-red-500 dark:bg-red-600 text-white' :
                          'bg-gray-400 dark:bg-gray-600 text-white'
                        }`}
                      >
                        {r}
                      </span>
                    ))}
                    {homeForm.streak.count > 0 && (
                      <Badge variant="outline" className="ml-2 text-xs">
                        {homeForm.streak.displayText}
                      </Badge>
                    )}
                  </div>
                )}
              </div>

              <div className="col-span-2 order-last sm:order-none text-center sm:px-6">
                {match.status === 'completed' ? (
                  <div className="text-4xl font-bold tracking-tight tabular-nums">
                    {series ? series.join(' – ') : match.homeScore + ' – ' + match.awayScore}
                    <p className="text-xs font-medium text-muted-foreground">{series ? 'Series · ' + match.homeScore + '–' + match.awayScore + ' KOs' : 'KOs'}</p>
                  </div>
                ) : (
                  <div className="text-xl font-bold tracking-wider text-muted-foreground">VS</div>
                )}
                <Badge
                  variant={match.status === 'completed' ? 'default' : match.status === 'scheduled' ? 'outline' : 'secondary'}
                  className="mt-2"
                >
                  {match.status.replace('_', ' ')}
                </Badge>
                {match.status === 'completed' && matchGames.length > 0 && (
                  <div className="mt-2 text-xs text-muted-foreground tabular-nums">
                    {matchGames.map(g => `G${g.gameNumber} ${g.homeTeamScore}-${g.awayTeamScore}`).join(' · ')}
                  </div>
                )}
                <FixtureClock match={match} />
                {match.status !== 'completed' && (
                  <div className="mt-2 text-xs text-muted-foreground">
                    {match.scheduledDate
                      ? new Date(match.scheduledDate).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                      : 'No date set'}
                  </div>
                )}
                {scheduleControls}
              </div>

              <div className="flex-1 min-w-0 text-center">
                <div className={`inline-block px-3 py-1 rounded-full text-sm font-medium mb-2 ${awayColors?.badge || ''}`}>
                  Away
                </div>
                <h2 className="text-xl font-bold break-words">{match.awayTeam.name}</h2>
                {awayForm && (
                  <div className="flex flex-wrap items-center justify-center gap-1 mt-2">
                    {awayForm.form.map((r, i) => (
                      <span
                        key={i}
                        className={`w-6 h-6 rounded-full text-xs flex items-center justify-center font-bold ${
                          r === 'W' ? 'bg-green-500 dark:bg-green-600 text-white' :
                          r === 'L' ? 'bg-red-500 dark:bg-red-600 text-white' :
                          'bg-gray-400 dark:bg-gray-600 text-white'
                        }`}
                      >
                        {r}
                      </span>
                    ))}
                    {awayForm.streak.count > 0 && (
                      <Badge variant="outline" className="ml-2 text-xs">
                        {awayForm.streak.displayText}
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Team Rosters Side by Side */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          {/* Home Roster */}
          <Card className={`border-l-4 ${homeColors?.border || ''}`}>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Shield className="h-4 w-4" />
                {match.homeTeam.name} Roster
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {homePicks.map(pick => {
                const status = homeStatuses.find(s => s.pickId === pick.id)
                const types = pokemonTypes.get(pick.pokemonId) || []
                return (
                  <div key={pick.id} className="flex items-center gap-3 p-2 rounded-lg border">
                    <LeagueIcon
                      pokemonId={pick.pokemonId}
                      pokemonName={pick.pokemonName}
                      className="w-10 h-10 object-contain"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">{formatPokemonName(pick.pokemonName)}</div>
                      <div className="flex items-center gap-1">
                        {types.map(t => (
                          <span
                            key={t}
                            className="text-[10px] px-1.5 py-0.5 rounded-full capitalize"
                            style={{ backgroundColor: TYPE_COLORS[t] || '#68A090', color: getTypeTextColor(t) }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs text-muted-foreground">{pick.cost}pts</div>
                      <PokemonStatusBadge status={status?.status ?? 'alive'} size="sm" />
                      {status && status.totalKos > 0 && (
                        <div className="text-xs text-muted-foreground">{status.totalKos} KOs</div>
                      )}
                    </div>
                  </div>
                )
              })}
            </CardContent>
          </Card>

          {/* Away Roster */}
          <Card className={`border-l-4 ${awayColors?.border || ''}`}>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Shield className="h-4 w-4" />
                {match.awayTeam.name} Roster
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {awayPicks.map(pick => {
                const status = awayStatuses.find(s => s.pickId === pick.id)
                const types = pokemonTypes.get(pick.pokemonId) || []
                return (
                  <div key={pick.id} className="flex items-center gap-3 p-2 rounded-lg border">
                    <LeagueIcon
                      pokemonId={pick.pokemonId}
                      pokemonName={pick.pokemonName}
                      className="w-10 h-10 object-contain"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">{formatPokemonName(pick.pokemonName)}</div>
                      <div className="flex items-center gap-1">
                        {types.map(t => (
                          <span
                            key={t}
                            className="text-[10px] px-1.5 py-0.5 rounded-full capitalize"
                            style={{ backgroundColor: TYPE_COLORS[t] || '#68A090', color: getTypeTextColor(t) }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs text-muted-foreground">{pick.cost}pts</div>
                      <PokemonStatusBadge status={status?.status ?? 'alive'} size="sm" />
                      {status && status.totalKos > 0 && (
                        <div className="text-xs text-muted-foreground">{status.totalKos} KOs</div>
                      )}
                    </div>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        </div>

        {/* KO breakdown — turn-by-turn log */}
        <KOBreakdownCard
          matchId={matchId}
          homeTeamId={match.homeTeamId}
          awayTeamId={match.awayTeamId}
          homeTeamName={match.homeTeam.name}
          awayTeamName={match.awayTeam.name}
          allPicks={[...homePicks, ...awayPicks]}
          onScoreLive={() => router.push(`/league/${leagueId}/matchup/${matchId}/score`)}
          canScore={canRecord}
        />

        <section className="my-6 space-y-2" aria-labelledby="matchup-analysis">
          <h2 id="matchup-analysis" className="text-lg font-semibold">Matchup analysis</h2>
          <MatchupDetails title="Base stats and speed tiers">
            <MatchupStatTable mons={matchupMons} teams={matchupTeams} />
            <MatchupSpeedTiers mons={matchupMons} teams={matchupTeams} />
          </MatchupDetails>
          <MatchupDetails title="Damage calculator">
            <MatchupDamageCalc mons={matchupMons} teams={matchupTeams} />
          </MatchupDetails>
          <MatchupDetails title="Type matchups and coverage">
            <MatchupTypeChart mons={typeChartMons} teams={matchupTeams} mySide={currentUserTeamId === match.awayTeamId ? 'away' : 'home'} />

            {/* Type Coverage Comparison */}
            <Card className="mb-6">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Zap className="h-4 w-4" />
                  Type Coverage
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-[1fr_80px_80px] gap-1 text-sm">
                  <div className="font-medium text-muted-foreground text-xs pb-1">Type</div>
                  <div className="font-medium text-center text-xs pb-1 truncate">{match.homeTeam.name}</div>
                  <div className="font-medium text-center text-xs pb-1 truncate">{match.awayTeam.name}</div>
                  {ALL_TYPES.map(type => (
                    <div key={type} className="contents">
                      <div className="flex items-center gap-2 py-0.5">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: TYPE_COLORS[type] }}
                        />
                        <span className="capitalize text-xs">{type}</span>
                      </div>
                      <div className="text-center py-0.5">
                        {homeCoverage.has(type) ? (
                          <span className={`text-xs ${getMultiplierColor(homeCoverage.get(type)!)}`}>
                            {formatMultiplier(homeCoverage.get(type)!)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-xs">-</span>
                        )}
                      </div>
                      <div className="text-center py-0.5">
                        {awayCoverage.has(type) ? (
                          <span className={`text-xs ${getMultiplierColor(awayCoverage.get(type)!)}`}>
                            {formatMultiplier(awayCoverage.get(type)!)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-xs">-</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between mt-3 pt-3 border-t text-sm">
                  <div>
                    <span className="font-medium">{match.homeTeam.name}:</span>{' '}
                    <span className="text-muted-foreground">{[...homeCoverage.values()].filter(m => m >= 2).length}/{ALL_TYPES.length} types SE</span>
                  </div>
                  <div>
                    <span className="font-medium">{match.awayTeam.name}:</span>{' '}
                    <span className="text-muted-foreground">{[...awayCoverage.values()].filter(m => m >= 2).length}/{ALL_TYPES.length} types SE</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </MatchupDetails>
          {((h2h && h2h.totalMatches > 0) || (homeForm && awayForm)) && (
            <MatchupDetails title="Head-to-head and recent form">
              {/* Head-to-Head Record */}
              {h2h && h2h.totalMatches > 0 && (
                <Card className="mb-6">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Trophy className="h-4 w-4" />
                      Head-to-Head Record
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center justify-between mb-4">
                      <div className="text-center flex-1">
                        <div className="text-3xl font-bold tracking-tight tabular-nums text-green-500">{h2h.wins}</div>
                        <div className="text-xs text-muted-foreground">Wins</div>
                      </div>
                      <div className="text-center flex-1">
                        <div className="text-3xl font-bold tracking-tight tabular-nums text-gray-400">{h2h.draws}</div>
                        <div className="text-xs text-muted-foreground">Draws</div>
                      </div>
                      <div className="text-center flex-1">
                        <div className="text-3xl font-bold tracking-tight tabular-nums text-red-500">{h2h.losses}</div>
                        <div className="text-xs text-muted-foreground">Losses</div>
                      </div>
                    </div>
                    <div className="flex justify-between text-sm text-muted-foreground">
                      <span>Avg PF: {h2h.avgPointsFor.toFixed(1)}</span>
                      <span>Avg PA: {h2h.avgPointsAgainst.toFixed(1)}</span>
                    </div>
                    {h2h.lastMeeting && (
                      <div className="mt-3 pt-3 border-t text-sm text-muted-foreground">
                        Last meeting: {h2h.lastMeeting.score} ({h2h.lastMeeting.winner})
                      </div>
                    )}
                    {/* Match history */}
                    {h2h.matches.length > 0 && (
                      <div className="mt-3 space-y-1">
                        {h2h.matches.map(m => (
                          <div key={m.matchId} className="flex items-center justify-between text-xs p-2 rounded border">
                            <span className="text-muted-foreground">Wk {m.weekNumber}</span>
                            <span className="font-medium">{m.homeTeam} {m.homeScore} - {m.awayScore} {m.awayTeam}</span>
                            <Badge
                              variant={m.winner === 'team_a' ? 'default' : m.winner === 'team_b' ? 'secondary' : 'outline'}
                              className="text-[10px]"
                            >
                              {m.winner === 'team_a' ? match.homeTeam.name :
                               m.winner === 'team_b' ? match.awayTeam.name : 'Draw'}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* Team Form Comparison */}
              {homeForm && awayForm && (
                <Card className="mb-6">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <TrendingUp className="h-4 w-4" />
                      Team Form (Last 5)
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 gap-6">
                      <div>
                        <h3 className="font-medium text-sm mb-2">{match.homeTeam.name}</h3>
                        <div className="space-y-1 text-sm">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Record</span>
                            <span>{homeForm.last5Wins}W-{homeForm.last5Losses}L-{homeForm.last5Draws}D</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Points For</span>
                            <span>{homeForm.last5PointsFor}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Points Against</span>
                            <span>{homeForm.last5PointsAgainst}</span>
                          </div>
                        </div>
                      </div>
                      <div>
                        <h3 className="font-medium text-sm mb-2">{match.awayTeam.name}</h3>
                        <div className="space-y-1 text-sm">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Record</span>
                            <span>{awayForm.last5Wins}W-{awayForm.last5Losses}L-{awayForm.last5Draws}D</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Points For</span>
                            <span>{awayForm.last5PointsFor}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">Points Against</span>
                            <span>{awayForm.last5PointsAgainst}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </MatchupDetails>
          )}
        </section>
        </>}
      </div>

      {/* Match Recorder Modal */}
      {canRecord && (
        <MatchRecorderModal
          isOpen={showRecorder}
          onClose={() => setShowRecorder(false)}
          match={match}
          homeTeamPicks={homePicks}
          awayTeamPicks={awayPicks}
          currentUserTeamId={currentUserTeamId}
          isCommissioner={isCommissioner}
          onSuccess={() => {
            setShowRecorder(false)
            router.refresh()
          }}
        />
      )}
    </div>
  )
}

// ────────────────────────────────────────────────────────────────────────────
// KO breakdown card — read-only turn-by-turn log of attributed KO events.
// Reads from match_pokemon_kos via MatchKOService.listMatchKOEvents and
// subscribes to realtime changes so spectators see scoring live.
// ────────────────────────────────────────────────────────────────────────────
function KOBreakdownCard({
  matchId,
  homeTeamId,
  awayTeamId,
  homeTeamName,
  awayTeamName,
  allPicks,
  onScoreLive,
  canScore,
}: {
  matchId: string
  homeTeamId: string
  awayTeamId: string
  homeTeamName: string
  awayTeamName: string
  allPicks: Pick[]
  onScoreLive: () => void
  canScore: boolean
}) {
  const [events, setEvents] = useState<Awaited<ReturnType<typeof MatchKOService.listMatchKOEvents>>>([])

  useEffect(() => {
    let mounted = true
    MatchKOService.listMatchKOEvents(matchId)
      .then(ev => { if (mounted) setEvents(ev) })
      .catch(() => {})
    return () => { mounted = false }
  }, [matchId])

  useEffect(() => {
    if (!supabase) return
    const ch = supabase
      // private: true — gated by realtime.messages RLS (migration 029):
      // league team owners + commissioner only.
      .channel(`match-kos-detail:${matchId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_pokemon_kos', filter: `match_id=eq.${matchId}` },
        async () => {
          try { setEvents(await MatchKOService.listMatchKOEvents(matchId)) }
          catch { /* ignore */ }
        }
      )
      .subscribe()
    return () => { void supabase!.removeChannel(ch) }
  }, [matchId])

  const tally = useMemo(() => {
    let h = 0, a = 0
    for (const e of events) {
      if (e.scorerTeamId === homeTeamId) h++
      else if (e.scorerTeamId === awayTeamId) a++
    }
    return { home: h, away: a }
  }, [events, homeTeamId, awayTeamId])

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="text-base">KO Breakdown</CardTitle>
          <p className="text-xs text-muted-foreground">
            Live tally: {homeTeamName} {tally.home} — {tally.away} {awayTeamName}
          </p>
        </div>
        {canScore && (
          <Button size="sm" variant="outline" onClick={onScoreLive}>
            <Swords className="h-3.5 w-3.5 mr-2" />
            Open scoring
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-6">
            No KOs logged yet.{' '}
            {canScore && <span>Open scoring to start tracking the match.</span>}
          </p>
        ) : (
          <ol className="space-y-1.5">
            {events.map((ev, idx) => {
              const scorer = allPicks.find(p => p.id === ev.scorerPickId)
              const victim = allPicks.find(p => p.id === ev.victimPickId)
              const isHome = ev.scorerTeamId === homeTeamId
              return (
                <li
                  key={ev.id}
                  className="flex items-center gap-2 text-sm py-1 border-b border-border/40 last:border-0"
                >
                  <span className="font-mono text-[10px] text-muted-foreground w-6 shrink-0">
                    {idx + 1}.
                  </span>
                  {scorer && (
                    <LeagueIcon
                      pokemonId={scorer.pokemonId}
                      pokemonName={scorer.pokemonName}
                      className="w-7 h-7 object-contain shrink-0"
                    />
                  )}
                  <span className={`font-semibold truncate ${isHome ? 'text-blue-600 dark:text-blue-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {scorer ? formatPokemonName(scorer.pokemonName) : '—'}
                  </span>
                  <span className="text-xs text-muted-foreground shrink-0">KO&apos;d</span>
                  {victim && (
                    <LeagueIcon
                      pokemonId={victim.pokemonId}
                      pokemonName={victim.pokemonName}
                      className="w-7 h-7 object-contain shrink-0"
                    />
                  )}
                  <span className="font-semibold truncate flex-1">
                    {formatPokemonName(victim?.pokemonName ?? ev.victimPokemonName ?? '—')}
                  </span>
                  {ev.turnNumber !== null && (
                    <Badge variant="outline" className="text-[10px] shrink-0">
                      T{ev.turnNumber}
                    </Badge>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
