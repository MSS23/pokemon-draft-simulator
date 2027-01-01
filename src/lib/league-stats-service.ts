import { mergeSeriesTotals } from './season-baseline'
/**
 * League Statistics Service
 *
 * Advanced statistics and analytics for league play:
 * - Individual Pokemon statistics
 * - Head-to-head records
 * - Form indicators
 * - Offensive/defensive efficiency
 * - Streak tracking
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase, type Database } from './supabase'
import { createLogger } from '@/lib/logger'
import type { TeamPokemonStatusRow } from '@/types/supabase-helpers'
import { LeagueService } from './league-service'
import { matchScore } from './league-standings'
import { loadDroppedPicks, scorerKey, victimKey } from './dropped-picks'

const log = createLogger('LeagueStatsService')

export interface PokemonDetailedStats {
  pickId: string
  pokemonId: string
  pokemonName: string
  teamId: string
  teamName: string

  // Match stats
  matchesPlayed: number
  matchesWon: number
  matchesLost: number
  matchesDrawn: number
  winRate: number

  // KO stats
  totalKOsGiven: number    // KOs this Pokemon caused
  totalKOsTaken: number    // Times this Pokemon was KO'd
  koRatio: number          // KOs given / KOs taken

  // Status
  status: 'alive' | 'fainted' | 'dead'
  deathMatch?: {
    matchId: string
    date: string
    opponent: string
  }

  // Match history
  history: Array<{
    matchId: string
    weekNumber: number
    date: string
    opponent: string
    opponentTeam: string
    result: 'won' | 'lost' | 'draw'
    kosGiven: number
    kosTaken: number
  }>
}

export interface HeadToHeadRecord {
  teamAId: string
  teamAName: string
  teamBId: string
  teamBName: string

  // Overall record
  wins: number
  losses: number
  draws: number

  // Scoring
  pointsFor: number
  pointsAgainst: number
  avgPointsFor: number
  avgPointsAgainst: number

  // Matches
  totalMatches: number
  matches: Array<{
    matchId: string
    weekNumber: number
    date: string
    homeTeam: string
    awayTeam: string
    homeScore: number
    awayScore: number
    winner: 'team_a' | 'team_b' | 'draw'
  }>

  lastMeeting?: {
    date: string
    score: string
    winner: string
  }
}

export interface TeamFormIndicator {
  teamId: string
  teamName: string

  // Current form (last 5 matches)
  form: Array<'W' | 'L' | 'D'>
  formString: string  // e.g., "W-W-L-D-W"
  formType: 'hot' | 'neutral' | 'cold'

  // Current streak
  streak: {
    type: 'win' | 'loss' | 'draw'
    count: number
    displayText: string  // e.g., "3W" or "2L"
  }

  // Recent performance
  last5Wins: number
  last5Losses: number
  last5Draws: number
  last5PointsFor: number
  last5PointsAgainst: number
}

export interface AdvancedTeamStats {
  teamId: string
  teamName: string

  // Overall record
  wins: number
  losses: number
  draws: number
  matchesPlayed: number

  // Offensive stats
  totalPointsFor: number
  avgPointsFor: number
  totalKOsGiven: number
  avgKOsGiven: number
  offensiveRating: number  // Points per match * KO efficiency

  // Defensive stats
  totalPointsAgainst: number
  avgPointsAgainst: number
  totalKOsTaken: number
  avgKOsTaken: number
  defensiveRating: number  // Inverse of points allowed

  // Efficiency
  pointDifferential: number
  avgPointDifferential: number
  pythagoreanExpectation: number  // Expected win%

  // Pokemon stats
  activePokemon: number
  faintedPokemon: number
  deadPokemon: number
  healthyRosterPercentage: number
}

type FormMatch = { home_team_id: string; away_team_id: string; home_score: number | null; away_score: number | null; winner_team_id: string | null }

/** The last five results of a team, from its completed matches, latest first. */
export function teamForm(teamId: string, teamName: string, latestFirst: FormMatch[]): TeamFormIndicator {
  const matches = latestFirst.slice(0, 5)
  if (matches.length === 0) {
    return {
      teamId,
      teamName,
      form: [],
      formString: 'N/A',
      formType: 'neutral',
      streak: { type: 'win', count: 0, displayText: '-' },
      last5Wins: 0,
      last5Losses: 0,
      last5Draws: 0,
      last5PointsFor: 0,
      last5PointsAgainst: 0
    }
  }

  const form: Array<'W' | 'L' | 'D'> = []
  let wins = 0
  let losses = 0
  let draws = 0
  let pointsFor = 0
  let pointsAgainst = 0

  matches.reverse().forEach((match) => {
    const isHome = match.home_team_id === teamId
    const teamScore = isHome ? match.home_score : match.away_score
    const oppScore = isHome ? match.away_score : match.home_score

    pointsFor += teamScore || 0
    pointsAgainst += oppScore || 0

    if (match.winner_team_id === teamId) {
      form.push('W')
      wins++
    } else if (match.winner_team_id && match.winner_team_id !== teamId) {
      form.push('L')
      losses++
    } else {
      form.push('D')
      draws++
    }
  })

  // Determine form type
  let formType: 'hot' | 'neutral' | 'cold' = 'neutral'
  if (wins >= 4) formType = 'hot'
  else if (losses >= 4) formType = 'cold'
  else if (wins >= 3 && losses <= 1) formType = 'hot'
  else if (losses >= 3 && wins <= 1) formType = 'cold'

  // Calculate current streak
  let streakType: 'win' | 'loss' | 'draw' = 'win'
  let streakCount = 0

  if (form.length > 0) {
    const lastResult = form[form.length - 1]
    streakType = lastResult === 'W' ? 'win' : lastResult === 'L' ? 'loss' : 'draw'
    streakCount = 1

    for (let i = form.length - 2; i >= 0; i--) {
      if ((form[i] === 'W' && streakType === 'win') ||
          (form[i] === 'L' && streakType === 'loss') ||
          (form[i] === 'D' && streakType === 'draw')) {
        streakCount++
      } else {
        break
      }
    }
  }

  return {
    teamId,
    teamName,
    form,
    formString: form.join('-'),
    formType,
    streak: {
      type: streakType,
      count: streakCount,
      displayText: streakCount > 0 ?
        `${streakCount}${streakType === 'win' ? 'W' : streakType === 'loss' ? 'L' : 'D'}` : '-'
    },
    last5Wins: wins,
    last5Losses: losses,
    last5Draws: draws,
    last5PointsFor: pointsFor,
    last5PointsAgainst: pointsAgainst
  }
}

