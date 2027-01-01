/**
 * Match KO Service
 *
 * Handles Pokemon knockout tracking and status management for VGC draft leagues
 * during league matches.
 */

import { loadPicksById, scorerKey, victimKey } from './dropped-picks'
import { supabase } from './supabase'
import { createLogger } from './logger'
import { buildMatchGameRows, type GameResultInput } from './match-score'

const log = createLogger('MatchKOService')

import type {
  MatchPokemonKO,
  TeamPokemonStatus,
  Pick
} from '@/types'
import type { TeamPokemonStatusRow } from '@/types/supabase-helpers'

export class MatchKOService {
  /**
   * Writes a confirmed match's per-game rows, kill tallies (scorer_pick_id),
   * faints (victim pick_id) and each pick's match stats. Shared by the
   * recorder modal and the match report page so both record the same way.
   */
  static async recordMatchStats(input: {
    matchId: string
    homeTeamId: string
    awayTeamId: string
    games: GameResultInput[]
    gameKOs: Record<number, { home: Array<{ pickId: string; koCount: number; faintedCount: number; isDeath?: boolean }>; away: Array<{ pickId: string; koCount: number; faintedCount: number; isDeath?: boolean }> } | undefined>
    picks: Pick[]
    winnerTeamId: string | null
  }): Promise<void> {
    const { matchId, homeTeamId, awayTeamId, games, gameKOs, picks, winnerTeamId } = input
    const hasRosters = picks.length > 0
    await this.saveGameResults(buildMatchGameRows(matchId, games, gameKOs, homeTeamId, awayTeamId, hasRosters))

    // Kills carry scorer attribution (scorer_pick_id); faints are victim rows (pick_id).
    const pickIds = new Set(picks.map(p => p.id))
    for (const game of games.filter(g => !g.isDnf && g.winnerTeamId !== null)) {
      const data = gameKOs[game.gameNumber]
      if (!data) continue
      for (const side of ['home', 'away'] as const) {
        const teamId = side === 'home' ? homeTeamId : awayTeamId
        for (const ko of data[side]) {
          if (!pickIds.has(ko.pickId)) continue // off-roster Pokemon from a replay: flagged, not recorded
          if (ko.koCount > 0) {
            await this.recordKillTally({ matchId, gameNumber: game.gameNumber, scorerPickId: ko.pickId, scorerTeamId: teamId, kills: ko.koCount })
          }
          if (ko.faintedCount > 0) {
            await this.recordPokemonKO(matchId, game.gameNumber, ko.pickId, ko.faintedCount, ko.isDeath ?? false)
          }
        }
      }
    }

    for (const pick of picks) {
      await this.updatePokemonMatchStats(pick.id, pick.teamId === winnerTeamId)
    }
  }

  /**
   * Record a Pokemon KO/faint during a match
   *
   * @param matchId - Match UUID
   * @param gameNumber - Which game in best-of-X (1, 2, 3, etc.)
   * @param pickId - Pick UUID (identifies the Pokemon on a team)
   * @param koCount - Number of times this Pokemon fainted in this game
   * @param isDeath - Reserved for future use
   * @param details - Optional battle details (opponent, move, turn, etc.)
   */
  static async recordPokemonKO(
    matchId: string,
    gameNumber: number,
    pickId: string,
    koCount: number = 1,
    isDeath: boolean = false,
    details?: {
      opponentPokemon?: string
      moveUsed?: string
      turnNumber?: number
      damage?: number
      [key: string]: unknown
    }
  ): Promise<MatchPokemonKO> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    // Get pick details to satisfy NOT NULL columns on match_pokemon_kos
    // (pokemon_id, pokemon_name, team_id are all required by the schema).
    const pickResponse = await supabase
      .from('picks')
      .select('pokemon_id, pokemon_name, team_id')
      .eq('id', pickId)
      .single()

    if (pickResponse.error || !pickResponse.data) {
      throw new Error(`Failed to find pick: ${pickResponse.error?.message || 'Not found'}`)
    }

    const pick = pickResponse.data

