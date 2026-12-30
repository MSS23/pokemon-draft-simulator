/**
 * Commissioner Service
 *
 * Operations restricted to league commissioners:
 * - Match result overrides
 * - Force advance week
 * - Announcements
 */

import { supabase } from './supabase'
import { createLogger } from '@/lib/logger'
import { LeagueService } from './league-service'

const log = createLogger('CommissionerService')

export interface Announcement {
  id: string
  title: string
  body: string
  pinned: boolean
  createdAt: string
}

export class CommissionerService {
  /**
   * Override a match result (commissioner only)
   */
  static async overrideMatchResult(
    matchId: string,
    homeScore: number,
    awayScore: number,
    winnerId: string | null
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase not available')

    await LeagueService.recalculateStandings(await LeagueService.writeDirectResult(matchId, { homeScore, awayScore, winnerTeamId: winnerId }))

    log.info(`Match ${matchId} overridden: ${homeScore}-${awayScore}`)
  }

  /**
   * Force advance week (skips incomplete match check)
   */
  static async forceAdvanceWeek(leagueId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not available')

    // One transaction server-side: commissioner check, advance (or complete
    // the league after the last week) and cancel the skipped week's matches.
    const { data, error } = await supabase.rpc('force_advance_week', { p_league_id: leagueId })

    if (error || !data) {
      throw new Error(`Failed to advance week: ${error?.code === '42501' ? 'not permitted' : error?.message || 'unknown error'}`)
    }

    log.info(`League ${leagueId} force-advanced to week ${data.currentWeek} (${data.status})`)
  }

  /**
   * Get league announcements (stored in league settings JSONB)
   */
  static async getAnnouncements(leagueId: string): Promise<Announcement[]> {
    if (!supabase) throw new Error('Supabase not available')

    const { data } = await supabase
      .from('leagues')
      .select('settings')
      .eq('id', leagueId)
      .single()

    const settings = (data?.settings || {}) as Record<string, unknown>
    return (settings.announcements || []) as Announcement[]
  }

  /** The list is changed as saved now, so nobody else's announcement or setting is lost. */
  private static changeAnnouncements(leagueId: string, change: (list: Announcement[]) => Announcement[]): Promise<void> {
    return LeagueService.changeLeagueSettings(leagueId, s => ({ ...s, announcements: change((s.announcements ?? []) as Announcement[]) }))
  }

  /**
   * Post an announcement
   */
  static async postAnnouncement(
    leagueId: string,
    title: string,
    body: string,
    pinned: boolean = false
  ): Promise<void> {
    const newAnnouncement: Announcement = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      body,
      pinned,
      createdAt: new Date().toISOString(),
    }
    await this.changeAnnouncements(leagueId, list => [newAnnouncement, ...list])
  }

  /**
   * Delete an announcement
   */
  static async deleteAnnouncement(leagueId: string, announcementId: string): Promise<void> {
    await this.changeAnnouncements(leagueId, list => list.filter(a => a.id !== announcementId))
  }

  /**
   * Toggle pin on an announcement
   */
  static async togglePinAnnouncement(leagueId: string, announcementId: string): Promise<void> {
    await this.changeAnnouncements(leagueId, list => list.map(a => (a.id === announcementId ? { ...a, pinned: !a.pinned } : a)))
  }

  /**
   * Get all matches for a league with full details
   */
  static async getAllMatches(leagueId: string): Promise<Array<{
    id: string
    weekNumber: number
    status: string
    homeTeamId: string
    awayTeamId: string
    homeTeamName: string
    awayTeamName: string
    homeScore: number
    awayScore: number
    gameWins?: [number, number]
    winnerTeamId: string | null
    notes: string | null
  }>> {
    if (!supabase) throw new Error('Supabase not available')

    type MatchWithTeams = {
      id: string
      week_number: number
      status: string
      home_team_id: string
      away_team_id: string
      home_score: number
      away_score: number
      winner_team_id: string | null
      notes: string | null
      home_team: { name: string }
      away_team: { name: string }
    }

    const { data, error } = await supabase
      .from('matches')
      .select('id, week_number, status, home_team_id, away_team_id, home_score, away_score, winner_team_id, notes, home_team:teams!matches_home_team_id_fkey(name), away_team:teams!matches_away_team_id_fkey(name)')
      .eq('league_id', leagueId)
      .order('week_number', { ascending: true })

    if (error) throw new Error(`Failed to get matches: ${error?.message || 'Unknown error'}`)

    return LeagueService.addGameWins(((data || []) as unknown as MatchWithTeams[]).map(m => ({
      id: m.id,
      weekNumber: m.week_number,
      status: m.status,
      homeTeamId: m.home_team_id,
      awayTeamId: m.away_team_id,
      homeTeamName: m.home_team.name,
      awayTeamName: m.away_team.name,
      homeScore: m.home_score || 0,
      awayScore: m.away_score || 0,
      winnerTeamId: m.winner_team_id,
      notes: m.notes,
    })))
  }
}
