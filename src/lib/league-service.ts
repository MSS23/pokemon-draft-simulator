import { matchVideo } from './match-video'
import { notifyDiscord } from './discord-notify'
import { supabase } from './supabase'
import type {
  League,
  Match,
  Standing,
  Team,
  TeamWithPokemonStatus,
  ExtendedLeagueSettings,
} from '@/types'
import type {
  DraftRow,
  LeagueRow,
  LeagueTeamRow,
  MatchRow,
  StandingRow,
  PickRow,
  TeamRow,
} from '@/types/supabase-helpers'
import { MatchKOService } from './match-ko-service'
import { isPlayoffMatch, matchScore, toStandingsGames, type StandingsGame, type StandingsMatch } from './league-standings'
import {
  fixtureDate,
  planScheduleReplacement,
  type ExistingMatch,
  type ImportedFixture,
} from './league-schedule-import'
import { mergeSeriesTotals } from './season-baseline'
import {
  agreeingSide, bestOf, bracketMatchId, endedEarly, foldResults, gamesWon, isFinalSeries, lockBracket, missingRows, rowsByBracketMatch, sameTeams, seedPlayoffs, seriesScore, settleSubmissions, swapSeeds,
  type PlayoffRow,
} from './playoffs'
import { exportTournament, importTournament, type Tournament } from './tournament-service'
import type { MvpSource } from '@/lib/league-mvp'
import { loadDroppedPicks, scorerKey, victimKey } from './dropped-picks'
import { pickKeys, hasGameReport, ownerAtMatch, scoredMatch, scoutGames, type LegacyTotals, type PastTrade, type ScoutMatchRow } from './scouting'
import { RescheduleUnavailableError, type RescheduleAction } from './match-reschedule'
import { createLogger } from '@/lib/logger'
import { leagueCommissionerId } from './league-commissioner'
import { withSettingDefaults } from './league-settings'
import { isTestRoom, listedName } from './public-listing'

const log = createLogger('LeagueService')

/** Shape returned by a draft query with joined teams */
type DraftWithTeams = DraftRow & { teams: TeamRow[] }

/** Shape returned by a match query with joined league and teams */
type MatchWithJoins = MatchRow & {
  league: LeagueRow
  home_team: TeamRow
  away_team: TeamRow
}

/** Shape returned by a match query with joined teams (no league) */
type MatchWithTeams = MatchRow & {
  home_team: TeamRow
  away_team: TeamRow
}

/** Shape returned by a standings query with joined team */
type StandingWithTeam = StandingRow & { team: TeamRow }

/** Shape returned by a league query with joined league_teams containing nested team */
type LeagueWithTeams = LeagueRow & {
  league_teams: Array<{ team: TeamRow }>
}

function mapMatchRow(m: MatchRow): Match {
  return {
    id: m.id,
    leagueId: m.league_id,
    weekNumber: m.week_number,
    matchNumber: m.match_number,
    homeTeamId: m.home_team_id,
    awayTeamId: m.away_team_id,
    scheduledDate: m.scheduled_date,
    status: m.status,
    homeScore: m.home_score,
    awayScore: m.away_score,
    winnerTeamId: m.winner_team_id,
    battleFormat: m.battle_format,
    youtubeUrl: matchVideo(m.youtube_url),
    notes: m.notes,
    createdAt: m.created_at,
    updatedAt: m.updated_at,
    completedAt: m.completed_at,
  }
}

/**
 * Map a raw teams row to the camelCase Team domain type, including the
 * Milestone B identity fields (logo_url, abbreviation, coach_display_name,
 * discord_handle, division_name).
 */
export function mapTeamRowFull(row: TeamRow & {
  logo_url?: string | null
  abbreviation?: string | null
  coach_display_name?: string | null
  discord_handle?: string | null
  division_name?: string | null
}): Team {
  return {
    id: row.id,
    draftId: row.draft_id,
    name: row.name,
    ownerId: row.owner_id,
    budgetRemaining: row.budget_remaining,
    draftOrder: row.draft_order,
    undosRemaining: row.undos_remaining,
    picks: [],
    logoUrl: row.logo_url ?? null,
    abbreviation: row.abbreviation ?? null,
    coachDisplayName: row.coach_display_name ?? null,
    discordHandle: row.discord_handle ?? null,
    divisionName: row.division_name ?? null,
  }
}