export class LeagueStatsService {
  // In-memory TTL cache to prevent N+1 queries on rankings/stats pages (30s TTL)
  private static cache = new Map<string, { data: unknown; expires: number }>()

  /**
   * A cache key for the current viewer, because row level security answers each one differently. Take it before the
   * read starts. Null (do not cache) in a browser whose sign-in state is not known yet.
   */
  private static viewerKey(key: string): string | null {
    if (typeof window === 'undefined') return `server:${key}`
    const clerk = (window as unknown as { Clerk?: { loaded?: boolean; user?: { id?: string } | null } }).Clerk
    return clerk?.loaded ? `${clerk.user?.id ?? 'visitor'}:${key}` : null
  }

  private static getCache<T>(key: string | null): T | undefined {
    if (!key) return undefined
    const entry = this.cache.get(key)
    if (entry && Date.now() < entry.expires) return entry.data as T
    this.cache.delete(key)
    return undefined
  }

  private static setCache(key: string | null, data: unknown, ttlMs: number = 30000): void {
    // The viewer changed while the reads ran: some of them answered as someone else.
    const viewer = this.viewerKey('')
    if (!key || !viewer || !key.startsWith(viewer)) return
    this.cache.set(key, { data, expires: Date.now() + ttlMs })
    if (this.cache.size > 200) {
      const now = Date.now()
      for (const [k, v] of this.cache) {
        if (now >= v.expires) this.cache.delete(k)
      }
    }
  }

  /**
   * Get detailed statistics for a specific Pokemon
   */
  static async getPokemonDetailedStats(pickId: string): Promise<PokemonDetailedStats | null> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      // Get Pokemon basic info and status
      const pickResponse = await supabase
        .from('picks')
        .select(`
          id,
          pokemon_id,
          pokemon_name,
          team_id,
          teams!inner(name)
        `)
        .eq('id', pickId)
        .single()

