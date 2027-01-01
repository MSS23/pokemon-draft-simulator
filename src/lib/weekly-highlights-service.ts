/**
 * Weekly Highlights Service
 *
 * Weekly summaries (saved by generate_week_summary when a week completes) and highlights (worked out on read).
 */

import { supabase, type Database } from './supabase'
import { loadPicksById, scorerKey, victimKey } from './dropped-picks'
import { formatPokemonName } from '@/utils/pokemon'
import type { WeeklySummaryRow } from '@/types/supabase-helpers'
import { createLogger } from '@/lib/logger'

type KORow = Database['public']['Tables']['match_pokemon_kos']['Row']

const log = createLogger('WeeklyHighlightsService')

export interface WeeklySummary {
  id: string
  leagueId: string
  weekNumber: number

  headline: string | null
  summaryText: string | null

  topPerformerTeamId: string | null
  topPerformerReason: string | null

  mostKosPokemonId: string | null
  mostKosPickId: string | null
  mostKosCount: number

  biggestUpsetMatchId: string | null
  biggestUpsetDescription: string | null

  totalMatches: number
  totalKos: number
  totalDeaths: number
  totalTrades: number

  createdAt: string
  updatedAt: string
}

export interface WeeklyHighlight {
  type: 'dominant_win' | 'high_scoring' | 'shutout' | 'pokemon_milestone' | 'tragic_death'
  title: string
  description: string
  icon: string
  teamId?: string
  matchId?: string
  pickId?: string
}

export class WeeklyHighlightsService {
  /**
   * Generate weekly summary for a completed week
   */
  static async generateWeeklySummary(leagueId: string, weekNumber: number): Promise<WeeklySummary | null> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      // Call database function to generate summary
      const { data: _data, error } = await supabase
        .rpc('generate_week_summary', {
          p_league_id: leagueId,
          p_week_number: weekNumber
        })

      if (error) throw error

