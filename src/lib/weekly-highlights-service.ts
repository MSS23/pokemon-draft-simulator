/**
 * Weekly summaries, saved by generate_week_summary when a week completes.
 * The highlights on the Results page are worked out from the results instead (weekly-highlights.ts).
 */

import { supabase } from './supabase'
import type { WeeklySummaryRow } from '@/types/supabase-helpers'
import { createLogger } from '@/lib/logger'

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