      if (pickResponse.error) throw pickResponse.error
      if (!pickResponse.data) return null

      const pick = pickResponse.data as unknown as {
        id: string
        pokemon_id: string
        pokemon_name: string
        team_id: string
        teams: { name: string }
      }

      type MatchWithTeams = {
        id: string
        week_number: number
        scheduled_date: string | null
        home_team_id: string
        away_team_id: string
        home_score: number
        away_score: number
        winner_team_id: string | null
        home_team: { id: string; name: string }
        away_team: { id: string; name: string }
      }

      // COST: four reads below are independent of each other (only depend on
      // pickId/team_id already in hand). Fire as one batch instead of 4 round-trips.
      const [statusResponse, kosGivenResponse, kosTakenResponse, matchesResponse] = await Promise.all([
        supabase
          .from('team_pokemon_status')
          .select('*')
          .eq('pick_id', pickId)
          .single(),
        // Kills this Pokemon scored (scorer_pick_id = the killer)
        supabase
          .from('match_pokemon_kos')
          .select('ko_count, match_id')
          .eq('scorer_pick_id', pickId),
        // Times this Pokemon fainted (pick_id = the victim)
        supabase
          .from('match_pokemon_kos')
          .select('ko_count, match_id')
          .eq('pick_id', pickId),
        supabase
          .from('matches')
          .select(`
            id,
            week_number,
            scheduled_date,
            home_team_id,
            away_team_id,
            home_score,
            away_score,
            winner_team_id,
            home_team:teams!matches_home_team_id_fkey(id, name),
            away_team:teams!matches_away_team_id_fkey(id, name)
          `)
          .or(`home_team_id.eq.${pick.team_id},away_team_id.eq.${pick.team_id}`)
          .eq('status', 'completed')
          .order('week_number', { ascending: true }),
      ])

      const status: TeamPokemonStatusRow | null = statusResponse?.data ?? null
      const kosGiven = (kosGivenResponse?.data ?? []) as Array<{ ko_count: number; match_id: string }>
      const kosTaken = (kosTakenResponse?.data ?? []) as Array<{ ko_count: number; match_id: string }>
      const matches = (matchesResponse?.data ?? []) as unknown as MatchWithTeams[]

      const totalKOsGiven = kosGiven.reduce((sum, ko) => sum + (ko.ko_count || 1), 0)
      const totalKOsTaken = kosTaken.reduce((sum, ko) => sum + (ko.ko_count || 1), 0)

      const matchHistory = matches.map((match) => {
        const isHome = match.home_team_id === pick.team_id
        const opponent = isHome ? match.away_team : match.home_team
        const _teamScore = isHome ? match.home_score : match.away_score
        const _oppScore = isHome ? match.away_score : match.home_score

        let result: 'won' | 'lost' | 'draw' = 'draw'
        if (match.winner_team_id) {
          result = match.winner_team_id === pick.team_id ? 'won' : 'lost'
        }

        // KOs scored/taken in this specific match
        const matchKOsGiven = kosGiven
          .filter((ko) => ko.match_id === match.id)
          .reduce((sum, ko) => sum + (ko.ko_count || 1), 0)
        const matchKOsTaken = kosTaken
          .filter((ko) => ko.match_id === match.id)
          .reduce((sum, ko) => sum + (ko.ko_count || 1), 0)

        return {
          matchId: match.id,
          weekNumber: match.week_number,
          date: match.scheduled_date || '',
          opponent: opponent.name,
          opponentTeam: opponent.name,
          result,
          kosGiven: matchKOsGiven,
          kosTaken: matchKOsTaken,
        }
      })

      const matchesWon = matchHistory.filter((m) => m.result === 'won').length
      const matchesLost = matchHistory.filter((m) => m.result === 'lost').length
      const matchesDrawn = matchHistory.filter((m) => m.result === 'draw').length