      // Fetch the generated summary
      return await this.getWeeklySummary(leagueId, weekNumber)
    } catch (error) {
      log.error('Error generating weekly summary:', error)
      throw error
    }
  }

  /**
   * Get weekly summary for a specific week
   */
  static async getWeeklySummary(leagueId: string, weekNumber: number): Promise<WeeklySummary | null> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      const { data, error } = await supabase
        .from('weekly_summaries')
        .select('*')
        .eq('league_id', leagueId)
        .eq('week_number', weekNumber)
        .single()

      if (error) {
        if (error.code === 'PGRST116') return null // Not found
        throw error
      }

      return {
        id: data.id,
        leagueId: data.league_id,
        weekNumber: data.week_number,
        headline: data.headline,
        summaryText: data.summary_text,
        topPerformerTeamId: data.top_performer_team_id,
        topPerformerReason: data.top_performer_reason,
        mostKosPokemonId: data.most_kos_pokemon_id,
        mostKosPickId: data.most_kos_pick_id,
        mostKosCount: data.most_kos_count || 0,
        biggestUpsetMatchId: data.biggest_upset_match_id,
        biggestUpsetDescription: data.biggest_upset_description,
        totalMatches: data.total_matches || 0,
        totalKos: data.total_kos || 0,
        totalDeaths: data.total_deaths || 0,
        totalTrades: data.total_trades || 0,
        createdAt: data.created_at,
        updatedAt: data.updated_at
      }
    } catch (error) {
      log.error('Error fetching weekly summary:', error)
      throw error
    }
  }

  /**
   * The highlights of a week, worked out from its completed matches on every read, so they follow corrected
   * results. Nothing is stored: clients cannot write weekly_highlights (policy weekly_highlights_no_write).
   */
  static async getWeeklyHighlights(leagueId: string, weekNumber: number): Promise<WeeklyHighlight[]> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    const highlights: WeeklyHighlight[] = []

    // Get all completed matches for the week
    // Join queries use relationships not in generated types, so we cast
    type MatchWithTeams = {
      id: string
      home_team_id: string
      away_team_id: string
      home_score: number | null
      away_score: number | null
      winner_team_id: string | null
      home_team: { id: string; name: string }
      away_team: { id: string; name: string }
    }

    const { data: rawMatches, error: matchesError } = await supabase
      .from('matches')
      .select(`
        *,
        home_team:teams!matches_home_team_id_fkey(id, name),
        away_team:teams!matches_away_team_id_fkey(id, name)
      `)
      .eq('league_id', leagueId)
      .eq('week_number', weekNumber)
      .eq('status', 'completed')

    if (matchesError) throw new Error(`Failed to load the matches of the week: ${matchesError.message}`)
    const matches = (rawMatches ?? []) as unknown as MatchWithTeams[]
    if (matches.length === 0) return []

    for (const match of matches) {
      const homeScore = match.home_score || 0
      const awayScore = match.away_score || 0
      const scoreDiff = Math.abs(homeScore - awayScore)

      // Dominant win (3+ game difference) — skip draws (no winner recorded)
      if (scoreDiff >= 3 && match.winner_team_id) {
        const winnerIsHome = match.winner_team_id === match.home_team_id
        const winner = winnerIsHome ? match.home_team : match.away_team
        const loser = winnerIsHome ? match.away_team : match.home_team
        const winnerScore = winnerIsHome ? homeScore : awayScore
        const loserScore = winnerIsHome ? awayScore : homeScore

        highlights.push({
          type: 'dominant_win',
          title: `${winner.name} Dominates!`,
          description: `${winner.name} crushes ${loser.name} ${winnerScore}-${loserScore} in a dominant performance`,
          icon: '💪',
          teamId: winner.id,
          matchId: match.id
        })
      }

      // High scoring match (8+ total games)
      if (homeScore + awayScore >= 8) {
        highlights.push({
          type: 'high_scoring',
          title: 'Epic Battle!',
          description: `${match.home_team.name} and ${match.away_team.name} put on a show with a ${homeScore}-${awayScore} thriller`,
          icon: '🔥',
          matchId: match.id
        })
      }

      // Shutout: winner concedes zero across a multi-game series
      if (match.winner_team_id && (homeScore === 0) !== (awayScore === 0) && homeScore + awayScore >= 2) {
        const winner = homeScore > 0 ? match.home_team : match.away_team
        highlights.push({
          type: 'shutout',
          title: 'Perfect Defense!',
          description: `${winner.name} delivers a flawless shutout victory`,
          icon: '🛡️',
          teamId: winner.id,
          matchId: match.id
        })
      }
    }

    const { data: weekKOs, error: kosError } = await supabase
      .from('match_pokemon_kos')
      .select('*, matches!inner(league_id, week_number)') // the dropped_* columns exist from migration 069 on
      .eq('matches.league_id', leagueId)
      .eq('matches.week_number', weekNumber)

    if (kosError) throw new Error(`Failed to load the KOs of the week: ${kosError.message}`)
    const koRows = (weekKOs ?? []) as unknown as KORow[]
    const pokemon = await loadPicksById(supabase, koRows.flatMap(r => [scorerKey(r), victimKey(r)]))
    // A dropped Pokemon has no pick to link, only its name.
    const subject = (p: { id: string; team_id: string; dropped?: true }) => ({ pickId: p.dropped ? undefined : p.id, teamId: p.team_id })

    // KO Leader: kills per SCORER across the week.
    const killTotals = new Map<string, number>()
    for (const row of koRows) {
      const id = scorerKey(row)
      if (id) killTotals.set(id, (killTotals.get(id) || 0) + (row.ko_count || 1))
    }
    const topEntry = [...killTotals.entries()].sort((a, b) => b[1] - a[1])[0]
    const leader = topEntry && pokemon.get(topEntry[0])
    if (leader) {
      highlights.push({
        type: 'pokemon_milestone',
        title: 'KO Leader!',
        description: `${formatPokemonName(leader.pokemon_name)} from ${leader.teams?.name ?? 'a team'} racks up ${topEntry[1]} KOs this week`,
        icon: '⚡',
        ...subject(leader)
      })
    }

    for (const row of koRows) {
      const fallen = row.is_death ? pokemon.get(victimKey(row) ?? '') : undefined
      if (!fallen) continue
      highlights.push({
        type: 'tragic_death',
        title: 'Fallen Warrior',
        description: `RIP ${formatPokemonName(fallen.pokemon_name)} from ${fallen.teams?.name ?? 'a team'} - taken too soon`,
        icon: '💀',
        ...subject(fallen)
      })
    }

    return highlights
  }

  /**
   * Get all summaries for a league (for history view)
   */
  static async getLeagueSummaries(leagueId: string): Promise<WeeklySummary[]> {
    if (!supabase) {
      throw new Error('Supabase not available')
    }

    try {
      const { data, error } = await supabase
        .from('weekly_summaries')
        .select('*')
        .eq('league_id', leagueId)
        .order('week_number', { ascending: false })

      if (error) throw error

      return (data || []).map((d: WeeklySummaryRow) => ({
        id: d.id,
        leagueId: d.league_id,
        weekNumber: d.week_number,
        headline: d.headline,
        summaryText: d.summary_text,
        topPerformerTeamId: d.top_performer_team_id,
        topPerformerReason: d.top_performer_reason,
        mostKosPokemonId: d.most_kos_pokemon_id,
        mostKosPickId: d.most_kos_pick_id,
        mostKosCount: d.most_kos_count || 0,
        biggestUpsetMatchId: d.biggest_upset_match_id,
        biggestUpsetDescription: d.biggest_upset_description,
        totalMatches: d.total_matches || 0,
        totalKos: d.total_kos || 0,
        totalDeaths: d.total_deaths || 0,
        totalTrades: d.total_trades || 0,
        createdAt: d.created_at,
        updatedAt: d.updated_at
      }))
    } catch (error) {
      log.error('Error fetching league summaries:', error)
      throw error
    }
  }
}