    // Insert KO record
    const { data, error } = await supabase
      .from('match_pokemon_kos')
      .insert({
        match_id: matchId,
        game_number: gameNumber,
        pick_id: pickId,
        pokemon_id: pick.pokemon_id,
        pokemon_name: pick.pokemon_name,
        team_id: pick.team_id,
        ko_count: koCount,
        is_death: isDeath,
        ko_details: details || null,
      })
      .select()
      .single()

    if (error) {
      throw new Error(`Failed to record Pokemon KO: ${error?.message || 'Unknown error'}`)
    }

    // If death, mark Pokemon as dead in status table.
    // (No KO-counter bump here: pick_id is the VICTIM — faints are not kills.)
    if (isDeath) {
      await this.markPokemonDead(pickId, matchId, details)
    }

    return {
      id: data.id,
      matchId: data.match_id,
      gameNumber: data.game_number,
      pokemonId: data.pokemon_id,
      pickId: data.pick_id,
      koCount: data.ko_count,
      isDeath: data.is_death,
      koDetails: data.ko_details,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    }
  }

  /**
   * Mark a Pokemon as inactive (removed from roster)
   *
   * @param pickId - Pick UUID
   * @param matchId - Match where Pokemon died
   * @param details - Death details (opponent, move, etc.)
   */
  static async markPokemonDead(
    pickId: string,
    matchId: string,
    details?: {
      opponentTeam?: string
      opponentPokemon?: string
      moveUsed?: string
      [key: string]: unknown
    }
  ): Promise<TeamPokemonStatus> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    // Scope by league: (pick_id, league_id) is the table's unique key, and a
    // draft's picks can appear in more than one league (e.g. league + knockout).
    const { data: match } = await supabase
      .from('matches')
      .select('league_id')
      .eq('id', matchId)
      .single()

    let query = supabase
      .from('team_pokemon_status')
      .update({
        status: 'dead' as const,
        death_match_id: matchId,
        death_date: new Date().toISOString(),
        death_details: details || null,
      })
      .eq('pick_id', pickId)
    if (match?.league_id) query = query.eq('league_id', match.league_id)
    const { data, error } = await query.select().single()

    if (error) {
      throw new Error(`Failed to mark Pokemon as dead: ${error?.message || 'Unknown error'}`)
    }

    return this.mapToTeamPokemonStatus(data)
  }

  /**
   * Get Pokemon status for a specific pick in a league
   *
   * @param pickId - Pick UUID
   * @param leagueId - League UUID
   */
  static async getPokemonStatus(
    pickId: string,
    leagueId: string
  ): Promise<TeamPokemonStatus | null> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    const { data, error } = await supabase
      .from('team_pokemon_status')
      .select('id, pick_id, pokemon_id, pokemon_name, team_id, league_id, status, total_kos, matches_played, matches_won, death_match_id, death_date, death_details, notes, created_at, updated_at')
      .eq('pick_id', pickId)
      .eq('league_id', leagueId)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        // Not found - return null
        return null
      }
      throw new Error(`Failed to get Pokemon status: ${error?.message || 'Unknown error'}`)
    }

    return this.mapToTeamPokemonStatus(data)
  }

  /**
   * Get all Pokemon KOs for a specific match
   *
   * @param matchId - Match UUID
   */
  static async getMatchKOs(matchId: string): Promise<MatchPokemonKO[]> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    const { data, error } = await supabase
      .from('match_pokemon_kos')
      .select('id, match_id, game_number, pokemon_id, pick_id, ko_count, is_death, ko_details, created_at, updated_at')
      .eq('match_id', matchId)
      .order('game_number', { ascending: true })
      .order('created_at', { ascending: true })

    if (error) {
      throw new Error(`Failed to get match KOs: ${error?.message || 'Unknown error'}`)
    }

    return (data ?? []).map((ko: Record<string, unknown>) => ({
      id: ko.id as string,
      matchId: ko.match_id as string,
      gameNumber: ko.game_number as number,
      pokemonId: ko.pokemon_id as string,
      pickId: (ko.pick_id as string) || '',
      koCount: (ko.ko_count as number) || 1,
      isDeath: (ko.is_death as boolean) || false,
      koDetails: (ko.ko_details as Record<string, unknown>) || null,
      createdAt: ko.created_at as string,
      updatedAt: (ko.updated_at as string) || ko.created_at as string,
    }))
  }

  /**
   * Initialize Pokemon status records for all picks in a league team
   *
   * @param leagueId - League UUID
   * @param teamId - Team UUID
   * @param picks - Array of picks to initialize
   */
  static async initializePokemonStatus(
    leagueId: string,
    teamId: string,
    picks: Pick[]
  ): Promise<void> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    const statusRecords = picks.map(pick => ({
      pick_id: pick.id,
      pokemon_id: pick.pokemonId,
      pokemon_name: pick.pokemonName,
      team_id: teamId,
      league_id: leagueId,
      status: 'alive' as const,
      total_kos: 0,
      matches_played: 0,
      matches_won: 0,
    }))

    const { error } = await supabase
      .from('team_pokemon_status')
      .upsert(statusRecords, {
        onConflict: 'pick_id,league_id',
        ignoreDuplicates: false,
      })

    if (error) {
      throw new Error(`Failed to initialize Pokemon status: ${error?.message || 'Unknown error'}`)
    }
  }

  /**
   * Get all Pokemon status records for a team in a league
   *
   * @param teamId - Team UUID
   * @param leagueId - League UUID
   */
  static async getTeamPokemonStatuses(
    teamId: string,
    leagueId: string
  ): Promise<TeamPokemonStatus[]> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    // Key on the roster's picks, not team_pokemon_status.team_id: a trade moves
    // picks.team_id but leaves the status row naming the old team.
    const { data: picks, error: picksError } = await supabase
      .from('picks')
      .select('id')
      .eq('team_id', teamId)
    if (picksError) {
      throw new Error(`Failed to get team Pokemon statuses: ${picksError.message || 'Unknown error'}`)
    }
    if (!picks || picks.length === 0) return []

    const { data, error } = await supabase
      .from('team_pokemon_status')
      .select('id, pick_id, pokemon_id, pokemon_name, team_id, league_id, status, total_kos, matches_played, matches_won, death_match_id, death_date, death_details, notes, created_at, updated_at')
      .in('pick_id', picks.map(p => p.id))
      .eq('league_id', leagueId)
      .order('created_at', { ascending: true })

    if (error) {
      throw new Error(`Failed to get team Pokemon statuses: ${error?.message || 'Unknown error'}`)
    }

    return (data ?? []).map(row => this.mapToTeamPokemonStatus({ ...row, team_id: teamId }))
  }

  /**
   * Update Pokemon match statistics after a match completes
   *
   * @param pickId - Pick UUID
   * @param won - Whether the team won the match
   */
  static async updatePokemonMatchStats(
    pickId: string,
    won: boolean
  ): Promise<void> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    // Increment matches_played and optionally matches_won
    const { error } = await supabase.rpc('increment_pokemon_match_stats', {
      p_pick_id: pickId,
      p_won: won,
    })

    // If RPC doesn't exist, use manual update
    if (error && (error.code === '42883' || error.code === 'PGRST202')) {
      const { data: current, error: fetchError } = await supabase
        .from('team_pokemon_status')
        .select('matches_played, matches_won')
        .eq('pick_id', pickId)
        .single()

      if (fetchError) {
        throw new Error(`Failed to fetch Pokemon stats: ${fetchError.message}`)
      }

      const { error: updateError } = await supabase
        .from('team_pokemon_status')
        .update({
          matches_played: (current.matches_played || 0) + 1,
          matches_won: won ? (current.matches_won || 0) + 1 : current.matches_won,
        })
        .eq('pick_id', pickId)

      if (updateError) {
        throw new Error(`Failed to update Pokemon match stats: ${updateError.message}`)
      }
    } else if (error) {
      throw new Error(`Failed to update Pokemon match stats: ${error?.message || 'Unknown error'}`)
    }
  }

  /**
   * Map database record to TeamPokemonStatus type
   *
   * @private
   */
  private static mapToTeamPokemonStatus(data: TeamPokemonStatusRow): TeamPokemonStatus {
    return {
      id: data.id,
      pickId: data.pick_id,
      teamId: data.team_id,
      leagueId: data.league_id,
      status: data.status,
      totalKos: data.total_kos || 0,
      matchesPlayed: data.matches_played || 0,
      matchesWon: data.matches_won || 0,
      deathMatchId: data.death_match_id,
      deathDate: data.death_date,
      deathDetails: data.death_details,
      notes: data.notes,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    }
  }

  /**
   * Get Pokemon with most KOs in a league (leaderboard)
   *
   * @param leagueId - League UUID
   * @param limit - Number of results to return
   */
  static async getKOLeaderboard(
    leagueId: string,
    limit: number = 10
  ): Promise<Array<{
    pickId: string
    pokemonId: string
    pokemonName: string
    totalKos: number
    matchesPlayed: number
    teamId: string
  }>> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    // Derive kills from the KO event log (scorer_pick_id = the killer) instead
    // of the team_pokemon_status.total_kos counter, which drifted whenever an
    // undo happened or the counter update was blocked by RLS.
    const { data: matches, error: matchError } = await supabase
      .from('matches')
      .select('id')
      .eq('league_id', leagueId)
    if (matchError) {
      throw new Error(`Failed to get KO leaderboard: ${matchError.message}`)
    }
    if (!matches || matches.length === 0) return []

    const { data: koRows, error } = await supabase
      .from('match_pokemon_kos')
      .select('scorer_pick_id, scorer_team_id, ko_count')
      .in('match_id', matches.map(m => m.id))
      .not('scorer_pick_id', 'is', null)

    if (error) {
      throw new Error(`Failed to get KO leaderboard: ${error?.message || 'Unknown error'}`)
    }

    const kills = new Map<string, { teamId: string; total: number }>()
    for (const row of (koRows ?? []) as Array<{ scorer_pick_id: string; scorer_team_id: string | null; ko_count: number | null }>) {
      const entry = kills.get(row.scorer_pick_id) || { teamId: row.scorer_team_id || '', total: 0 }
      entry.total += row.ko_count || 1
      kills.set(row.scorer_pick_id, entry)
    }
    if (kills.size === 0) return []

    const pickIds = Array.from(kills.keys())
    const [{ data: picks }, { data: statuses }] = await Promise.all([
      supabase.from('picks').select('id, pokemon_id, pokemon_name').in('id', pickIds),
      supabase.from('team_pokemon_status').select('pick_id, matches_played').eq('league_id', leagueId).in('pick_id', pickIds),
    ])
    const pickMap = new Map((picks ?? []).map(p => [p.id, p]))
    const playedMap = new Map((statuses ?? []).map(s => [s.pick_id, s.matches_played || 0]))

    return Array.from(kills.entries())
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, limit)
      .map(([pickId, entry]) => ({
        pickId,
        pokemonId: pickMap.get(pickId)?.pokemon_id || '',
        pokemonName: pickMap.get(pickId)?.pokemon_name || 'Unknown',
        totalKos: entry.total,
        matchesPlayed: playedMap.get(pickId) || 0,
        teamId: entry.teamId,
      }))
  }

  /**
   * Get total faint/death counts for all Pokemon in a league
   *
   * Returns a map of pickId -> total times that Pokemon was KO'd (fainted)
   *
   * @param leagueId - League UUID
   */
  static async getDeathCounts(
    leagueId: string
  ): Promise<Map<string, number>> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    // Get all match IDs for this league
    const { data: matches, error: matchError } = await supabase
      .from('matches')
      .select('id')
      .eq('league_id', leagueId)

    if (matchError) {
      throw new Error(`Failed to get league matches: ${matchError.message}`)
    }

    if (!matches || matches.length === 0) {
      return new Map()
    }

    const matchIds = matches.map(m => m.id)

    // Query match_pokemon_kos for all league matches.
    // pick_id = the Pokemon that was KO'd/fainted, ko_count = number of faints.
    const { data: koData, error: koError } = await supabase
      .from('match_pokemon_kos')
      .select('pick_id, ko_count')
      .in('match_id', matchIds)

    if (koError) {
      throw new Error(`Failed to get death counts: ${koError.message}`)
    }

    const deathMap = new Map<string, number>()
    for (const ko of koData ?? []) {
      if (ko.pick_id) {
        deathMap.set(ko.pick_id, (deathMap.get(ko.pick_id) || 0) + (ko.ko_count || 1))
      }
    }

    return deathMap
  }

  // ============================================================
  // Scorer-attributed KO events  (Milestone A: real league scoring)
  // ------------------------------------------------------------
  // The original recordPokemonKO captures only the victim. These methods
  // record full attribution so a match score can be computed deterministically
  // as count-of-KOs-scored-by-each-team. Both teams' rosters appear in the
  // logger UI and KOs are submitted as scorer→victim events.

  /**
   * Record a single KO event with full scorer attribution.
   * Returns the inserted event id so the UI can offer "undo".
   */
  static async recordScoredKO(params: {
    matchId: string
    gameNumber?: number
    scorerPickId: string
    scorerTeamId: string
    victimPickId: string
    victimTeamId: string
    turnNumber?: number
    recordedBy?: string | null
    /** Victim is permanently eliminated (nuzlocke): feeds the weekly Fallen Warrior highlight. */
    isDeath?: boolean
  }): Promise<{ id: string }> {
    if (!supabase) throw new Error('Supabase client not initialized')

    // Resolve pokemon_id for the victim (required by the original schema column)
    const { data: victim, error: victimErr } = await supabase
      .from('picks')
      .select('pokemon_id, pokemon_name')
      .eq('id', params.victimPickId)
      .single()
    if (victimErr || !victim) {
      throw new Error(`Victim pick not found: ${victimErr?.message ?? 'missing'}`)
    }

    const insertRow = {
      match_id: params.matchId,
      game_number: params.gameNumber ?? 1,
      pick_id: params.victimPickId,
      pokemon_id: victim.pokemon_id,
      pokemon_name: victim.pokemon_name,
      team_id: params.victimTeamId,
      scorer_pick_id: params.scorerPickId,
      scorer_team_id: params.scorerTeamId,
      turn_number: params.turnNumber ?? null,
      recorded_by: params.recordedBy ?? null,
      ko_count: 1,
      is_death: params.isDeath ?? false,
    }

    const { data, error } = await supabase
      .from('match_pokemon_kos')
      .insert(insertRow)
      .select('id')
      .single()
    if (error || !data) {
      throw new Error(`Failed to record KO: ${error?.message ?? 'unknown'}`)
    }

    if (params.isDeath) {
      await this.markPokemonDead(params.victimPickId, params.matchId)
    }

    return { id: data.id }
  }

  /**
   * Record a per-game kill total for one Pokemon (used by the match recorder
   * modal, which collects totals rather than individual scorer→victim events).
   * Kill rows carry scorer_* attribution and a NULL pick_id so they are never
   * mistaken for faints; death/faint totals go through recordPokemonKO instead.
   */
  static async recordKillTally(params: {
    matchId: string
    gameNumber: number
    scorerPickId: string
    scorerTeamId: string
    kills: number
    recordedBy?: string | null
  }): Promise<void> {
    if (!supabase) throw new Error('Supabase client not initialized')
    if (params.kills <= 0) return

    const { data: scorer, error: scorerErr } = await supabase
      .from('picks')
      .select('pokemon_id, pokemon_name')
      .eq('id', params.scorerPickId)
      .single()
    if (scorerErr || !scorer) {
      throw new Error(`Scorer pick not found: ${scorerErr?.message ?? 'missing'}`)
    }

    const { error } = await supabase
      .from('match_pokemon_kos')
      .insert({
        match_id: params.matchId,
        game_number: params.gameNumber,
        pick_id: null,
        pokemon_id: scorer.pokemon_id,
        pokemon_name: scorer.pokemon_name,
        team_id: params.scorerTeamId,
        scorer_pick_id: params.scorerPickId,
        scorer_team_id: params.scorerTeamId,
        recorded_by: params.recordedBy ?? null,
        ko_count: params.kills,
        is_death: false, // kill rows have no victim, so they are never deaths
      } as never)
    if (error) {
      throw new Error(`Failed to record kill tally: ${error.message}`)
    }
  }

  /**
   * Persist per-game results into match_games (Bo3/Bo5 game winners used to
   * be collapsed into matches.home_score/away_score and lost). Upsert keyed
   * on (match_id, game_number) so re-recording a match overwrites cleanly.
   * Best-effort: display-grade data, so failures are logged, not thrown.
   */
  static async saveGameResults(
    rows: Array<{
      match_id: string
      game_number: number
      winner_team_id: string | null
      home_team_score: number
      away_team_score: number
    }>
  ): Promise<void> {
    if (!supabase || rows.length === 0) return
    const { error } = await supabase
      .from('match_games')
      .upsert(rows.map(r => ({ ...r, completed_at: new Date().toISOString() })) as never,
        { onConflict: 'match_id,game_number' })
    if (error) {
      // Pre-migration environments lack the unique index the upsert needs —
      // fall back to plain inserts (duplicates on re-record are tolerable).
      const { error: insertError } = await supabase
        .from('match_games')
        .insert(rows.map(r => ({ ...r, completed_at: new Date().toISOString() })) as never)
      if (insertError) {
        log.warn('Failed to save per-game results:', insertError)
      }
    }
  }

  /** Per-game results for a match, ordered by game number. */
  static async getMatchGames(matchId: string): Promise<Array<{
    gameNumber: number
    winnerTeamId: string | null
    homeTeamScore: number
    awayTeamScore: number
  }>> {
    if (!supabase) return []
    const { data, error } = await supabase
      .from('match_games')
      .select('game_number, winner_team_id, home_team_score, away_team_score')
      .eq('match_id', matchId)
      .order('game_number', { ascending: true })
    if (error || !data) return []
    return data.map(g => ({
      gameNumber: g.game_number,
      winnerTeamId: g.winner_team_id,
      homeTeamScore: g.home_team_score || 0,
      awayTeamScore: g.away_team_score || 0,
    }))
  }

  /**
   * Remove a KO event (undo). Only the recorder or a commissioner should call
   * this; RLS on the table is the actual gate.
   */
  static async deleteScoredKO(eventId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase client not initialized')
    const { error } = await supabase
      .from('match_pokemon_kos')
      .delete()
      .eq('id', eventId)
    if (error) throw new Error(`Failed to delete KO: ${error.message}`)
  }

  /**
   * Full ordered KO log for a match — used by the scoring UI and the
   * match detail view. Sorted by turn then created_at.
   */
  static async listMatchKOEvents(matchId: string): Promise<Array<{
    id: string
    matchId: string
    gameNumber: number
    turnNumber: number | null
    scorerPickId: string | null
    scorerTeamId: string | null
    victimPickId: string | null
    victimTeamId: string | null
    koCount: number
    /** Named even when the Pokemon has since been traded or dropped. */
    scorer: { pokemonId: string; pokemonName: string } | null
    /** Null on a kill tally: KOs without a known victim. */
    victim: { pokemonId: string; pokemonName: string } | null
    recordedBy: string | null
    createdAt: string
  }>> {
    if (!supabase) throw new Error('Supabase client not initialized')
    const { data, error } = await supabase
      .from('match_pokemon_kos')
      .select('*') // the dropped_* columns exist from migration 069 on
      .eq('match_id', matchId)
      .order('turn_number', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
    if (error) throw new Error(`Failed to list KO events: ${error.message}`)
    const rows = data ?? []
    const picks = await loadPicksById(supabase, rows.flatMap(r => [scorerKey(r), victimKey(r)]))
    const named = (id: string | null) => {
      const pick = id ? picks.get(id) : undefined
      return pick ? { pokemonId: pick.pokemon_id, pokemonName: pick.pokemon_name } : null
    }
    // The row's own pokemon_* name the victim, or the scorer on a kill tally.
    const own = (r: (typeof rows)[number]) => ({ pokemonId: r.pokemon_id, pokemonName: r.pokemon_name ?? 'Dropped Pokémon' })
    return rows.map(r => ({
      id: r.id,
      matchId: r.match_id,
      gameNumber: r.game_number,
      turnNumber: r.turn_number ?? null,
      koCount: r.ko_count || 1,
      scorer: named(scorerKey(r)) ?? (victimKey(r) ? null : own(r)),
      victim: victimKey(r) ? named(victimKey(r)) ?? own(r) : null,
      scorerPickId: r.scorer_pick_id ?? null,
      scorerTeamId: r.scorer_team_id ?? null,
      victimPickId: r.pick_id,
      victimTeamId: r.team_id ?? null,
      recordedBy: r.recorded_by ?? null,
      createdAt: r.created_at,
    }))
  }

  /**
   * Authoritative match score from KO events.
   * Counts attributed KOs per team — never trusts client-submitted scores.
   */
  static async tallyMatchScore(matchId: string): Promise<{
    homeTeamId: string | null
    awayTeamId: string | null
    homeScore: number
    awayScore: number
    totalKOs: number
  }> {
    if (!supabase) throw new Error('Supabase client not initialized')

    // Try the helper RPC first (added in add-ko-scorer-attribution.sql)
    type TallyRow = {
      home_team_id: string | null
      away_team_id: string | null
      home_score: number
      away_score: number
      ko_count: number
    }
    const rpcResult = await (supabase as unknown as {
      rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: TallyRow[] | null; error: { code?: string; message: string } | null }>
    }).rpc('tally_match_score', { p_match_id: matchId })

    if (rpcResult.error && rpcResult.error.code !== '42883' && rpcResult.error.code !== 'PGRST202') {
      // Real failure (not "function does not exist")
      throw new Error(`Failed to tally match score: ${rpcResult.error.message}`)
    }

    if (rpcResult.data && rpcResult.data.length > 0) {
      const row = rpcResult.data[0]
      return {
        homeTeamId: row.home_team_id,
        awayTeamId: row.away_team_id,
        homeScore: row.home_score,
        awayScore: row.away_score,
        totalKOs: row.ko_count,
      }
    }

    // Fallback: compute in JS by reading the match + KO rows.
    const { data: match } = await supabase
      .from('matches')
      .select('home_team_id, away_team_id')
      .eq('id', matchId)
      .single()

    const events = await this.listMatchKOEvents(matchId)
    const home = events.filter(e => e.scorerTeamId === match?.home_team_id).length
    const away = events.filter(e => e.scorerTeamId === match?.away_team_id).length
    return {
      homeTeamId: match?.home_team_id ?? null,
      awayTeamId: match?.away_team_id ?? null,
      homeScore: home,
      awayScore: away,
      totalKOs: events.filter(e => e.scorerTeamId !== null).length,
    }
  }

  /**
   * Get all inactive Pokemon in a league
   *
   * @param leagueId - League UUID
   */
  static async getDeadPokemon(leagueId: string): Promise<TeamPokemonStatus[]> {
    if (!supabase) {
      throw new Error('Supabase client not initialized')
    }

    const { data, error } = await supabase
      .from('team_pokemon_status')
      .select('id, pick_id, pokemon_id, pokemon_name, team_id, league_id, status, total_kos, matches_played, matches_won, death_match_id, death_date, death_details, notes, created_at, updated_at')
      .eq('league_id', leagueId)
      .eq('status', 'dead')
      .order('death_date', { ascending: false })

    if (error) {
      throw new Error(`Failed to get dead Pokemon: ${error?.message || 'Unknown error'}`)
    }

    return (data ?? []).map(this.mapToTeamPokemonStatus)
  }
}