      return {
        pickId: pick.id,
        pokemonId: pick.pokemon_id,
        pokemonName: pick.pokemon_name,
        teamId: pick.team_id,
        teamName: pick.teams.name,
        matchesPlayed: status?.matches_played || 0,
        matchesWon,
        matchesLost,
        matchesDrawn,
        winRate: matchHistory.length > 0 ? matchesWon / matchHistory.length : 0,
        totalKOsGiven,
        totalKOsTaken,
        koRatio: totalKOsTaken > 0 ? totalKOsGiven / totalKOsTaken : totalKOsGiven,
        status: status?.status || 'alive',
        deathMatch: status?.death_match_id ? {
          matchId: status.death_match_id,
          date: status.death_date || '',
          opponent: 'Unknown'
        } : undefined,
        history: matchHistory
      }
    } catch (error) {
      log.error('Error fetching Pokemon detailed stats:', error)
      throw error
    }
  }

  /**
   * Get head-to-head record between two teams, of the weeks before `beforeWeek` when it is given
   */
  static async getHeadToHeadRecord(teamAId: string, teamBId: string, beforeWeek?: number, knownNames?: [string, string]): Promise<HeadToHeadRecord | null> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      const teamsResponse = knownNames
        ? { data: [{ id: teamAId, name: knownNames[0] }, { id: teamBId, name: knownNames[1] }], error: null }
        : await supabase
            .from('teams')
            .select('id, name')
            .in('id', [teamAId, teamBId])
      if (teamsResponse?.error) throw teamsResponse.error

      const teams = teamsResponse?.data

      if (!teams || teams.length !== 2) return null

      const teamA = teams.find((t) => t.id === teamAId)!
      const teamB = teams.find((t) => t.id === teamBId)!

      // Get all matches between these teams
      let completed = supabase
        .from('matches')
        .select(`
          id,
          week_number,
          scheduled_date,
          home_team_id,
          away_team_id,
          home_score,
          away_score,
          winner_team_id,
          status,
          notes
        `)
        .or(`and(home_team_id.eq.${teamAId},away_team_id.eq.${teamBId}),and(home_team_id.eq.${teamBId},away_team_id.eq.${teamAId})`)
        .eq('status', 'completed')
      if (beforeWeek !== undefined) completed = completed.lt('week_number', beforeWeek)
      const matchesResponse = await completed.order('week_number', { ascending: true })
      // A failed read is not "they never met".
      if (matchesResponse?.error) throw matchesResponse.error

      const matches = matchesResponse?.data

      if (!matches) {
        return {
          teamAId,
          teamAName: teamA.name,
          teamBId,
          teamBName: teamB.name,
          wins: 0,
          losses: 0,
          draws: 0,
          pointsFor: 0,
          pointsAgainst: 0,
          avgPointsFor: 0,
          avgPointsAgainst: 0,
          totalMatches: 0,
          matches: []
        }
      }

      let wins = 0
      let losses = 0
      let draws = 0
      let pointsFor = 0
      let pointsAgainst = 0

      const scored = await LeagueService.addGameWins(matches.map((m) => ({
        id: m.id, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, homeScore: m.home_score, awayScore: m.away_score,
        winnerTeamId: m.winner_team_id, status: m.status, notes: m.notes,
      })))

      const matchHistory = matches.map((match, i) => {
        const [homeScore, awayScore] = matchScore(scored[i])
        const isTeamAHome = match.home_team_id === teamAId
        const teamAScore = isTeamAHome ? match.home_score : match.away_score
        const teamBScore = isTeamAHome ? match.away_score : match.home_score

        pointsFor += teamAScore || 0
        pointsAgainst += teamBScore || 0

        let winner: 'team_a' | 'team_b' | 'draw' = 'draw'
        if (match.winner_team_id === teamAId) {
          wins++
          winner = 'team_a'
        } else if (match.winner_team_id === teamBId) {
          losses++
          winner = 'team_b'
        } else {
          draws++
        }

        return {
          matchId: match.id,
          weekNumber: match.week_number,
          date: match.scheduled_date || '',
          homeTeam: isTeamAHome ? teamA.name : teamB.name,
          awayTeam: isTeamAHome ? teamB.name : teamA.name,
          homeScore,
          awayScore,
          winner
        }
      })

      const lastMatch = matchHistory[matchHistory.length - 1]

      return {
        teamAId,
        teamAName: teamA.name,
        teamBId,
        teamBName: teamB.name,
        wins,
        losses,
        draws,
        pointsFor,
        pointsAgainst,
        avgPointsFor: matches.length > 0 ? pointsFor / matches.length : 0,
        avgPointsAgainst: matches.length > 0 ? pointsAgainst / matches.length : 0,
        totalMatches: matches.length,
        matches: matchHistory,
        lastMeeting: lastMatch ? {
          date: lastMatch.date,
          score: `${lastMatch.homeScore}-${lastMatch.awayScore}`,
          winner: lastMatch.winner === 'team_a' ? teamA.name :
                  lastMatch.winner === 'team_b' ? teamB.name : 'Draw'
        } : undefined
      }
    } catch (error) {
      log.error('Error fetching head-to-head record:', error)
      throw error
    }
  }

  /**
   * Get team form indicator (last 5 matches, of the weeks before `beforeWeek` when it is given).
   * A failed read throws: it is not "no results yet".
   */
  static async getTeamForm(teamId: string, beforeWeek?: number, knownName?: string): Promise<TeamFormIndicator | null> {
    const cacheKey = this.viewerKey(`form:${teamId}:${beforeWeek ?? 'all'}`)
    const cached = this.getCache<TeamFormIndicator>(cacheKey)
    if (cached) return cached

    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      let completed = supabase
        .from('matches')
        .select('id, home_team_id, away_team_id, home_score, away_score, winner_team_id')
        .or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`)
        .eq('status', 'completed')
      if (beforeWeek !== undefined) completed = completed.lt('week_number', beforeWeek)
      // COST: team lookup and recent-matches lookup are independent — parallel.
      const [teamResponse, matchesResponse] = await Promise.all([
        knownName
          ? { data: { id: teamId, name: knownName }, error: null }
          : supabase
              .from('teams')
              .select('id, name')
              .eq('id', teamId)
              .maybeSingle(),
        completed.order('week_number', { ascending: false }).limit(5),
      ])
      const failed = teamResponse?.error ?? matchesResponse?.error
      if (failed) throw failed

      const team = teamResponse?.data
      if (!team) return null

      const result = teamForm(teamId, team.name, matchesResponse?.data ?? [])
      if (!result.form.length) return result
      this.setCache(cacheKey, result)
      return result
    } catch (error) {
      log.error('Error fetching team form:', error)
      throw error
    }
  }

  /**
   * Get advanced statistics for a team
   */
  static async getAdvancedTeamStats(
    teamId: string,
    // server callers pass a service-role client: the browser client is anon there and RLS hides private leagues
    db: SupabaseClient<Database> | null = supabase
  ): Promise<AdvancedTeamStats | null> {
    // cache only default-client reads so an anon (RLS-filtered) result never shadows a service-role one
    const cacheKey = db === supabase ? this.viewerKey(`stats:${teamId}`) : null
    const cached = this.getCache<AdvancedTeamStats>(cacheKey)
    if (cached) return cached

    if (!db) {
      throw new Error('Supabase not available')
    }

    try {
      // COST: all of these are independent of each other, so they go in one batch.
      const [
        teamResponse,
        standingResponse,
        picksResponse,
        pokemonStatusesResponse,
        given,
        taken,
      ] = await Promise.all([
        db
          .from('teams')
          .select('id, name')
          .eq('id', teamId)
          .single(),
        db
          .from('standings')
          .select('wins, losses, draws, points_for, points_against')
          .eq('team_id', teamId)
          // a team can have standings rows in more than one league — .single()
          // would error and blank the whole stats card
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        db
          .from('picks')
          .select('id')
          .eq('team_id', teamId),
        db
          .from('team_pokemon_status')
          .select('pick_id, status')
          .eq('team_id', teamId),
        // KO rows name the team a Pokemon played for, so a trade or a drop later moves nothing.
        db.from('match_pokemon_kos').select('ko_count').eq('scorer_team_id', teamId),
        db.from('match_pokemon_kos').select('*').eq('team_id', teamId),
      ])
      const failedRead = [teamResponse, standingResponse, picksResponse, pokemonStatusesResponse]
        .find((r) => r?.error && r.error.code !== 'PGRST116')
      if (failedRead) throw new Error('Could not load the team stats.')

      const team = teamResponse?.data
      if (!team) return null

      const standing = standingResponse?.data
      const picks = picksResponse?.data
      const pickIds = picks?.map((p) => p.id) || []
      const pokemonStatuses = pokemonStatusesResponse?.data

      if (given.error || taken.error) throw new Error('Could not load the KO totals.')
      const kosGiven = given.data ?? []
      const kosTaken = (taken.data ?? []).filter((ko) => victimKey(ko)) // a kill tally has no victim

      // Count from the roster's picks: a free agent claimed mid-season has no
      // team_pokemon_status row yet and is alive.
      const statusByPick = new Map(pokemonStatuses?.map((p) => [p.pick_id, p.status]))
      const rosterStatuses = pickIds.map((id) => statusByPick.get(id) ?? 'alive')
      const activePokemon = rosterStatuses.filter((s) => s === 'alive').length
      const faintedPokemon = rosterStatuses.filter((s) => s === 'fainted').length
      const deadPokemon = rosterStatuses.filter((s) => s === 'dead').length
      const totalPokemon = rosterStatuses.length || 1

      const totalKOsGiven = kosGiven.reduce((sum, ko) => sum + (ko.ko_count || 1), 0)
      const totalKOsTaken = kosTaken.reduce((sum, ko) => sum + (ko.ko_count || 1), 0)

      const wins = standing?.wins || 0
      const losses = standing?.losses || 0
      const draws = standing?.draws || 0
      const matchesPlayed = wins + losses + draws

      const totalPointsFor = standing?.points_for || 0
      const totalPointsAgainst = standing?.points_against || 0
      const pointDifferential = totalPointsFor - totalPointsAgainst

      const avgPointsFor = matchesPlayed > 0 ? totalPointsFor / matchesPlayed : 0
      const avgPointsAgainst = matchesPlayed > 0 ? totalPointsAgainst / matchesPlayed : 0
      const avgKOsGiven = matchesPlayed > 0 ? totalKOsGiven / matchesPlayed : 0

      // Offensive rating: Points per match * (1 + KO efficiency)
      const offensiveRating = avgPointsFor * (1 + avgKOsGiven / 10)

      // Defensive rating: Inverse of points allowed (higher is better)
      const defensiveRating = avgPointsAgainst > 0 ? 100 / avgPointsAgainst : 100

      // Pythagorean expectation: Expected win% based on points scored/allowed
      const pythagoreanExpectation = totalPointsFor > 0 || totalPointsAgainst > 0 ?
        Math.pow(totalPointsFor, 2) / (Math.pow(totalPointsFor, 2) + Math.pow(totalPointsAgainst, 2)) : 0

      const result = {
        teamId,
        teamName: team.name,
        wins,
        losses,
        draws,
        matchesPlayed,
        totalPointsFor,
        avgPointsFor,
        totalKOsGiven,
        avgKOsGiven,
        offensiveRating,
        totalPointsAgainst,
        avgPointsAgainst,
        totalKOsTaken,
        avgKOsTaken: matchesPlayed > 0 ? totalKOsTaken / matchesPlayed : 0,
        defensiveRating,
        pointDifferential,
        avgPointDifferential: matchesPlayed > 0 ? pointDifferential / matchesPlayed : 0,
        pythagoreanExpectation,
        activePokemon,
        faintedPokemon,
        deadPokemon,
        healthyRosterPercentage: (activePokemon / totalPokemon) * 100
      } as AdvancedTeamStats
      this.setCache(cacheKey, result)
      return result
    } catch (error) {
      log.error('Error fetching advanced team stats:', error)
      throw error
    }
  }

  /**
   * Get all team forms for a league (for power rankings)
   */
  static async getAllTeamForms(leagueId: string): Promise<TeamFormIndicator[]> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      // leagueId is a leagues.id — resolve teams via league_teams, not
      // teams.draft_id (which is a drafts.id and never matches)
      const teamsResponse = await supabase
        .from('league_teams')
        .select('team_id')
        .eq('league_id', leagueId)

      const teams = (teamsResponse?.data ?? []).map((t) => ({ id: t.team_id }))

      if (!teams) return []

      const forms = await Promise.all(
        teams.map((team) => this.getTeamForm(team.id))
      )

      return forms.filter((f): f is TeamFormIndicator => f !== null)
    } catch (error) {
      log.error('Error fetching all team forms:', error)
      throw error
    }
  }

  /**
   * Get per-Pokemon stats for the entire league
   */
  static async getLeaguePokemonStats(leagueId: string): Promise<LeaguePokemonStat[]> {
    const cacheKey = this.viewerKey(`league-pokemon-stats:${leagueId}`)
    const cached = this.getCache<LeaguePokemonStat[]>(cacheKey)
    if (cached) return cached

    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      // Get all team_pokemon_status entries for this league with pick and team info
      type StatusWithPick = {
        pick_id: string
        team_id: string
        status: string
        total_kos: number
        matches_played: number
        matches_won: number
        death_match_id: string | null
        death_date: string | null
        // The pick's own team is the current owner; status.team_id goes stale after a trade.
        picks: { pokemon_id: string; pokemon_name: string; cost: number; team_id: string | null; teams: { name: string } | null }
        teams: { name: string }
      }

      const { data, error } = await supabase
        .from('team_pokemon_status')
        .select('pick_id, team_id, status, total_kos, matches_played, matches_won, death_match_id, death_date, picks!inner(pokemon_id, pokemon_name, cost, team_id, teams!inner(name)), teams!inner(name)')
        .eq('league_id', leagueId)

      if (error) throw error

      const records = (data ?? []) as unknown as StatusWithPick[]

      // Get KO counts (times each Pokemon was KO'd/fainted)
      // We need match IDs for this league
      const { data: matchIds, error: matchError } = await supabase
        .from('matches')
        .select('id')
        .eq('league_id', leagueId)

      if (matchError) throw matchError
      const recorded = new Set<string>()
      const leagueMatchIds = (matchIds ?? []).map(m => m.id)

      // Deaths keyed by pick_id (victim), kills keyed by scorer_pick_id —
      // derived from event rows, not the total_kos counter (which drifted)
      const deathCounts = new Map<string, number>()
      const killCounts = new Map<string, number>()
      if (leagueMatchIds.length > 0) {
        const { data: koData, error: koError } = await supabase
          .from('match_pokemon_kos')
          .select('*') // the dropped_* columns exist from migration 069 on
          .in('match_id', leagueMatchIds)

        if (koError) throw koError
        if (koData) {
          for (const event of koData) recorded.add(event.match_id)
          for (const ko of koData) {
            const victim = victimKey(ko)
            const scorer = scorerKey(ko)
            if (victim) deathCounts.set(victim, (deathCounts.get(victim) || 0) + (ko.ko_count || 1))
            if (scorer) killCounts.set(scorer, (killCounts.get(scorer) || 0) + (ko.ko_count || 1))
          }
        }
      }

      const { data: leagueRow, error: leagueError } = await supabase.from('leagues').select('draft_id, settings').eq('id', leagueId).maybeSingle()
      if (leagueError) throw leagueError
      mergeSeriesTotals(leagueRow?.settings, leagueMatchIds, recorded, killCounts, deathCounts)
      const stats: LeaguePokemonStat[] = records.map(record => {
        const matchesPlayed = record.matches_played || 0
        const matchesWon = record.matches_won || 0
        const totalKOs = killCounts.get(record.pick_id) || 0
        const totalDeaths = deathCounts.get(record.pick_id) || 0

        return {
          pickId: record.pick_id,
          pokemonId: record.picks.pokemon_id,
          pokemonName: record.picks.pokemon_name,
          teamId: record.picks.team_id ?? record.team_id,
          teamName: record.picks.teams?.name ?? record.teams.name,
          cost: record.picks.cost || 0,
          status: record.status as 'alive' | 'fainted' | 'dead',
          matchesPlayed,
          matchesWon,
          matchesLost: matchesPlayed - matchesWon,
          winRate: matchesPlayed > 0 ? matchesWon / matchesPlayed : 0,
          totalKOs,
          kosPerMatch: matchesPlayed > 0 ? totalKOs / matchesPlayed : 0,
          totalDeaths,
          kdRatio: totalDeaths > 0 ? totalKOs / totalDeaths : totalKOs,
          deathDate: record.death_date,
        }
      })

      // A free agent claimed mid-season has no team_pokemon_status row yet:
      // list it with zeroes so the roster on this page is complete.
      const draftId = (leagueRow as { draft_id: string | null } | null)?.draft_id
      if (draftId) {
        const { data: draftPicks } = await supabase
          .from('picks')
          .select('id, pokemon_id, pokemon_name, cost, team_id, teams!inner(name)')
          .eq('draft_id', draftId)
        const listed = new Set(stats.map(st => st.pickId))
        type PickRow = { id: string; pokemon_id: string; pokemon_name: string; cost: number | null; team_id: string | null; teams: { name: string } }
        for (const pk of (draftPicks ?? []) as unknown as PickRow[]) {
          if (listed.has(pk.id) || !pk.team_id) continue
          const totalKOs = killCounts.get(pk.id) || 0
          const totalDeaths = deathCounts.get(pk.id) || 0
          stats.push({
            pickId: pk.id,
            pokemonId: pk.pokemon_id,
            pokemonName: pk.pokemon_name,
            teamId: pk.team_id,
            teamName: pk.teams.name,
            cost: pk.cost || 0,
            status: 'alive',
            matchesPlayed: 0,
            matchesWon: 0,
            matchesLost: 0,
            winRate: 0,
            totalKOs,
            kosPerMatch: 0,
            totalDeaths,
            kdRatio: totalDeaths > 0 ? totalKOs / totalDeaths : totalKOs,
            deathDate: null,
          })
        }

        // Dropped Pokemon keep their season numbers; one that did nothing is not listed.
        const dropped = await loadDroppedPicks(supabase, 'draft_id', [draftId])
        if (dropped.length) {
          const { data: droppedStatuses, error: droppedError } = await supabase
            .from('team_pokemon_status').select('*').eq('league_id', leagueId).in('dropped_pick_id', dropped.map(d => d.id))
          if (droppedError) throw droppedError
          for (const pk of dropped) {
            const status = droppedStatuses?.find(st => st.dropped_pick_id === pk.id)
            const matchesPlayed = status?.matches_played || 0
            const matchesWon = status?.matches_won || 0
            const totalKOs = killCounts.get(pk.id) || 0
            const totalDeaths = deathCounts.get(pk.id) || 0
            if (!matchesPlayed && !totalKOs && !totalDeaths) continue
            stats.push({
              pickId: pk.id,
              pokemonId: pk.pokemon_id,
              pokemonName: pk.pokemon_name,
              teamId: pk.team_id,
              teamName: pk.teams?.name ?? '',
              cost: pk.cost,
              status: status?.status ?? 'alive',
              matchesPlayed,
              matchesWon,
              matchesLost: matchesPlayed - matchesWon,
              winRate: matchesPlayed > 0 ? matchesWon / matchesPlayed : 0,
              totalKOs,
              kosPerMatch: matchesPlayed > 0 ? totalKOs / matchesPlayed : 0,
              totalDeaths,
              kdRatio: totalDeaths > 0 ? totalKOs / totalDeaths : totalKOs,
              deathDate: status?.death_date ?? null,
              dropped: true,
            })
          }
        }
      }

      this.setCache(cacheKey, stats)
      return stats
    } catch (error) {
      log.error('Error fetching league Pokemon stats:', error)
      throw error
    }
  }
}

export interface LeaguePokemonStat {
  pickId: string
  pokemonId: string
  pokemonName: string
  teamId: string
  teamName: string
  cost: number
  status: 'alive' | 'fainted' | 'dead'
  matchesPlayed: number
  matchesWon: number
  matchesLost: number
  winRate: number
  totalKOs: number
  kosPerMatch: number
  totalDeaths: number
  kdRatio: number
  deathDate: string | null
  /** Dropped in free agency: no longer on the team's roster. */
  dropped?: boolean
}