function mapLeagueRow(row: LeagueRow): League {
  return {
    id: row.id,
    draftId: row.draft_id,
    name: row.name,
    leagueType: row.league_type,
    seasonNumber: row.season_number,
    status: row.status,
    startDate: row.start_date,
    endDate: row.end_date,
    currentWeek: row.current_week,
    totalWeeks: row.total_weeks,
    settings: row.settings,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export type LeagueSchedule = { weekNumber: number; matches: (Match & { homeTeam: Team; awayTeam: Team })[] }[]
/** What the cross-conference lookups need to know about a league. */
type LeagueHead = Pick<League, 'draftId' | 'leagueType'>

export type MatchConfirmationStatus = 'pending' | 'confirmed' | 'disputed' | 'awaiting_approval'

interface CreateLeagueConfig {
  splitIntoConferences: boolean
  leagueName?: string
  totalWeeks: number
  startDate?: Date
  matchFormat?: 'best_of_1' | 'best_of_3'
  maxMatchesPerWeek?: number
  /** Fixed fixtures (from parseScheduleImport) instead of the random round robin. Single league only. */
  fixedSchedule?: Pick<ImportedFixture, 'week' | 'homeTeamId' | 'awayTeamId' | 'date'>[]
}

export class LeagueService {
  /**
   * Create league(s) from a completed draft
   * @param draftId - The ID of the completed draft
   * @param leagueConfig - Configuration for league creation
   */
  static async createLeagueFromDraft(
    draftId: string,
    leagueConfig: CreateLeagueConfig
  ): Promise<{ leagues: League[]; matches: Match[] }> {
    const createdIds: string[] = []
    try {
      return await this.buildLeaguesFromDraft(draftId, leagueConfig, createdIds)
    } catch (err) {
      // A half-made league would make every retry say "already exists". Teams, matches and standings go with
      // the league row; the draft stays. A failed clean-up never hides the error that caused it.
      if (supabase && createdIds.length > 0) {
        try {
          const { error } = await supabase.from('leagues').delete().in('id', createdIds)
          if (error) log.error('Could not remove a half-made league:', error)
        } catch (cleanupError) {
          log.error('Could not remove a half-made league:', cleanupError)
        }
      }
      throw err
    }
  }

  /** The steps of createLeagueFromDraft. Every league row it inserts is added to `createdIds` at once. */
  private static async buildLeaguesFromDraft(
    draftId: string,
    leagueConfig: CreateLeagueConfig,
    createdIds: string[]
  ): Promise<{ leagues: League[]; matches: Match[] }> {
    if (!supabase) throw new Error('Supabase not configured')
    if (leagueConfig.fixedSchedule && leagueConfig.splitIntoConferences) {
      throw new Error('A fixed schedule cannot be used with split conferences')
    }

    // Guard: prevent duplicate leagues for the same draft
    const { data: existingLeague } = await supabase
      .from('leagues')
      .select('id')
      .eq('draft_id', draftId)
      .limit(1)
      .maybeSingle()

    if (existingLeague) {
      throw new Error('A league already exists for this draft')
    }

    // Fetch draft and teams — join query returns nested data not typed by Supabase Relationships
    const { data: rawDraft } = await supabase
      .from('drafts')
      .select('*, teams(*)')
      .eq('id', draftId)
      .single()

    if (!rawDraft) throw new Error('Draft not found')

    // Cast to access joined teams since Relationships config is empty
    const draft = rawDraft as unknown as DraftWithTeams

    if (draft.status !== 'completed') throw new Error('Draft must be completed to create league')

    const teams: Team[] = draft.teams.map((t: TeamRow) => ({
      id: t.id,
      draftId: t.draft_id,
      name: t.name,
      ownerId: t.owner_id,
      budgetRemaining: t.budget_remaining,
      draftOrder: t.draft_order,
      undosRemaining: t.undos_remaining,
      picks: [],
    }))
    if (teams.length < 2) throw new Error('Need at least 2 teams to create league')

    const fixed = leagueConfig.fixedSchedule
    if (fixed) {
      const ids = new Set(teams.map(t => t.id))
      if (fixed.length === 0) throw new Error('The fixed schedule has no fixtures')
      if (fixed.some(f => !ids.has(f.homeTeamId) || !ids.has(f.awayTeamId))) {
        throw new Error('The fixed schedule names a team that is not in this draft')
      }
      leagueConfig = { ...leagueConfig, totalWeeks: Math.max(...fixed.map(f => f.week)) }
    }

    const leagues: League[] = []
    const allMatches: Match[] = []

    if (leagueConfig.splitIntoConferences && teams.length >= 4) {
      // Split into two conferences
      const midpoint = Math.floor(teams.length / 2)
      const conferenceATeams = teams.slice(0, midpoint)
      const conferenceBTeams = teams.slice(midpoint)

      // Create Conference A
      const leagueA = await this.createSingleLeague(
        draftId,
        `${leagueConfig.leagueName || draft.name} - Conference A`,
        'split_conference_a',
        conferenceATeams,
        leagueConfig,
        createdIds
      )
      leagues.push(leagueA)

      // Create Conference B
      const leagueB = await this.createSingleLeague(
        draftId,
        `${leagueConfig.leagueName || draft.name} - Conference B`,
        'split_conference_b',
        conferenceBTeams,
        leagueConfig,
        createdIds
      )
      leagues.push(leagueB)

      // Generate intra-conference schedules
      const matchesA = await this.generateSchedule(leagueA.id, conferenceATeams, leagueConfig)
      const matchesB = await this.generateSchedule(leagueB.id, conferenceBTeams, leagueConfig)
      allMatches.push(...matchesA, ...matchesB)

      // Generate 1 cross-conference match per team (stored in Conference A's league)
      const crossMatches = await this.generateCrossConferenceMatches(
        leagueA.id, conferenceATeams, conferenceBTeams, matchesB, leagueConfig
      )
      allMatches.push(...crossMatches)

      // Cross matches are appended AFTER the regular season — extend
      // total_weeks so advanceToNextWeek doesn't complete the league before
      // those weeks are ever reached.
      const maxCrossWeek = crossMatches.reduce((max, m) => Math.max(max, m.weekNumber), 0)
      if (maxCrossWeek > leagueConfig.totalWeeks) {
        const { error: weeksError } = await supabase
          .from('leagues')
          .update({ total_weeks: maxCrossWeek })
          .in('id', [leagueA.id, leagueB.id])
        if (weeksError) throw new Error('Failed to set the season length')
      }
    } else {
      // Create single league
      const league = await this.createSingleLeague(
        draftId,
        leagueConfig.leagueName || `${draft.name} League`,
        'single',
        teams,
        leagueConfig,
        createdIds
      )
      leagues.push(league)

      const matches = fixed
        ? await this.insertFixtures(league.id, fixed, {
            leagueStart: leagueConfig.startDate ?? null,
            battleFormat: leagueConfig.matchFormat || 'best_of_3',
            firstMatchNumber: 1,
          })
        : await this.generateSchedule(league.id, teams, leagueConfig)
      allMatches.push(...matches)
    }

    // Initialize standings for all leagues
    for (const league of leagues) {
      await this.initializeStandings(league.id)
    }

    return { leagues, matches: allMatches }
  }

  /**
   * Create a single league
   */
  private static async createSingleLeague(
    draftId: string,
    name: string,
    leagueType: 'single' | 'split_conference_a' | 'split_conference_b',
    teams: Team[],
    config: {
      totalWeeks: number
      startDate?: Date
      matchFormat?: 'best_of_1' | 'best_of_3'
      maxMatchesPerWeek?: number
    },
    createdIds: string[]
  ): Promise<League> {
    if (!supabase) throw new Error('Supabase not configured')

    // Create league as active immediately (draft is already completed)
    // Look up draft host to set as commissioner
    const { data: draftInfo } = await supabase
      .from('drafts')
      .select('host_id, settings')
      .eq('id', draftId)
      .single()
    const matchPlatform = (draftInfo?.settings as { matchPlatform?: ExtendedLeagueSettings['matchPlatform'] } | null | undefined)?.matchPlatform

    const { data: league, error: leagueError } = await supabase
      .from('leagues')
      .insert({
        draft_id: draftId,
        name,
        league_type: leagueType,
        status: 'active',
        total_weeks: config.totalWeeks,
        start_date: config.startDate?.toISOString(),
        settings: {
          matchFormat: config.matchFormat || 'best_of_3',
          pointsPerWin: 3,
          pointsPerDraw: 1,
          commissionerId: draftInfo?.host_id || null,
          ...(matchPlatform && { matchPlatform }),
        }
      })
      .select()
      .single()

    if (leagueError || !league) throw new Error('Failed to create league')
    createdIds.push(league.id)

    // Add teams to league
    const leagueTeams = teams.map((team, index) => ({
      league_id: league.id,
      team_id: team.id,
      seed: team.draftOrder || index + 1
    }))

    const { error: teamsError } = await supabase
      .from('league_teams')
      .insert(leagueTeams)

    if (teamsError) throw new Error('Failed to add teams to league')

    return mapLeagueRow(league)
  }

  /**
   * Generate a proper round-robin schedule for a league.
   *
   * Rules:
   * - Every team plays each other team at least once
   * - Each team plays exactly 1 match per week
   * - If totalWeeks > unique matchups, rematches fill remaining weeks
   * - 2 teams with 4 weeks = 4 matches (play every week)
   * - Odd team count: one team gets a bye each week
   */
  private static async generateSchedule(
    leagueId: string,
    teams: Team[],
    config: {
      totalWeeks: number
      startDate?: Date
      matchFormat?: 'best_of_1' | 'best_of_3'
      maxMatchesPerWeek?: number
    }
  ): Promise<Match[]> {
    if (!supabase) throw new Error('Supabase not configured')

    // Use circle method for round-robin scheduling (handles even/odd teams)
    const roundRobinRounds = this.buildRoundRobinRounds(teams)

    // Fill all configured weeks by cycling through round-robin rounds.
    // When totalWeeks > unique rounds, matchups repeat (rematches).
    const weeklyMatchups: [Team, Team][][] = []
    for (let week = 0; week < config.totalWeeks; week++) {
      weeklyMatchups.push(roundRobinRounds[week % roundRobinRounds.length])
    }

    // Build match records
    const matches: Omit<Match, 'id' | 'createdAt' | 'updatedAt' | 'completedAt'>[] = []
    let matchNumber = 1

    for (let week = 0; week < weeklyMatchups.length; week++) {
      const weekNumber = week + 1
      const weekDate = config.startDate
        ? new Date(config.startDate.getTime() + week * 7 * 24 * 60 * 60 * 1000)
        : null

      for (const [team1, team2] of weeklyMatchups[week]) {
        // Randomize home/away
        const homeFirst = Math.random() > 0.5
        matches.push({
          leagueId,
          weekNumber,
          matchNumber: matchNumber++,
          homeTeamId: homeFirst ? team1.id : team2.id,
          awayTeamId: homeFirst ? team2.id : team1.id,
          scheduledDate: weekDate?.toISOString() || null,
          status: 'scheduled',
          homeScore: 0,
          awayScore: 0,
          winnerTeamId: null,
          battleFormat: config.matchFormat || 'best_of_3',
          notes: null
        })
      }
    }

    // Insert matches into database
    const { data: insertedMatches, error } = await supabase
      .from('matches')
      .insert(
        matches.map(m => ({
          league_id: m.leagueId,
          week_number: m.weekNumber,
          match_number: m.matchNumber,
          home_team_id: m.homeTeamId,
          away_team_id: m.awayTeamId,
          scheduled_date: m.scheduledDate,
          status: m.status,
          home_score: m.homeScore,
          away_score: m.awayScore,
          winner_team_id: m.winnerTeamId,
          battle_format: m.battleFormat,
          notes: m.notes
        }))
      )
      .select()

    if (error || !insertedMatches) throw new Error('Failed to create schedule')

    return insertedMatches.map((m: MatchRow) => mapMatchRow(m))
  }

  /** Insert fixed fixtures as scheduled matches, numbered in week order. */
  private static async insertFixtures(
    leagueId: string,
    fixtures: Pick<ImportedFixture, 'week' | 'homeTeamId' | 'awayTeamId' | 'date'>[],
    opts: { leagueStart: string | Date | null; battleFormat: string; firstMatchNumber: number }
  ): Promise<Match[]> {
    if (!supabase) throw new Error('Supabase not configured')
    if (fixtures.length === 0) return []
    const ordered = [...fixtures].sort((a, b) => a.week - b.week)
    const { data, error } = await supabase
      .from('matches')
      .insert(ordered.map((f, i) => ({
        league_id: leagueId,
        week_number: f.week,
        match_number: opts.firstMatchNumber + i,
        home_team_id: f.homeTeamId,
        away_team_id: f.awayTeamId,
        scheduled_date: fixtureDate(f, opts.leagueStart),
        status: 'scheduled' as const,
        home_score: 0,
        away_score: 0,
        winner_team_id: null,
        battle_format: opts.battleFormat,
        notes: null,
      })))
      .select()
    if (error || !data) throw new Error(`Failed to save the schedule: ${error?.message ?? 'no rows returned'}`)
    return data.map((m: MatchRow) => mapMatchRow(m))
  }

  /**
   * Replace a league's unplayed schedule with fixed fixtures (commissioner;
   * RLS lets the commissioner or draft host insert, update and delete
   * matches). Completed and in-progress matches are kept; the call refuses
   * when a fixture would replace one with different teams. New rows are
   * inserted before old ones are deleted, so a failed insert loses nothing.
   */
  static async importFixedSchedule(
    leagueId: string,
    fixtures: ImportedFixture[],
    teamName: (id: string) => string = id => id
  ): Promise<{ inserted: number; deleted: number; kept: number; alreadyPlayed: number; totalWeeks: number }> {
    if (!supabase) throw new Error('Supabase not configured')
    if (fixtures.length === 0) throw new Error('No fixtures to import')

    const { data: league, error: leagueError } = await supabase
      .from('leagues')
      .select('start_date, settings')
      .eq('id', leagueId)
      .single()
    if (leagueError || !league) throw new Error('League not found')

    const { data: rows, error: matchesError } = await supabase
      .from('matches')
      .select('id, week_number, match_number, home_team_id, away_team_id, status, scheduled_date, notes')
      .eq('league_id', leagueId)
    if (matchesError) throw new Error(`Failed to read the current schedule: ${matchesError.message}`)

    // Playoff matches are not part of the imported season: never delete them.
    const existing: ExistingMatch[] = (rows ?? []).filter(m => !isPlayoffMatch(m.notes)).map(m => ({
      id: m.id,
      weekNumber: m.week_number,
      homeTeamId: m.home_team_id,
      awayTeamId: m.away_team_id,
      status: m.status,
      scheduledDate: m.scheduled_date,
    }))
    const plan = planScheduleReplacement(existing, fixtures, teamName)
    if (plan.errors.length > 0) throw new Error(plan.errors.map(e => e.message).join('; '))

    const settings = (league.settings ?? {}) as { matchFormat?: string }
    const maxNumber = (rows ?? []).reduce((max, m) => Math.max(max, m.match_number ?? 0), 0)
    await this.insertFixtures(leagueId, plan.insert, {
      leagueStart: league.start_date,
      battleFormat: settings.matchFormat || 'best_of_3',
      firstMatchNumber: maxNumber + 1,
    })

    // Kept rows take the imported date (or the recomputed week date).
    for (const { id, fixture } of plan.keep) {
      const date = fixtureDate(fixture, league.start_date)
      const current = existing.find(m => m.id === id)?.scheduledDate ?? null
      if (date && (!current || new Date(current).getTime() !== new Date(date).getTime())) {
        const { error } = await supabase.from('matches').update({ scheduled_date: date }).eq('id', id)
        if (error) throw new Error(`Failed to update a match date: ${error.message}`)
      }
    }

    if (plan.deleteIds.length > 0) {
      const { error } = await supabase.from('matches').delete().in('id', plan.deleteIds)
      if (error) throw new Error(`New fixtures saved, but old ones could not be removed: ${error.message}`)
    }

    const totalWeeks = Math.max(
      ...fixtures.map(f => f.week),
      ...existing.filter(m => m.status === 'completed' || m.status === 'in_progress').map(m => m.weekNumber)
    )
    const { error: weeksError } = await supabase
      .from('leagues')
      .update({ total_weeks: totalWeeks, updated_at: new Date().toISOString() })
      .eq('id', leagueId)
    if (weeksError) throw new Error(`Schedule saved, but the week count was not updated: ${weeksError.message}`)

    return {
      inserted: plan.insert.length,
      deleted: plan.deleteIds.length,
      kept: plan.keep.length,
      alreadyPlayed: plan.alreadyPlayed.length,
      totalWeeks,
    }
  }

  /**
   * Completed matches (cross-conference ones included) and per-game winners
   * for client-side standings (rankStandings in league-standings.ts).
   * `schedule`: the full schedule when the caller has it, which holds the same matches.
   */
  static async getStandingsMatchData(
    leagueId: string,
    schedule?: LeagueSchedule
  ): Promise<{ matches: StandingsMatch[]; games: StandingsGame[]; gamesUnavailable: boolean }> {
    if (!supabase) throw new Error('Supabase not configured')
    const read = async (): Promise<StandingsMatch[]> => {
      const crossSourceId = await this.crossConferenceSourceId(leagueId)
      const cols = 'id, home_team_id, away_team_id, status, winner_team_id, home_score, away_score, notes'
      const ownQuery = supabase!.from('matches').select(cols).eq('league_id', leagueId).eq('status', 'completed')
      const crossQuery = crossSourceId
        ? supabase!.from('matches').select(cols).eq('league_id', crossSourceId).eq('status', 'completed')
            .like('notes', '%Cross-conference%')
        : null
      const [own, cross] = await Promise.all([ownQuery, crossQuery])
      if (own.error) throw new Error(`Failed to load matches: ${own.error.message}`)
      return [...(own.data ?? []), ...(cross?.data ?? [])].map(m => ({
        id: m.id,
        homeTeamId: m.home_team_id,
        awayTeamId: m.away_team_id,
        status: m.status,
        winnerTeamId: m.winner_team_id,
        homeScore: m.home_score,
        awayScore: m.away_score,
        notes: m.notes,
      }))
    }
    const matches: StandingsMatch[] = schedule
      ? schedule.flatMap(w => w.matches).filter(m => m.status === 'completed')
        .map(({ id, homeTeamId, awayTeamId, status, winnerTeamId, homeScore, awayScore, notes }) => ({ id, homeTeamId, awayTeamId, status, winnerTeamId, homeScore, awayScore, notes }))
      : await read()
    if (matches.length === 0) return { matches, games: [], gamesUnavailable: false }
    const { data: gameRows, error: gamesError } = await supabase
      .from('match_games')
      .select('match_id, winner_team_id')
      .in('match_id', matches.map(m => m.id))
    if (gamesError) log.warn('match_games unavailable; standings fall back to 1-0 per result:', gamesError.message)
    return { matches, ...toStandingsGames(gameRows, gamesError) }
  }

  /**
   * Circle method for round-robin: produces N-1 rounds (N if odd) where
   * every team plays exactly once per round and every pair meets exactly once.
   */
  private static buildRoundRobinRounds(teams: Team[]): [Team, Team][][] {
    const list = [...teams]
    // If odd number of teams, add a dummy "bye" entry
    const hasBye = list.length % 2 !== 0
    if (hasBye) {
      list.push({ id: 'BYE', name: 'BYE', draftId: '', ownerId: '', budgetRemaining: 0, draftOrder: 0, undosRemaining: 0, picks: [] } as Team)
    }

    const n = list.length
    const rounds: [Team, Team][][] = []

    // Fix the first team, rotate the rest (circle method)
    const fixed = list[0]
    const rotating = list.slice(1)

    for (let round = 0; round < n - 1; round++) {
      const roundMatches: [Team, Team][] = []

      // First match: fixed vs first in rotating list
      if (rotating[0].id !== 'BYE' && fixed.id !== 'BYE') {
        roundMatches.push([fixed, rotating[0]])
      }

      // Pair remaining: i-th from top with i-th from bottom
      // (rotating has n-1 entries, so the last index is n-2)
      for (let i = 1; i < n / 2; i++) {
        const team1 = rotating[i]
        const team2 = rotating[n - 1 - i]
        if (team1.id !== 'BYE' && team2.id !== 'BYE') {
          roundMatches.push([team1, team2])
        }
      }

      rounds.push(roundMatches)

      // Rotate: move last element to front
      rotating.unshift(rotating.pop()!)
    }

    // Shuffle round order for variety
    for (let i = rounds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rounds[i], rounds[j]] = [rounds[j], rounds[i]]
    }

    return rounds
  }

  /**
   * Generate 1 cross-conference match per team: each Conference A team plays 1 team from Conference B.
   * With an odd number of teams B has one more, so one B team gets none. It is the one with the most
   * season matches, never one that already had more byes than the others; ties are drawn at random.
   */
  private static async generateCrossConferenceMatches(
    leagueId: string,
    conferenceA: Team[],
    conferenceB: Team[],
    seasonB: Match[],
    config: {
      totalWeeks: number
      startDate?: Date
      matchFormat?: 'best_of_1' | 'best_of_3'
    }
  ): Promise<Match[]> {
    if (!supabase) throw new Error('Supabase not configured')

    // Shuffle B so pairings are random, then put the team with the most matches last, where nobody is paired
    const played = (team: Team) => seasonB.filter(m => m.homeTeamId === team.id || m.awayTeamId === team.id).length
    const shuffledB = [...conferenceB].sort(() => Math.random() - 0.5).sort((a, b) => played(a) - played(b))

    const matches: Omit<Match, 'id' | 'createdAt' | 'updatedAt' | 'completedAt'>[] = []
    const pairCount = Math.min(conferenceA.length, shuffledB.length)

    // Schedule cross-conference matches in the last available weeks
    const startWeek = config.totalWeeks // append after regular season
    let matchNumber = 9000 // high offset to avoid collisions

    for (let i = 0; i < pairCount; i++) {
      const homeFirst = Math.random() > 0.5
      const weekDate = config.startDate
        ? new Date(config.startDate.getTime() + (startWeek + Math.floor(i / Math.max(1, Math.floor(pairCount / 2)))) * 7 * 24 * 60 * 60 * 1000)
        : null

      matches.push({
        leagueId,
        weekNumber: startWeek + 1 + Math.floor(i / Math.max(1, Math.floor(pairCount / 2))),
        matchNumber: matchNumber++,
        homeTeamId: homeFirst ? conferenceA[i].id : shuffledB[i].id,
        awayTeamId: homeFirst ? shuffledB[i].id : conferenceA[i].id,
        scheduledDate: weekDate?.toISOString() || null,
        status: 'scheduled',
        homeScore: 0,
        awayScore: 0,
        winnerTeamId: null,
        battleFormat: config.matchFormat || 'best_of_3',
        notes: JSON.stringify({ note: 'Cross-conference' })
      })
    }

    const { data: insertedMatches, error } = await supabase
      .from('matches')
      .insert(
        matches.map(m => ({
          league_id: m.leagueId,
          week_number: m.weekNumber,
          match_number: m.matchNumber,
          home_team_id: m.homeTeamId,
          away_team_id: m.awayTeamId,
          scheduled_date: m.scheduledDate,
          status: m.status,
          home_score: m.homeScore,
          away_score: m.awayScore,
          winner_team_id: m.winnerTeamId,
          battle_format: m.battleFormat,
          notes: m.notes
        }))
      )
      .select()

    if (error || !insertedMatches) throw new Error('Failed to create cross-conference matches')

    return insertedMatches.map((m: MatchRow) => mapMatchRow(m))
  }

  /**
   * Initialize standings for all teams in a league
   */
  private static async initializeStandings(leagueId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    // Get all teams in this league
    const { data: leagueTeams, error: fetchError } = await supabase
      .from('league_teams')
      .select('team_id')
      .eq('league_id', leagueId)

    if (fetchError) {
      log.error('Error fetching league teams for standings:', fetchError)
      throw new Error(`Failed to fetch league teams: ${fetchError.message}`)
    }

    if (!leagueTeams || leagueTeams.length === 0) return

    // Create initial standings records
    const standings = leagueTeams.map((lt: Pick<LeagueTeamRow, 'team_id'>) => ({
      league_id: leagueId,
      team_id: lt.team_id,
      wins: 0,
      losses: 0,
      draws: 0,
      points_for: 0,
      points_against: 0
    }))

    // standings has no client INSERT policy — go through the SECURITY DEFINER RPC
    const { error: rpcError } = await supabase.rpc('initialize_league_standings' as never, {
      p_league_id: leagueId,
    } as never)

    if (rpcError) {
      // Fallback for environments where the migration isn't applied yet
      log.warn('initialize_league_standings RPC unavailable, falling back to direct insert:', rpcError)
      const { error: insertError } = await supabase.from('standings').insert(standings)
      if (insertError) {
        log.error('Error initializing standings:', insertError)
        throw new Error(`Failed to initialize standings: ${insertError.message}`)
      }
    }
  }

  /**
   * Get user's matches across all their teams
   */
  static async getUserMatches(userId: string): Promise<{
    matches: (Match & { league: League; homeTeam: Team; awayTeam: Team })[]
  }> {
    if (!supabase) throw new Error('Supabase not configured')

    // Find all teams owned by user
    const { data: userTeams, error: teamsError } = await supabase
      .from('teams')
      .select('id, draft_id')
      .eq('owner_id', userId)
    if (teamsError) throw teamsError

    if (!userTeams || userTeams.length === 0) {
      return { matches: [] }
    }

    const teamIds = userTeams.map((t: Pick<TeamRow, 'id' | 'draft_id'>) => t.id)

    // Get all matches for these teams — join query with nested relations
    const { data: rawMatches, error: matchesError } = await supabase
      .from('matches')
      .select(`
        *,
        league:leagues(*),
        home_team:teams!matches_home_team_id_fkey(*),
        away_team:teams!matches_away_team_id_fkey(*)
      `)
      .or(`home_team_id.in.(${teamIds.join(',')}),away_team_id.in.(${teamIds.join(',')})`)
      .order('scheduled_date', { ascending: true })
    if (matchesError) throw matchesError

    if (!rawMatches) return { matches: [] }

    // Cast to access joined relations since Supabase Relationships config is empty
    const matches = rawMatches as unknown as MatchWithJoins[]

    return {
      matches: matches.map((m: MatchWithJoins) => ({
        ...mapMatchRow(m),
        league: mapLeagueRow(m.league),
        homeTeam: mapTeamRowFull(m.home_team),
        awayTeam: mapTeamRowFull(m.away_team),
      }))
    }
  }

  /**
   * Get standings for a league, with strength-of-schedule (SoS) computed
   * at read time from the matches table. SoS = average opponent winning%.
   * `schedule`: the full schedule the caller is reading anyway, or null for a page that shows no SoS.
   */
  static async getStandings(leagueId: string, schedule?: Promise<LeagueSchedule> | null): Promise<(Standing & { team: Team })[]> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data: rawStandings, error: standingsError } = await supabase
      .from('standings')
      .select(`
        *,
        team:teams(*)
      `)
      .eq('league_id', leagueId)
      .order('rank', { ascending: true, nullsFirst: false })

    if (standingsError) throw standingsError
    if (!rawStandings) return []

    // Cast to access joined team since Supabase Relationships config is empty
    const standings = rawStandings as unknown as StandingWithTeam[]

    // Pull all completed matches once to compute SoS in-memory.
    // Wrapped in try/catch so SoS is best-effort — the standings response is
    // still returned (without strengthOfSchedule) if the matches read fails.
    const opponentMap = new Map<string, string[]>()
    if (standings.length > 0 && schedule !== null) {
      try {
        const completed = schedule
          ? (await schedule).flatMap(w => w.matches).filter(m => m.leagueId === leagueId)
            .map(m => ({ home_team_id: m.homeTeamId, away_team_id: m.awayTeamId, status: m.status, notes: m.notes }))
          : (await supabase
              .from('matches')
              .select('home_team_id, away_team_id, status, league_id, notes')
              .eq('league_id', leagueId)).data

        for (const m of completed ?? []) {
          if (m.status !== 'completed' || isPlayoffMatch(m.notes)) continue
          const arr1 = opponentMap.get(m.home_team_id) ?? []
          arr1.push(m.away_team_id)
          opponentMap.set(m.home_team_id, arr1)
          const arr2 = opponentMap.get(m.away_team_id) ?? []
          arr2.push(m.home_team_id)
          opponentMap.set(m.away_team_id, arr2)
        }
      } catch {
        // SoS unavailable — return standings without it
      }
    }

    // Build a winning% lookup once
    const winPct = new Map<string, number>()
    for (const s of standings) {
      const total = s.wins + s.losses + s.draws
      winPct.set(s.team_id, total > 0 ? (s.wins + s.draws * 0.5) / total : 0)
    }

    return standings.map((s: StandingWithTeam) => {
      const opps = opponentMap.get(s.team_id) ?? []
      let sos: number | undefined = undefined
      if (opps.length > 0) {
        const sum = opps.reduce((acc, id) => acc + (winPct.get(id) ?? 0), 0)
        sos = Math.round((sum / opps.length) * 1000) / 1000
      }
      return {
        id: s.id,
        leagueId: s.league_id,
        teamId: s.team_id,
        wins: s.wins,
        losses: s.losses,
        draws: s.draws,
        pointsFor: s.points_for,
        pointsAgainst: s.points_against,
        pointDifferential: s.point_differential,
        rank: s.rank,
        currentStreak: s.current_streak,
        updatedAt: s.updated_at,
        strengthOfSchedule: sos,
        team: mapTeamRowFull(s.team),
      }
    })
  }

  /**
   * Update match result (direct update, used internally)
   */
  static async updateMatchResult(
    matchId: string,
    result: {
      homeScore: number
      awayScore: number
      winnerTeamId: string | null
      status?: 'completed' | 'in_progress'
      /** Games won [home, away], when the caller knows them. */
      series?: [number, number]
    }
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    const leagueId = await this.writeDirectResult(matchId, result)

    // Auto-update standings when a match is completed
    if (result.status === 'completed' || !result.status) {
      try {
        await this.updateStandings(leagueId)
      } catch (err) {
        log.error('Failed to update standings after match result:', err)
      }
    }
  }

  /**
   * A result the commissioner enters without the coaches (admin override, recorder, live scorer). The same write
   * settles what the coaches submitted, so a rejected report never counts, and it is refused when the match
   * changed since it was read, the bracket already advanced another winner, or a playoff `series` is not finished.
   * Returns the league id.
   */
  static async writeDirectResult(
    matchId: string,
    result: { homeScore: number; awayScore: number; winnerTeamId: string | null; status?: 'completed' | 'in_progress'; series?: [number, number] }
  ): Promise<string> {
    if (!supabase) throw new Error('Supabase not configured')
    const { data: match, error: readError } = await supabase
      .from('matches').select('league_id, home_team_id, notes, status, home_score, away_score, winner_team_id, completed_at, battle_format, updated_at').eq('id', matchId).single()
    if (readError || !match) throw new Error('Match not found')
    const bracketId = bracketMatchId(match.notes)
    const bracket = bracketId ? await this.getPlayoffState(match.league_id) : null
    const advanced = bracket?.rounds.flatMap(r => r.matches).find(m => m.id === bracketId)?.winner
    if (advanced && advanced.id !== result.winnerTeamId) throw new Error(`The bracket already advanced ${advanced.name} from this match, so its winner cannot change.`)
    if (bracketId && !bracket && result.status !== 'in_progress') {
      // A knockout tournament: its bracket advances in /api/tournament/report.
      if (!result.winnerTeamId) throw new Error('A knockout match needs a winner.')
      const { tournament } = (await this.getLeagueSettings(match.league_id) ?? {}) as { tournament?: Tournament }
      const slot = tournament?.rounds.flatMap(r => r.matches).find(m => m.id === bracketId)
      if (slot?.winner && slot.winner.teamId !== result.winnerTeamId) throw new Error(`The bracket already advanced ${slot.winner.name} from this match, so its winner cannot change.`)
      if (slot?.winner && slot.score) {
        const { participant1, participant2 } = slot.score
        const [home, away] = slot.participant1?.teamId === match.home_team_id ? [participant1, participant2] : [participant2, participant1]
        if (home !== result.homeScore || away !== result.awayScore) throw new Error(`The bracket already holds this match as ${home}-${away}, so its score cannot change.`)
      }
    }
    if (bracket && result.series && result.status !== 'in_progress') this.assertFinishedSeries(match.battle_format, result.series)
    // Only a completed winner can be on its way into the bracket, in another tab, while this one replaces it.
    const replacesWinner = bracket && match.status === 'completed' && match.winner_team_id && match.winner_team_id !== result.winnerTeamId

    const status = result.status || 'completed'
    const now = new Date().toISOString()
    const { data: saved, error } = await supabase
      .from('matches')
      .update({
        home_score: result.homeScore,
        away_score: result.awayScore,
        winner_team_id: result.winnerTeamId,
        status,
        completed_at: status === 'completed' ? now : null,
        updated_at: now,
        ...(status === 'completed' && { notes: this.withSeries(settleSubmissions(match.notes, { status: match.status, winnerTeamId: match.winner_team_id }, result, now, !!result.series), result) }),
      })
      .eq('id', matchId)
      .eq('updated_at', match.updated_at)
      .select('id, updated_at')
    if (error) throw new Error(`Failed to update match result: ${error.message}`)
    if (!saved?.length) throw new Error('This match changed while you were saving, or you are not its commissioner, so the result was not saved. Reload the page to see it.')
    if (replacesWinner) await this.claimBracketSlot(match, bracketId!, result.winnerTeamId, { id: matchId, updatedAt: saved[0].updated_at })
    return match.league_id
  }

  /**
   * Second half of replacing a playoff winner. Saving the league here makes a sync that read the old winner lose
   * its compare-and-set and read the matches again (see syncPlayoffs). If that sync saved the bracket first, this
   * sees its winner and puts the match back. So bracket and match agree whichever tab is first.
   * shortcut: a tab closed between the two writes leaves the new winner unchecked; one RPC for both would close that.
   */
  private static async claimBracketSlot(
    before: Pick<MatchRow, 'league_id' | 'home_score' | 'away_score' | 'winner_team_id' | 'status' | 'completed_at' | 'notes'>,
    bracketId: string, winnerTeamId: string | null, written: { id: string; updatedAt: string },
  ): Promise<void> {
    let conflict: Error | null = null
    const claim = () => this.changeLeagueSettings(before.league_id, settings => {
      const winner = (settings.playoff as Tournament | undefined)?.rounds.flatMap(r => r.matches).find(m => m.id === bracketId)?.winner
      if (winner && winner.id !== winnerTeamId) throw conflict = new Error(`The bracket already advanced ${winner.name} from this match, so its winner cannot change.`)
      return { ...settings }
    })
    try {
      // A lost answer may hide a saved claim, so ask once more before deciding.
      await claim().catch(err => { if (conflict) throw err; return claim() })
    } catch (err) {
      // Only a bracket that is known to hold another winner takes this result back: it may already hold the new one.
      if (!conflict) {
        log.error('Could not check the bracket after replacing a winner:', err)
        throw new Error('The result was saved, but the playoff bracket could not be checked. Reload the page and check that both show the same winner.')
      }
      const { home_score, away_score, winner_team_id, status, completed_at, notes } = before
      const { data, error } = await supabase!.from('matches')
        .update({ home_score, away_score, winner_team_id, status, completed_at, notes, updated_at: new Date().toISOString() })
        .eq('id', written.id).eq('updated_at', written.updatedAt).select('id')
      if (error || !data?.length) {
        log.error('Could not put the match back after a bracket conflict:', error)
        throw new Error('This match and the playoff bracket may not agree. Reload the page and check the result.')
      }
      throw err
    }
  }

  /**
   * Reschedule an unplayed match. RLS restricts this to the two involved
   * team owners or the commissioner.
   */
  static async rescheduleMatch(matchId: string, scheduledDate: string | null): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data, error } = await supabase
      .from('matches')
      .update({
        scheduled_date: scheduledDate,
        updated_at: new Date().toISOString(),
      })
      .eq('id', matchId)
      .in('status', ['scheduled', 'in_progress'])
      .select('id')

    if (error) throw new Error(`Failed to reschedule match: ${error.message}`)
    if (!data || data.length === 0) throw new Error('Only an unplayed match can be rescheduled')
  }

  /**
   * Two-sided reschedule (reschedule_match RPC, migration 20261227180000): a
   * coach proposes up to 3 times, the other coach accepts one, the
   * commissioner sets the time. Before that migration is applied the RPC is
   * missing: 'set' falls back to the commissioner-only direct update and the
   * coach actions throw RescheduleUnavailableError.
   */
  static async rescheduleAction(matchId: string, action: RescheduleAction): Promise<{ notes: Record<string, unknown>; scheduledDate: string | null }> {
    if (!supabase) throw new Error('Supabase not configured')
    const { data, error } = await supabase.rpc('reschedule_match', {
      p_match_id: matchId,
      p_action: action.kind,
      p_times: action.kind === 'propose' ? action.times : null,
      p_proposal_id: action.kind === 'accept' ? action.proposalId : null,
      p_time: action.kind === 'accept' || action.kind === 'set' ? action.time : null,
    })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        if (action.kind !== 'set') throw new RescheduleUnavailableError()
        await this.rescheduleMatch(matchId, action.time)
        return { notes: {}, scheduledDate: action.time }
      }
      throw new Error(error.message || 'Failed to reschedule match')
    }
    if (!data) throw new Error('Failed to reschedule match')
    return { notes: { reschedule: data.reschedule }, scheduledDate: data.scheduledDate }
  }

  /**
   * Parse matches.notes, which may be a JSON blob (submission state) or a
   * legacy plain-text note (e.g. 'Cross-conference'). Never throws.
   */
  static parseMatchNotes(notes: string | null | undefined): Record<string, unknown> {
    if (!notes) return {}
    try {
      const parsed = JSON.parse(notes)
      return parsed && typeof parsed === 'object' ? parsed : { note: String(parsed) }
    } catch {
      return { note: notes }
    }
  }

  /** Notes that also say how many games each side won, when the caller knows it and somebody won. */
  private static withSeries(notes: string | null, result: { winnerTeamId: string | null; series?: [number, number] }): string | null {
    return result.series && result.winnerTeamId ? JSON.stringify({ ...this.parseMatchNotes(notes), reportedSeries: result.series }) : notes
  }

  /**
   * Adds games won to completed matches that would print 0-0 although somebody won: results recorded before the
   * series was saved in the notes. No query when there are none; a failed one leaves the matches as they are.
   */
  static async addGameWins<T extends StandingsMatch>(matches: T[]): Promise<T[]> {
    const blank = matches.filter(m => m.status === 'completed' && m.winnerTeamId && matchScore(m).join() === '0,0')
    if (!supabase || blank.length === 0) return matches
    const { data, error } = await supabase.from('match_games').select('match_id, winner_team_id').in('match_id', blank.map(m => m.id))
    if (error) log.warn('match_games unavailable; some series scores stay 0-0:', error.message)
    const wins = (matchId: string, teamId: string) => (data ?? []).filter(g => g.match_id === matchId && g.winner_team_id === teamId).length
    return matches.map(m => (blank.includes(m) ? { ...m, gameWins: [wins(m.id, m.homeTeamId), wins(m.id, m.awayTeamId)] } : m))
  }

  private static assertFinishedSeries(battleFormat: string, series: readonly [number, number] | undefined): void {
    const games = bestOf({ battleFormat })
    if (!series || !isFinalSeries(games, ...series)) {
      throw new Error(`This is a playoff best of ${games}, so it ends when one team has won ${Math.ceil(games / 2)}. Use Report result to enter every game once the series is over.`)
    }
  }

  /**
   * Submit match result from one team's perspective (dual-confirmation flow).
   * A season playoff match takes only a finished series, from the report's games or `result.series`.
   * When both teams submit matching results, the match is auto-confirmed.
   * If results conflict, the match is flagged as disputed.
   */
  static async submitMatchResult(
    matchId: string,
    submittingTeamId: string,
    result: {
      homeScore: number
      awayScore: number
      winnerTeamId: string | null
      /** Games won [home, away], for a caller without a game report. */
      series?: [number, number]
    },
    replayUrls?: Record<string, string>,
    report?: { games: { winner?: string | null }[]; gameKOs: unknown; warnings: string[] }
  ): Promise<{ status: MatchConfirmationStatus }> {
    if (!supabase) throw new Error('Supabase not configured')

    // Fetch current match
    const { data: match } = await supabase
      .from('matches')
      .select('id, league_id, week_number, match_number, home_team_id, away_team_id, scheduled_date, status, home_score, away_score, winner_team_id, battle_format, youtube_url, notes, created_at, updated_at, completed_at')
      .eq('id', matchId)
      .single()

    if (!match) throw new Error('Match not found')

    const isHome = submittingTeamId === match.home_team_id
    const isAway = submittingTeamId === match.away_team_id
    if (!isHome && !isAway) throw new Error('Team is not part of this match')
    if (match.status === 'completed') throw new Error('Match result has already been confirmed')
    // A knockout tournament's rows carry a bracketMatchId too, but it has no playoff state.
    if (bracketMatchId(match.notes)) {
      if (await this.getPlayoffState(match.league_id)) this.assertFinishedSeries(match.battle_format, report ? gamesWon(report.games) : result.series)
      else if (!result.winnerTeamId) throw new Error('A knockout match needs a winner.')
    }

    const side = isHome ? 'home' : 'away'
    const submission: Record<string, unknown> = {
      homeScore: result.homeScore,
      awayScore: result.awayScore,
      winnerTeamId: result.winnerTeamId,
      submittedAt: new Date().toISOString(),
      ...(result.series && { series: result.series }),
    }
    // Participants cannot UPDATE matches directly (migration 050), so replay
    // links ride along in this side's submission.
    if (replayUrls && Object.keys(replayUrls).length > 0) submission.replayUrls = replayUrls
    // Match report detail (per-game source, KO events). Non-empty warnings make
    // confirm_match_side hold an agreed result for the commissioner (migration 060).
    if (report) {
      submission.report = { games: report.games, gameKOs: report.gameKOs }
      if (report.warnings.length) submission.warnings = report.warnings
    }

    // confirm_match_side merges this side atomically, enforces side ownership,
    // and completes the match itself when both sides agree. The standings
    // trigger recalculates on completion.
    const { data, error: rpcError } = await supabase.rpc('confirm_match_side', {
      p_match_id: matchId,
      p_side: side,
      p_submission: submission,
    })

    if (rpcError || !data) {
      log.error('confirm_match_side failed:', rpcError)
      throw new Error(rpcError?.message || 'Failed to submit match result')
    }

    if (data.status === 'confirmed') notifyDiscord('match', matchId)
    return { status: data.status }
  }

  /**
   * Commissioner completes an awaiting or disputed match from one side's
   * submission (approve_match_result, migration 060). Refused for a playoff report of an unfinished series.
   */
  static async approveMatchResult(matchId: string, side: 'home' | 'away'): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')
    const { data: match, error: readError } = await supabase.from('matches').select('league_id, notes, battle_format').eq('id', matchId).single()
    if (readError || !match) throw new Error('Match not found')
    const { submissions } = this.parseMatchNotes(match.notes) as { submissions?: Record<string, { winnerTeamId?: string | null; report?: { games?: { winner?: string | null }[] } }> }
    if (bracketMatchId(match.notes) && submissions?.[side] && !submissions[side].winnerTeamId) throw new Error('A knockout match needs a winner.')
    const games = submissions?.[side]?.report?.games
    if (games && bracketMatchId(match.notes) && await this.getPlayoffState(match.league_id)) this.assertFinishedSeries(match.battle_format, gamesWon(games))
    const { error } = await (supabase.rpc as unknown as (
      fn: string, args: Record<string, unknown>,
    ) => Promise<{ error: { message?: string; code?: string } | null }>)('approve_match_result', { p_match_id: matchId, p_side: side })
    if (error) {
      log.error('approve_match_result failed:', error)
      if (error.code === 'PGRST202') throw new Error('Result approval needs a database update. Ask the site admin to apply migration 060.')
      throw new Error(error.message || 'Failed to approve the result')
    }
    notifyDiscord('match', matchId)
  }

  /**
   * Get match submission status (which teams have submitted, any disputes)
   */
  static async getMatchSubmissionStatus(matchId: string): Promise<{
    homeSubmitted: boolean
    awaySubmitted: boolean
    confirmationStatus: 'none' | MatchConfirmationStatus
    homeSubmission?: { homeScore: number; awayScore: number; winnerTeamId: string | null }
    awaySubmission?: { homeScore: number; awayScore: number; winnerTeamId: string | null }
  }> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data: match } = await supabase
      .from('matches')
      .select('notes')
      .eq('id', matchId)
      .single()

    if (!match?.notes) {
      return { homeSubmitted: false, awaySubmitted: false, confirmationStatus: 'none' }
    }

    try {
      const notes = JSON.parse(match.notes)
      const submissions = notes.submissions || {}
      return {
        homeSubmitted: !!submissions.home,
        awaySubmitted: !!submissions.away,
        confirmationStatus: notes.confirmationStatus || 'none',
        homeSubmission: submissions.home,
        awaySubmission: submissions.away,
      }
    } catch {
      return { homeSubmitted: false, awaySubmitted: false, confirmationStatus: 'none' }
    }
  }

  /**
   * Get match details with teams
   */
  static async getMatch(matchId: string): Promise<(Match & {
    league: League
    homeTeam: Team
    awayTeam: Team
  }) | null> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data: rawMatch } = await supabase
      .from('matches')
      .select(`
        *,
        league:leagues(*),
        home_team:teams!matches_home_team_id_fkey(*),
        away_team:teams!matches_away_team_id_fkey(*)
      `)
      .eq('id', matchId)
      .single()

    if (!rawMatch) return null

    // Cast to access joined relations since Supabase Relationships config is empty
    const match = rawMatch as unknown as MatchWithJoins

    const [scored] = await this.addGameWins([mapMatchRow(match)])
    return {
      ...scored,
      league: mapLeagueRow(match.league),
      homeTeam: mapTeamRowFull(match.home_team),
      awayTeam: mapTeamRowFull(match.away_team),
    }
  }

  /**
   * Get league with teams
   */
  static async getLeague(leagueId: string): Promise<(League & { teams: Team[] }) | null> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data: rawLeague, error } = await supabase
      .from('leagues')
      .select(`
        *,
        league_teams(
          team:teams(*)
        )
      `)
      .eq('id', leagueId)
      .single()

    // Null only for a league that is not there (or a malformed id). A failed read must not look like one.
    if (error && error.code !== 'PGRST116' && error.code !== '22P02') throw new Error('Could not load this league. Try again.')
    if (!rawLeague) return null

    // Cast to access joined relations since Supabase Relationships config is empty
    const league = rawLeague as unknown as LeagueWithTeams

    return {
      ...mapLeagueRow(league),
      teams: league.league_teams.map((lt: { team: TeamRow }) => mapTeamRowFull(lt.team))
    }
  }

  /**
   * Read fully-mapped team identity (sheet-aligned fields). Returns null if
   * the team isn't found. Use this when you need the new logo/abbreviation/
   * coach/discord/division fields populated as camelCase.
   */
  static async getTeamIdentity(teamId: string): Promise<Team | null> {
    if (!supabase) throw new Error('Supabase not configured')
    const { data, error } = await supabase
      .from('teams')
      .select('*')
      .eq('id', teamId)
      .maybeSingle()
    if (error || !data) return null
    return mapTeamRowFull(data as Parameters<typeof mapTeamRowFull>[0])
  }

  /**
   * Update sheet-aligned team identity fields. Authorisation must be enforced
   * by the caller (team owner OR commissioner). RLS still gates the write.
   */
  static async updateTeamIdentity(
    teamId: string,
    updates: {
      logoUrl?: string | null
      abbreviation?: string | null
      coachDisplayName?: string | null
      discordHandle?: string | null
      divisionName?: string | null
    }
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    const payload: Record<string, string | null> = {}
    if (updates.logoUrl !== undefined) payload.logo_url = updates.logoUrl
    if (updates.abbreviation !== undefined) payload.abbreviation = updates.abbreviation
    if (updates.coachDisplayName !== undefined) payload.coach_display_name = updates.coachDisplayName
    if (updates.discordHandle !== undefined) payload.discord_handle = updates.discordHandle
    if (updates.divisionName !== undefined) payload.division_name = updates.divisionName

    if (Object.keys(payload).length === 0) return

    const { error } = await (supabase
      .from('teams') as unknown as {
        update: (p: Record<string, string | null>) => { eq: (col: string, val: string) => Promise<{ error: { message: string } | null }> }
      })
      .update(payload)
      .eq('id', teamId)

    if (error) {
      log.error('Failed to update team identity', error)
      throw new Error(`Failed to update team: ${error.message}`)
    }
  }

  /**
   * Get the sibling conference league (e.g. Conference B when viewing Conference A)
   * Returns null if this is a single league (not split into conferences)
   * `known`: the league when the caller has it.
   */
  static async getSiblingConference(leagueId: string, known?: LeagueHead): Promise<(League & { teams: Team[] }) | null> {
    if (!supabase) throw new Error('Supabase not configured')

    // First get this league to find its draft_id and type
    const currentLeague = known ?? await this.getLeague(leagueId)
    if (!currentLeague) return null

    // Only split conferences have siblings
    if (currentLeague.leagueType === 'single') return null

    const siblingType = currentLeague.leagueType === 'split_conference_a'
      ? 'split_conference_b'
      : 'split_conference_a'

    const { data: rawSibling, error } = await supabase
      .from('leagues')
      .select(`
        *,
        league_teams(
          team:teams(*)
        )
      `)
      .eq('draft_id', currentLeague.draftId)
      .eq('league_type', siblingType)
      .maybeSingle()

    // null means "no other conference"; a failed read must not look like that.
    if (error) throw new Error(`Failed to load the other conference: ${error.message}`)
    if (!rawSibling) return null

    const sibling = rawSibling as unknown as LeagueWithTeams

    return {
      ...mapLeagueRow(sibling),
      teams: sibling.league_teams.map((lt: { team: TeamRow }) => mapTeamRowFull(lt.team))
    }
  }

  /**
   * Get league with Pokemon status for all teams
   */
  static async getLeagueWithPokemonStatus(
    leagueId: string
  ): Promise<(League & { teams: TeamWithPokemonStatus[] }) | null> {
    if (!supabase) throw new Error('Supabase not configured')

    // Get base league with teams
    const league = await this.getLeague(leagueId)
    if (!league) return null

    // Get Pokemon status for each team
    const teamsWithStatus: TeamWithPokemonStatus[] = await Promise.all(
      league.teams.map(async (team) => {
        const statuses = await MatchKOService.getTeamPokemonStatuses(team.id, leagueId)

        const alivePokemon = statuses.filter(s => s.status === 'alive').length
        const deadPokemon = statuses.filter(s => s.status === 'dead').length

        return {
          ...team,
          pokemonStatuses: statuses,
          alivePokemon,
          deadPokemon,
        }
      })
    )

    return {
      ...league,
      teams: teamsWithStatus,
    }
  }

  /**
   * Get all matches for a specific week in a league
   */
  static async getWeekFixtures(
    leagueId: string,
    weekNumber: number,
    known?: LeagueHead
  ): Promise<(Match & { homeTeam: Team; awayTeam: Team })[]> {
    if (!supabase) throw new Error('Supabase not configured')

    // A failed read is never "no fixtures": advancing the week would count it as all played.
    const failed = (error: unknown) => {
      log.error('Could not load week fixtures:', error)
      return new Error("Could not load this week's matches. Try again.")
    }

    const { data: rawMatches, error } = await supabase
      .from('matches')
      .select(`
        *,
        home_team:teams!matches_home_team_id_fkey(*),
        away_team:teams!matches_away_team_id_fkey(*)
      `)
      .eq('league_id', leagueId)
      .eq('week_number', weekNumber)
      .order('match_number', { ascending: true })

    if (error || !rawMatches) throw failed(error)

    // Cast to access joined relations since Supabase Relationships config is empty
    const matches = rawMatches as unknown as MatchWithTeams[]

    const crossSourceId = await this.crossConferenceSourceId(leagueId, known)
    if (crossSourceId) {
      const { data: cross, error: crossError } = await supabase
        .from('matches')
        .select(`
          *,
          home_team:teams!matches_home_team_id_fkey(*),
          away_team:teams!matches_away_team_id_fkey(*)
        `)
        .eq('league_id', crossSourceId)
        .eq('week_number', weekNumber)
        .like('notes', '%Cross-conference%')
        .order('match_number', { ascending: true })
      if (crossError) throw failed(crossError)
      matches.push(...((cross ?? []) as unknown as MatchWithTeams[]))
    }

    // Deduplicate by match id (safety net for any duplicate rows in DB)
    const seen = new Set<string>()
    return this.addGameWins(matches
      .filter((m: MatchWithTeams) => {
        if (seen.has(m.id)) return false
        seen.add(m.id)
        return true
      })
      .map((m: MatchWithTeams) => ({
        ...mapMatchRow(m),
        homeTeam: mapTeamRowFull(m.home_team),
        awayTeam: mapTeamRowFull(m.away_team),
      })))
  }

  /**
   * Get league settings with extended options
   */
  static async getLeagueSettings(leagueId: string): Promise<ExtendedLeagueSettings> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data: league, error } = await supabase
      .from('leagues')
      .select('settings')
      .eq('id', leagueId)
      .single()

    if (error && error.code !== 'PGRST116') throw new Error('Could not load this league. Try again.')
    if (!league) {
      throw new Error('League not found')
    }

    return withSettingDefaults(league.settings)
  }

  /**
   * Get the commissioner user ID for a league: settings first, else the draft host.
   * `known`: the league when the caller has it, so only the draft host may need a read.
   */
  static async getCommissionerId(leagueId: string, known?: Pick<League, 'draftId'> & { settings?: unknown }): Promise<string | null> {
    if (!supabase) throw new Error('Supabase not configured')

    let league = known
    if (!league) {
      const { data, error } = await supabase.from('leagues').select('draft_id, settings').eq('id', leagueId).single()
      if (error && error.code !== 'PGRST116') throw new Error('Could not load this league. Try again.')
      if (!data) throw new Error('League not found')
      league = { draftId: data.draft_id, settings: data.settings }
    }
    const named = leagueCommissionerId(league.settings, null)
    if (named) return named

    const { data: draft, error } = await supabase
      .from('drafts')
      .select('host_id')
      .eq('id', league.draftId)
      .maybeSingle() // a deleted or hidden draft means "not commissioner", not a 406
    if (error) throw new Error('Could not check who runs this league. Try again.')

    return draft?.host_id || null
  }

  /**
   * Check if a user is the league commissioner.
   * Compares against both auth user ID and guest session ID.
   */
  static async isLeagueCommissioner(leagueId: string, userId: string, known?: Pick<League, 'draftId'> & { settings?: unknown }): Promise<boolean> {
    const commissionerId = await this.getCommissionerId(leagueId, known)
    return commissionerId === userId
  }

  /**
   * The only way to write leagues.settings from the client. `change` gets the settings as saved now, so a
   * rule in it holds however old the caller's page is. The write counts only if nobody saved the league in
   * between; otherwise it runs again on the newer settings. RLS lets only the commissioner or draft host through.
   */
  static async changeLeagueSettings(
    leagueId: string,
    change: (current: Record<string, unknown>, leagueType: string) => Record<string, unknown> | Promise<Record<string, unknown>>
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await supabase.from('leagues').select('settings, league_type, updated_at').eq('id', leagueId).single()
      if (error || !data) throw new Error('League not found')
      const current = (data.settings ?? {}) as Record<string, unknown>
      const next = await change(current, data.league_type)
      if (next === current) return
      const { data: saved, error: saveError } = await supabase
        .from('leagues')
        .update({ settings: next, updated_at: new Date().toISOString() })
        .eq('id', leagueId)
        .eq('updated_at', data.updated_at)
        .select('id')
      if (saveError) throw new Error(`Failed to save the league: ${saveError.message}`)
      if (saved?.length) return
    }
    throw new Error('The league changed while saving, or you are not its commissioner. Reload the page and try again.')
  }

  /**
   * Update league settings. Send only the keys that change: the rest stay as saved. The bracket is never
   * taken from here, it only moves through the playoff methods below.
   */
  static async updateLeagueSettings(
    leagueId: string,
    settings: Partial<ExtendedLeagueSettings>
  ): Promise<void> {
    await this.changeLeagueSettings(leagueId, current => ({ ...current, ...settings, playoff: current.playoff }))
  }

  /**
   * Season playoff bracket in league settings JSONB; null when there is none, and for a knockout tournament,
   * whose own bracket is `settings.tournament`. `known`: the league's settings when the caller has just read them.
   */
  static async getPlayoffState(leagueId: string, known?: unknown): Promise<Tournament | null> {
    const settings = known ?? await this.getLeagueSettings(leagueId)
    const { playoff: state, tournament } = settings as Record<string, unknown>
    return state && !tournament ? importTournament(JSON.stringify(state)) : null
  }

  /**
   * One change to the stored bracket; a rule in `change` (a locked bracket refuses a swap) sees the saved one.
   * Every playoff write starts here, so this is where knockout tournaments are kept out: their match rows use
   * the same bracketMatchId values, and a season bracket would read them as its own results.
   */
  private static async changePlayoff(leagueId: string, change: (current: Tournament | null) => Tournament | Promise<Tournament>): Promise<Tournament> {
    let next!: Tournament
    await this.changeLeagueSettings(leagueId, async (settings, leagueType) => {
      if (leagueType === 'knockout') throw new Error('A knockout tournament has its own bracket, so it has no season playoffs')
      const current = settings.playoff ? importTournament(JSON.stringify(settings.playoff)) : null
      next = await change(current)
      return next === current ? settings : { ...settings, playoff: JSON.parse(exportTournament(next)) }
    })
    return next
  }

  private static requireBracket(t: Tournament | null): Tournament {
    if (!t) throw new Error('No playoff bracket exists for this league')
    return t
  }

  /** Seeds an unlocked bracket, or reseeds one that is not locked yet. `ranked` = the standings order shown. */
  static async seedPlayoffs(leagueId: string, leagueName: string, ranked: { id: string; name: string }[], size: number): Promise<Tournament> {
    return this.changePlayoff(leagueId, current => {
      if (current && current.status !== 'setup') throw new Error('The bracket is locked, so it cannot be seeded again')
      return seedPlayoffs(`${leagueName} Playoffs`, ranked, size)
    })
  }

  /** Commissioner swaps two seeds. Refused once locked, whatever the caller's page shows. */
  static async swapPlayoffSeeds(leagueId: string, teamA: string, teamB: string): Promise<Tournament> {
    return this.changePlayoff(leagueId, current => swapSeeds(this.requireBracket(current), teamA, teamB))
  }

  static async lockPlayoffs(leagueId: string): Promise<Tournament> {
    return this.syncedAfter(leagueId, await this.changePlayoff(leagueId, current => lockBracket(this.requireBracket(current))))
  }

  /**
   * Record a playoff series (commissioner action). The league match holds the result and the bracket is
   * folded from it, so a score typed on an old page cannot beat one the coaches already confirmed.
   * It also settles results the coaches sent but never agreed on, with the notes approve_match_result writes:
   * `approvedSide` is the side that reported this score, null when neither did.
   * Returns the updated tournament so callers can update UI without a refetch.
   */
  static async reportPlayoffResult(
    leagueId: string,
    matchId: string,
    winnerId: string,
    score: { participant1: number; participant2: number }
  ): Promise<Tournament> {
    if (!supabase) throw new Error('Supabase not configured')
    // Enters what the coaches confirmed since the page loaded, and gives the pairing its match.
    const bracket = await this.syncPlayoffs(leagueId)
    if (bracket.status === 'setup') throw new Error('Lock the bracket before recording results')
    const pairing = bracket.rounds.flatMap(r => r.matches).find(m => m.id === matchId)
    const row = rowsByBracketMatch(await this.playoffRows(leagueId)).get(matchId)
    if (!pairing || !row || !sameTeams(pairing, row)) throw new Error('This pairing has no match to record yet. Reload the page and try again.')
    if (winnerId !== (score.participant1 > score.participant2 ? pairing.participant1 : pairing.participant2)!.id) throw new Error('The winner does not match the score')
    const series = pairing.participant1!.id === row.homeTeamId ? [score.participant1, score.participant2] : [score.participant2, score.participant1]
    // A match completed on an unfinished series never advanced anyone, so this score may finish it.
    if (row.status === 'completed' && row.winnerTeamId && !endedEarly(row)) {
      if (row.winnerTeamId === winnerId && seriesScore(row)?.join() === series.join()) return bracket
      throw new Error('This match already has a confirmed result, so your score was not saved. Reload the page to see it.')
    }
    if (!isFinalSeries(bestOf(row), series[0], series[1])) throw new Error(`That is not a finished best of ${bestOf(row)}`)
    const notes = JSON.parse(row.notes!)
    const side = agreeingSide(notes.submissions, winnerId, series)
    // An admin draw that approved neither side already turned the submissions down: the totals are the commissioner's own.
    const settled = row.status === 'completed' && !row.winnerTeamId && notes.approvedSide === null
    // No open submission and no early-ended series: nothing to turn down, so those totals stay.
    const rejected = !side && (endedEarly(row) || (!settled && (!!notes.submissions?.home || !!notes.submissions?.away)))
    const { data: saved, error } = await supabase.from('matches').update({
      status: 'completed',
      winner_team_id: winnerId,
      // KO totals of a report that does not count never stay on the match.
      ...(side && { home_score: notes.submissions[side].homeScore, away_score: notes.submissions[side].awayScore }),
      ...(rejected && { home_score: 0, away_score: 0 }),
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      notes: JSON.stringify({
        ...notes,
        reportedSeries: series,
        // Already completed here means it ended early: the KO rows saved then are not this series'.
        ...(row.status === 'completed' && { koRowsRejected: true }),
        ...(notes.submissions && { confirmationStatus: 'confirmed', approvedSide: side, approvedAt: new Date().toISOString() }),
      }),
    }).eq('id', row.id).eq('updated_at', row.updatedAt!).select('id')
    if (error) throw new Error(`Failed to save the result: ${error.message}`)
    if (!saved?.length) throw new Error('This match changed while you were saving, so your score was not saved. Reload the page to see it.')
    return this.syncedAfter(leagueId, bracket)
  }

  /** The change is saved by now, so a failed sync only delays the bracket or match links until the next visit. */
  private static async syncedAfter(leagueId: string, saved: Tournament): Promise<Tournament> {
    try {
      return await this.syncPlayoffs(leagueId)
    } catch (err) {
      log.error('Playoff matches not in step yet:', err)
      return saved
    }
  }

  private static async playoffRows(leagueId: string): Promise<PlayoffRow[]> {
    if (!supabase) throw new Error('Supabase not configured')
    const { data, error } = await supabase.from('matches')
      .select('id, status, home_team_id, away_team_id, winner_team_id, battle_format, notes, updated_at')
      .eq('league_id', leagueId).like('notes', '%bracketMatchId%')
    if (error) throw new Error(`Failed to load playoff matches: ${error.message}`)
    return (data ?? []).map(m => ({
      id: m.id, status: m.status, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, winnerTeamId: m.winner_team_id,
      battleFormat: m.battle_format, notes: m.notes, updatedAt: m.updated_at,
    }))
  }

  /**
   * Commissioner only: enters the results of completed playoff matches on the bracket and creates the league
   * match for each playable pairing (weeks after the season). Safe to repeat.
   */
  static async syncPlayoffs(leagueId: string): Promise<Tournament> {
    if (!supabase) throw new Error('Supabase not configured')
    const league = await supabase.from('leagues').select('total_weeks, settings').eq('id', leagueId).single()
    if (league.error) throw new Error(`Failed to load playoff matches: ${league.error.message}`)
    let rows: PlayoffRow[] = []
    const bracket = await this.changePlayoff(leagueId, async current => {
      const saved = this.requireBracket(current)
      // Read after the settings on every attempt: a winner replaced meanwhile also saved the league (claimBracketSlot).
      rows = await this.playoffRows(leagueId)
      return foldResults(saved, rows)
    })
    const missing = missingRows(bracket, rows)
    if (missing.length) {
      const { error: insertError } = await supabase.from('matches').insert(missing.map(m => ({
        league_id: leagueId,
        week_number: league.data!.total_weeks + m.roundNumber,
        match_number: m.matchNumber,
        home_team_id: m.participant1!.teamId!,
        away_team_id: m.participant2!.teamId!,
        status: 'scheduled' as const,
        battle_format: (league.data!.settings as { matchFormat?: string } | null)?.matchFormat ?? 'best_of_3',
        notes: JSON.stringify({ bracketMatchId: m.id }),
      })))
      if (insertError) throw new Error(`Failed to create playoff matches: ${insertError.message}`)
    }
    return bracket
  }

  /**
   * Initialize Pokemon status for all teams in a league
   * Should be called after league creation
   */
  static async initializeLeaguePokemonStatus(leagueId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    // Get all teams in league
    const league = await this.getLeague(leagueId)
    if (!league) {
      throw new Error('League not found')
    }

    // For each team, get their picks and initialize status
    for (const team of league.teams) {
      const { data: picks } = await supabase
        .from('picks')
        .select('id, draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round, created_at')
        .eq('team_id', team.id)

      if (picks && picks.length > 0) {
        await MatchKOService.initializePokemonStatus(
          leagueId,
          team.id,
          picks.map((p: PickRow) => ({
            id: p.id,
            draftId: p.draft_id,
            teamId: p.team_id,
            pokemonId: p.pokemon_id,
            pokemonName: p.pokemon_name,
            cost: p.cost,
            tierName: p.tier_name,
            pickOrder: p.pick_order,
            round: p.round,
            createdAt: p.created_at,
          }))
        )
      }
    }
  }

  /** The lobby polls this list, so count teams without downloading their rosters. */
  static async getLobbyLeagues() {
    if (!supabase) throw new Error('Supabase not configured')

    const { data, error } = await supabase.from('leagues')
      .select('id, name, status, current_week, drafts!inner(is_public), league_teams(count)')
      .eq('drafts.is_public', true)
      .is('drafts.deleted_at', null)
      .in('status', ['active', 'scheduled'])
      .order('updated_at', { ascending: false })
      .limit(30)
    if (error) throw new Error('Failed to fetch public leagues')

    return (data ?? []).filter(row => !isTestRoom(row)).map(row => ({
      id: row.id,
      name: listedName(row.name),
      status: row.status,
      currentWeek: row.current_week,
      teamCount: (row.league_teams as unknown as { count: number }[])[0]?.count ?? 0,
    }))
  }

  /**
   * Get public leagues available for spectating.
   * Joins leagues with their drafts and filters by is_public=true.
   */
  static async getPublicLeagues(options?: {
    status?: 'active' | 'scheduled' | 'completed'
    limit?: number
  }): Promise<(League & { teams: Team[]; teamCount: number; draftFormat: string })[]> {
    if (!supabase) throw new Error('Supabase not configured')

    // Query leagues joined with their draft (to check is_public) and league_teams
    let query = supabase
      .from('leagues')
      .select(`
        *,
        drafts!inner(id, is_public, format, name),
        league_teams(
          team:teams(*)
        )
      `)
      .eq('drafts.is_public', true)
      .is('drafts.deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(options?.limit ?? 30)

    if (options?.status) {
      query = query.eq('status', options.status)
    } else {
      query = query.in('status', ['active', 'scheduled', 'completed'])
    }

    const { data, error } = await query

    if (error) {
      log.error('Error fetching public leagues:', error)
      throw new Error('Failed to fetch public leagues')
    }

    if (!data) return []

    type PublicLeagueJoin = LeagueRow & {
      drafts: { id: string; is_public: boolean; format: string; name: string }
      league_teams: Array<{ team: TeamRow }>
    }

    const listed = (data as unknown as PublicLeagueJoin[]).filter(row => row.status === 'completed' || !isTestRoom(row))
    return listed.map(row => ({
      ...mapLeagueRow(row),
      name: listedName(row.name),
      teams: row.league_teams.map((lt: { team: TeamRow }) => mapTeamRowFull(lt.team)),
      teamCount: row.league_teams.length,
      draftFormat: row.drafts.format,
    }))
  }

  /**
   * The league made from a draft (the newest one). A split season has one league per
   * conference: pass the viewer's team to get theirs, or its schedule and links are the
   * other conference's. null means no league exists; a failed read throws.
   */
  static async getLeagueByDraftId(draftId: string, teamId?: string | null): Promise<League | null> {
    if (!supabase) throw new Error('Supabase not configured')

    const { data: league, error: leagueError } = await supabase
      .from('leagues')
      .select('id, draft_id, name, league_type, battle_type, season_number, status, start_date, end_date, current_week, total_weeks, settings, created_at, updated_at')
      .eq('draft_id', draftId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (leagueError) throw new Error(`Failed to load the league: ${leagueError.message}`)
    if (!league) return null

    if (!teamId || !league.league_type.startsWith('split_conference')) return mapLeagueRow(league)

    const { data: own, error } = await supabase
      .from('leagues')
      .select('*, league_teams!inner(team_id)')
      .eq('draft_id', draftId)
      .in('league_type', ['split_conference_a', 'split_conference_b'])
      .eq('league_teams.team_id', teamId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    // Never answer with the other conference because a read failed or came back empty.
    if (error || !own) throw new Error(`Failed to load your conference: ${error?.message ?? 'team not found in either one'}`)
    return mapLeagueRow(own as unknown as LeagueRow)
  }

  /**
   * Advance league to next week
   * Should be called when all matches for current week are completed
   */
  static async advanceToNextWeek(leagueId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    // Get current league state
    const { data: league } = await supabase
      .from('leagues')
      .select('current_week, total_weeks, status')
      .eq('id', leagueId)
      .single()

    if (!league) {
      throw new Error('League not found')
    }
    if (league.status === 'completed') {
      throw new Error('This season has already ended')
    }

    // Check if all matches for current week are completed
    const weekFixtures = await this.getWeekFixtures(leagueId, league.current_week)
    const allCompleted = weekFixtures.every(m => m.status === 'completed')

    if (!allCompleted) {
      throw new Error('Cannot advance to next week - not all matches are completed')
    }

    // Save the weekly summary before advancing
    try {
      const { WeeklyHighlightsService } = await import('./weekly-highlights-service')
      await WeeklyHighlightsService.generateWeeklySummary(leagueId, league.current_week)
    } catch (error) {
      log.error('Error generating the weekly summary:', error)
      // Continue even if the summary fails
    }

    const nextWeek = league.current_week + 1

    // Past the last week the season is complete. The write counts only if the league is still where it was read.
    const now = new Date().toISOString()
    const { data: saved, error: saveError } = await supabase
      .from('leagues')
      .update(nextWeek > league.total_weeks
        ? { status: 'completed', end_date: now, updated_at: now }
        : { current_week: nextWeek, updated_at: now })
      .eq('id', leagueId)
      .eq('current_week', league.current_week)
      .eq('status', league.status)
      .select('id')
    if (saveError) {
      log.error('Could not advance the week:', saveError)
      throw new Error('Could not advance the week. Try again.')
    }
    if (!saved?.length) {
      throw new Error('The week was not advanced: someone else already moved it, or you are not the commissioner. Reload the page.')
    }
  }

  /**
   * Get user's upcoming matches across all active leagues for the current week.
   * Returns match details with league context and opponent info.
   */
  static async getUpcomingMatches(userId: string): Promise<{
    league: League
    match: Match & { homeTeam: Team; awayTeam: Team }
    userTeamId: string
    userTeamName: string
    opponentTeamId: string
    opponentTeamName: string
    userTeamPicks: { pokemonId: string; pokemonName: string }[]
    opponentTeamPicks: { pokemonId: string; pokemonName: string }[]
  }[]> {
    if (!supabase) throw new Error('Supabase not configured')

    // Find all league_teams where the user owns the team, joined with league info
    type LeagueTeamJoin = LeagueTeamRow & {
      teams: TeamRow
      leagues: LeagueRow
    }

    const { data: rawLeagueTeams, error: leagueTeamsError } = await supabase
      .from('league_teams')
      .select(`
        *,
        teams!inner(*),
        leagues!inner(*)
      `)
      .eq('teams.owner_id', userId)

    if (leagueTeamsError) throw leagueTeamsError
    if (!rawLeagueTeams || rawLeagueTeams.length === 0) return []

    const leagueTeams = rawLeagueTeams as unknown as LeagueTeamJoin[]

    // Filter to active leagues only
    const activeLeagueTeams = leagueTeams.filter(
      lt => lt.leagues.status === 'active'
    )

    if (activeLeagueTeams.length === 0) return []

    // For each active league, fetch this week's fixtures
    const results: {
      league: League
      match: Match & { homeTeam: Team; awayTeam: Team }
      userTeamId: string
      userTeamName: string
      opponentTeamId: string
      opponentTeamName: string
      userTeamPicks: { pokemonId: string; pokemonName: string }[]
      opponentTeamPicks: { pokemonId: string; pokemonName: string }[]
    }[] = []

    const seenMatchIds = new Set<string>()

    for (const lt of activeLeagueTeams) {
      const league = mapLeagueRow(lt.leagues)
      const weekFixtures = await this.getWeekFixtures(league.id, league.currentWeek)

      // Find matches involving this user's team
      for (const match of weekFixtures) {
        // Deduplicate — same match can appear if user owns multiple teams (shouldn't happen)
        if (seenMatchIds.has(match.id)) continue
        seenMatchIds.add(match.id)

        const isHome = match.homeTeamId === lt.team_id
        const isAway = match.awayTeamId === lt.team_id
        if (!isHome && !isAway) continue

        const userTeam = isHome ? match.homeTeam : match.awayTeam
        const opponentTeam = isHome ? match.awayTeam : match.homeTeam

        // Fetch picks for both teams
        const [userPicksRes, opponentPicksRes] = await Promise.all([
          supabase.from('picks').select('pokemon_id, pokemon_name').eq('team_id', lt.team_id).order('pick_order'),
          supabase.from('picks').select('pokemon_id, pokemon_name').eq('team_id', opponentTeam.id).order('pick_order'),
        ])

        results.push({
          league,
          match,
          userTeamId: lt.team_id,
          userTeamName: userTeam.name,
          opponentTeamId: opponentTeam.id,
          opponentTeamName: opponentTeam.name,
          userTeamPicks: (userPicksRes.data ?? []).map(p => ({ pokemonId: p.pokemon_id, pokemonName: p.pokemon_name })),
          opponentTeamPicks: (opponentPicksRes.data ?? []).map(p => ({ pokemonId: p.pokemon_id, pokemonName: p.pokemon_name })),
        })
      }
    }

    return results
  }

  /**
   * Get user's league standings across all active leagues.
   */
  static async getUserLeagueStandings(userId: string): Promise<{
    league: League
    userTeamId: string
    userTeamName: string
    wins: number
    losses: number
    draws: number
    rank: number | null
    currentStreak: string | null
  }[]> {
    if (!supabase) throw new Error('Supabase not configured')

    type LeagueTeamJoin = LeagueTeamRow & {
      teams: TeamRow
      leagues: LeagueRow
    }

    const { data: rawLeagueTeams, error: leagueTeamsError } = await supabase
      .from('league_teams')
      .select(`
        *,
        teams!inner(*),
        leagues!inner(*)
      `)
      .eq('teams.owner_id', userId)

    if (leagueTeamsError) throw leagueTeamsError
    if (!rawLeagueTeams || rawLeagueTeams.length === 0) return []

    const leagueTeams = rawLeagueTeams as unknown as LeagueTeamJoin[]
    const activeLeagueTeams = leagueTeams.filter(
      lt => lt.leagues.status === 'active' || lt.leagues.status === 'completed' || lt.leagues.status === 'scheduled'
    )

    const results: {
      league: League
      userTeamId: string
      userTeamName: string
      wins: number
      losses: number
      draws: number
      rank: number | null
      currentStreak: string | null
    }[] = []

    for (const lt of activeLeagueTeams) {
      const standings = await this.getStandings(lt.leagues.id)
      const userStanding = standings.find(s => s.teamId === lt.team_id)

      results.push({
        league: mapLeagueRow(lt.leagues),
        userTeamId: lt.team_id,
        userTeamName: lt.teams.name,
        wins: userStanding?.wins ?? 0,
        losses: userStanding?.losses ?? 0,
        draws: userStanding?.draws ?? 0,
        rank: userStanding?.rank ?? null,
        currentStreak: userStanding?.currentStreak ?? null,
      })
    }

    return results
  }

  /**
   * Recalculate standings for all teams in a league based on completed matches.
   * Updates W/L/D, points_for/against, point_differential, rank, and streak.
   */
  /**
   * If this league is one half of a split-conference pair, recalculate the
   * sibling conference's standings too (cross-conference matches are stored
   * in one league row but count for both). Best-effort.
   */
  private static async recalcSiblingConference(leagueId: string): Promise<void> {
    if (!supabase) return
    try {
      const { data: me } = await supabase
        .from('leagues')
        .select('draft_id, league_type')
        .eq('id', leagueId)
        .single()
      if (!me || !String(me.league_type || '').startsWith('split_conference')) return

      const { data: sibling } = await supabase
        .from('leagues')
        .select('id')
        .eq('draft_id', me.draft_id)
        .neq('id', leagueId)
        .in('league_type', ['split_conference_a', 'split_conference_b'])
        .maybeSingle()
      if (!sibling) return

      await supabase.rpc('recalculate_league_standings', { p_league_id: sibling.id })
    } catch (err) {
      log.warn('Failed to recalc sibling conference standings:', err)
    }
  }

  static async updateStandings(leagueId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    // standings has no client UPDATE policy, so the SECURITY DEFINER RPC is the
    // only write path that lands; a client-side fallback would silently write 0 rows.
    const { error: rpcError } = await supabase.rpc('recalculate_league_standings', {
      p_league_id: leagueId,
    })
    if (rpcError) throw new Error(`Failed to recalculate standings: ${rpcError.message}`)

    // Cross-conference matches count for both conferences — keep the
    // sibling conference's standings in sync too.
    await this.recalcSiblingConference(leagueId)
  }

  /**
   * Recalculate standings from scratch using the server-side RPC.
   */
  static async recalculateStandings(leagueId: string): Promise<void> {
    await this.updateStandings(leagueId)
  }

  /**
   * Get full season schedule grouped by week. `known`: the league when the caller has it or is reading it.
   */
  static async getFullSchedule(leagueId: string, known?: LeagueHead | Promise<LeagueHead | null>): Promise<LeagueSchedule> {
    if (!supabase) throw new Error('Supabase not configured')

    // A failed read is never an empty schedule.
    const failed = (error: unknown) => {
      log.error('Could not load the schedule:', error)
      return new Error('Could not load the schedule. Try again.')
    }
    const { data: rawMatches, error } = await supabase
      .from('matches')
      .select(`
        *,
        home_team:teams!matches_home_team_id_fkey(*),
        away_team:teams!matches_away_team_id_fkey(*)
      `)
      .eq('league_id', leagueId)
      .order('week_number', { ascending: true })
      .order('match_number', { ascending: true })

    if (error || !rawMatches) throw failed(error)

    const matches = rawMatches as unknown as MatchWithTeams[]

    const crossSourceId = await this.crossConferenceSourceId(leagueId, known)
    if (crossSourceId) {
      const { data: cross, error: crossError } = await supabase
        .from('matches')
        .select(`
          *,
          home_team:teams!matches_home_team_id_fkey(*),
          away_team:teams!matches_away_team_id_fkey(*)
        `)
        .eq('league_id', crossSourceId)
        .like('notes', '%Cross-conference%')
        .order('week_number', { ascending: true })
        .order('match_number', { ascending: true })
      if (crossError) throw failed(crossError)
      matches.push(...((cross ?? []) as unknown as MatchWithTeams[]))
    }

    // Group by week
    const weekMap = new Map<number, (Match & { homeTeam: Team; awayTeam: Team })[]>()
    const mapped = await this.addGameWins(matches.map(m => ({
      ...mapMatchRow(m),
      homeTeam: mapTeamRowFull(m.home_team),
      awayTeam: mapTeamRowFull(m.away_team),
    })))
    for (const m of mapped) {
      if (!weekMap.has(m.weekNumber)) weekMap.set(m.weekNumber, [])
      weekMap.get(m.weekNumber)!.push(m)
    }

    return Array.from(weekMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([weekNumber, matches]) => ({ weekNumber, matches }))
  }

  /**
   * What scouting reads for one team: its completed matches (report JSON in
   * notes, observed play only), legacy KO totals for matches without a report,
   * and the picks those games name. RLS decides what the viewer may read.
   * `matchIds` limits it to given fixtures (team page); otherwise every match of the team.
   */
  static async getTeamScoutingData(teamId: string, matchIds?: string[]): Promise<{
    matches: ScoutMatchRow[]
    legacy: LegacyTotals
    picks: Map<string, { name: string; pokemonId: string }>
  }> {
    const empty = { matches: [], legacy: new Map(), picks: new Map() }
    // teamId goes into a PostgREST filter string below, so it must be a plain uuid.
    if (!supabase || !/^[0-9a-f-]{36}$/i.test(teamId) || (matchIds && matchIds.length === 0)) return empty
    const base = supabase.from('matches')
      .select('id, league_id, week_number, status, home_team_id, away_team_id, home_score, away_score, winner_team_id, notes, youtube_url, scheduled_date, completed_at')
      .eq('status', 'completed')
    const { data: rows, error } = matchIds
      ? await base.in('id', matchIds)
      : await base.or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`)
    if (error) throw new Error(`Failed to load match reports: ${error.message}`)
    const unscored = (rows ?? []) as ScoutMatchRow[]
    if (!unscored.length) return empty
    const scored = await this.addGameWins(unscored.map(scoredMatch))
    const matches = unscored.map((m, i) => ({ ...m, gameWins: scored[i].gameWins }))

    // A team can have matches in two leagues (the other conference, a knockout): each keeps its own imported totals.
    const byLeague = new Map<string, ScoutMatchRow[]>()
    for (const row of matches as (ScoutMatchRow & { league_id: string })[]) {
      byLeague.set(row.league_id, [...(byLeague.get(row.league_id) ?? []), row])
    }
    const totals = await Promise.all([...byLeague].map(([leagueId, own]) => this.legacyKoTotals(own, leagueId)))
    const legacy: LegacyTotals = new Map(totals.flatMap(t => [...t]))
    const pickIds = pickKeys(scoutGames(matches, teamId, legacy))
    const picks = new Map<string, { name: string; pokemonId: string }>()
    if (pickIds.length) {
      const { data } = await supabase.from('picks').select('id, pokemon_name, pokemon_id').in('id', pickIds)
      const dropped = await loadDroppedPicks(supabase, 'id', pickIds.filter(id => !data?.some(p => p.id === id)))
      for (const p of [...(data ?? []), ...dropped]) picks.set(p.id, { name: p.pokemon_name, pokemonId: p.pokemon_id })
    }
    return { matches, legacy, picks }
  }

  /**
   * Whole-series K/D for the matches without a per-game report, by the team each Pokemon played for.
   * Throws on a failed read: partial totals would look like real ones.
   */
  private static async legacyKoTotals(matches: ScoutMatchRow[], leagueId: string): Promise<LegacyTotals> {
    const open = matches.filter(m => !hasGameReport(m))
    if (!supabase || !open.length) return new Map()
    const db = supabase
    const ok = <T extends { error: { message: string } | null }>(result: T): T => {
      if (result.error) throw new Error(`Failed to load KO totals: ${result.error.message}`)
      return result
    }
    // 8 matches a request: a long Bo5 has about 120 rows, and a response stops at 1000.
    const batches = Array.from({ length: Math.ceil(open.length / 8) }, (_, i) => open.slice(i * 8, i * 8 + 8).map(m => m.id))
    const [league, ...kos] = await Promise.all([
      db.from('leagues').select('draft_id, settings').eq('id', leagueId).maybeSingle().then(ok),
      ...batches.map(ids => db.from('match_pokemon_kos')
        .select('*') // the dropped_* columns exist from migration 069 on
        .in('match_id', ids).then(ok)),
    ])

    const out: LegacyTotals = new Map()
    const add = (matchId: string, team: string, pick: string, k: number, d: number) => {
      const teams = out.get(matchId) ?? {}
      const t = (teams[team] ??= {})[pick] ?? { k: 0, d: 0 }
      teams[team][pick] = { k: t.k + k, d: t.d + d }
      out.set(matchId, teams)
    }
    const byId = new Map(open.map(m => [m.id, m]))
    for (const row of kos.flatMap(k => k.data ?? [])) {
      const match = byId.get(row.match_id)
      if (!match || !row.team_id) continue
      // Three kinds of row: a kill tally (scorer only), a faint (pick only) and a live-scored KO (both).
      // team_id is the victim's team, or the scorer's on a tally.
      const scorer = scorerKey(row)
      const victim = victimKey(row)
      if (scorer) {
        const opponent = row.team_id === match.home_team_id ? match.away_team_id : match.home_team_id
        add(row.match_id, row.scorer_team_id ?? (victim ? opponent : row.team_id), scorer, row.ko_count, 0)
      }
      if (victim) add(row.match_id, row.team_id, victim, 0, row.ko_count)
    }

    // Imported sheet totals name no team, so ownership comes from the roster and the trades since.
    const sheet = open.filter(m => !out.has(m.id)).flatMap(match => {
      const kills = new Map<string, number>()
      const deaths = new Map<string, number>()
      mergeSeriesTotals(league.data?.settings, [match.id], new Set(), kills, deaths)
      return [...kills].map(([pick, k]) => ({ match, pick, k, d: deaths.get(pick) ?? 0 }))
    })
    if (sheet.length && league.data) {
      const draftId = league.data.draft_id
      const [picks, trades, dropped] = await Promise.all([
        db.from('picks').select('id, team_id').eq('draft_id', draftId).then(ok),
        // Every league of the draft: conferences and a knockout share its picks.
        db.from('trades').select('team_a_id, team_b_id, team_a_gives, team_b_gives, completed_at, leagues!inner(draft_id)')
          .eq('leagues.draft_id', draftId).eq('status', 'completed').then(ok),
        loadDroppedPicks(db, 'draft_id', [draftId]),
      ])
      const owners = new Map([...(picks.data ?? []), ...dropped].map(p => [p.id, p.team_id]))
      const past = (trades.data ?? []) as unknown as PastTrade[]
      for (const { match, pick, k, d } of sheet) {
        const team = ownerAtMatch(match, pick, owners.get(pick), past)
        if (team) add(match.id, team, pick, k, d)
      }
    }
    return out
  }

  /**
   * MVP table (src/lib/league-mvp.ts): the league's completed matches, older KO totals and every
   * pick of the draft (a traded Pokemon may now be on a team with no result yet). RLS decides what the viewer may read.
   */
  static async getLeagueScoutingData(leagueId: string): Promise<MvpSource> {
    if (!supabase) throw new Error('Supabase not available')
    const crossSourceId = await this.crossConferenceSourceId(leagueId)
    const cols = 'id, week_number, status, home_team_id, away_team_id, home_score, away_score, winner_team_id, notes, youtube_url, scheduled_date, completed_at'
    const [own, cross, league] = await Promise.all([
      supabase.from('matches').select(cols).eq('league_id', leagueId).eq('status', 'completed'),
      crossSourceId
        ? supabase.from('matches').select(cols).eq('league_id', crossSourceId).eq('status', 'completed').like('notes', '%Cross-conference%')
        : null,
      supabase.from('leagues').select('draft_id').eq('id', leagueId).single(),
    ])
    const error = own.error ?? cross?.error ?? league.error
    if (error) throw new Error(`Failed to load match reports: ${error.message}`)
    const ownRows = (own.data ?? []) as ScoutMatchRow[]
    const crossRows = (cross?.data ?? []) as ScoutMatchRow[]
    const matches = [...ownRows, ...crossRows]
    if (!matches.length) return { matches, legacy: new Map(), picks: new Map() }

    const [ownTotals, crossTotals, picks, dropped] = await Promise.all([
      this.legacyKoTotals(ownRows, leagueId),
      this.legacyKoTotals(crossRows, crossSourceId ?? leagueId),
      supabase.from('picks').select('id, pokemon_name, pokemon_id').eq('draft_id', league.data!.draft_id),
      loadDroppedPicks(supabase, 'draft_id', [league.data!.draft_id]),
    ])
    if (picks.error) throw new Error(`Failed to load rosters: ${picks.error.message}`)
    return {
      matches,
      legacy: new Map([...ownTotals, ...crossTotals]),
      picks: new Map([...(picks.data ?? []), ...dropped].map(p => [p.id, { name: p.pokemon_name, pokemonId: p.pokemon_id }])),
    }
  }

  /**
   * League ids whose matches belong on this league's schedule. Cross-conference
   * matches are stored under Conference A only, so Conference B also reads A's
   * rows marked "Cross-conference" (each one involves a B team).
   */
  static async crossConferenceSourceId(leagueId: string, known?: LeagueHead | Promise<LeagueHead | null>): Promise<string | null> {
    if (!supabase) return null
    const readHead = async (): Promise<LeagueHead | null> => {
      const { data, error } = await supabase
        .from('leagues').select('draft_id, league_type').eq('id', leagueId).maybeSingle()
      if (error) throw new Error(`Failed to load league: ${error.message}`)
      return data && { draftId: data.draft_id, leagueType: data.league_type }
    }
    const own = await (known ?? readHead())
    if (!own || own.leagueType !== 'split_conference_b') return null
    const { data: sibling, error: siblingError } = await supabase
      .from('leagues').select('id')
      .eq('draft_id', own.draftId).eq('league_type', 'split_conference_a').maybeSingle()
    if (siblingError) throw new Error(`Failed to load league: ${siblingError.message}`)
    return sibling?.id ?? null
  }

  static async canAdvanceWeek(leagueId: string, currentWeek: number): Promise<boolean> {
    const weekFixtures = await this.getWeekFixtures(leagueId, currentWeek)
    return weekFixtures.length > 0 && weekFixtures.every(m => m.status === 'completed')
  }

  /**
   * Delete a league and all associated data (matches, standings, etc.)
   * Only the draft host (league admin) can delete a league.
   */
  static async deleteLeague(leagueId: string, userId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not configured')

    // Verify league exists and user is admin (draft host)
    const { data: league, error: fetchErr } = await supabase
      .from('leagues')
      .select('id, draft_id')
      .eq('id', leagueId)
      .single()

    if (fetchErr || !league) {
      throw new Error('League not found')
    }

    const { data: draft } = await supabase
      .from('drafts')
      .select('host_id')
      .eq('id', league.draft_id)
      .single()

    if (!draft || draft.host_id !== userId) {
      throw new Error('Only the league admin can delete this league')
    }

    // Read before anything is deleted: the draft goes with its last league only, because deleting it
    // cascades to every other league made from it (the sister conference).
    const { data: siblings, error: siblingsError } = await supabase
      .from('leagues')
      .select('id')
      .eq('draft_id', league.draft_id)
      .neq('id', leagueId)
      .limit(1)
    if (siblingsError || !siblings) {
      log.error('Could not check for other leagues of this draft:', siblingsError)
      throw new Error('Could not check for other leagues from this draft, so nothing was deleted. Try again.')
    }

    // Cross-conference fixtures are stored under one conference only and would go with it.
    if (siblings.length > 0) {
      const [members, fixtures] = await Promise.all([
        supabase.from('league_teams').select('team_id').eq('league_id', leagueId),
        supabase.from('matches').select('home_team_id, away_team_id').eq('league_id', leagueId),
      ])
      if (members.error || fixtures.error) {
        log.error('Could not check for shared fixtures:', members.error ?? fixtures.error)
        throw new Error('Could not check for shared fixtures, so nothing was deleted. Try again.')
      }
      const own = new Set(members.data.map(m => m.team_id))
      if (fixtures.data.some(m => !own.has(m.home_team_id) || !own.has(m.away_team_id))) {
        throw new Error('This conference holds the matches it shares with the other conference. Delete the other conference first.')
      }
    }

    // Delete the league first (references draft_id)
    const { error } = await supabase
      .from('leagues')
      .delete()
      .eq('id', leagueId)

    if (error) {
      throw new Error(`Failed to delete league: ${error?.message || 'Unknown error'}`)
    }

    if (siblings.length > 0) return

    // Also delete the associated draft so it no longer appears on the dashboard
    const { error: draftErr } = await supabase
      .from('drafts')
      .delete()
      .eq('id', league.draft_id)

    if (draftErr) {
      log.warn('League deleted but failed to delete associated draft:', draftErr)
    }
  }
}
