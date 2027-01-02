import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock supabase
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}))

// Mock logger
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}))

// Mock match-ko-service
vi.mock('@/lib/match-ko-service', () => ({
  MatchKOService: {
    getTeamPokemonStatuses: vi.fn().mockResolvedValue([]),
    initializePokemonStatus: vi.fn().mockResolvedValue(undefined),
  },
}))

import { LeagueService } from '@/lib/league-service'
import { supabase } from '@/lib/supabase'

const mockSupabase = supabase as unknown as {
  from: ReturnType<typeof vi.fn>
  rpc: ReturnType<typeof vi.fn>
}

describe('LeagueService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // =========================================================================
  // createLeagueFromDraft
  // =========================================================================
  describe('createLeagueFromDraft', () => {
    it('should throw when supabase is not available', async () => {
      const supabaseModule = await import('@/lib/supabase')
      const original = supabaseModule.supabase
      Object.defineProperty(supabaseModule, 'supabase', {
        value: null,
        writable: true,
        configurable: true,
      })

      await expect(
        LeagueService.createLeagueFromDraft('draft-1', {
          splitIntoConferences: false,
          totalWeeks: 4,
        })
      ).rejects.toThrow('Supabase not configured')

      Object.defineProperty(supabaseModule, 'supabase', {
        value: original,
        writable: true,
        configurable: true,
      })
    })

    it('should throw when a league already exists for the draft', async () => {
      // maybeSingle returns existing league
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { id: 'league-existing' },
        error: null,
      })
      const mockLimit = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockEq = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      await expect(
        LeagueService.createLeagueFromDraft('draft-1', {
          splitIntoConferences: false,
          totalWeeks: 4,
        })
      ).rejects.toThrow('A league already exists for this draft')
    })

    it('should throw when draft is not found', async () => {
      // First call: leagues check (no existing league)
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockLimit = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockEqLeagues = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockSelectLeagues = vi.fn().mockReturnValue({ eq: mockEqLeagues })

      // Second call: drafts fetch (not found)
      const mockSingleDraft = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockEqDraft = vi.fn().mockReturnValue({ single: mockSingleDraft })
      const mockSelectDraft = vi.fn().mockReturnValue({ eq: mockEqDraft })

      let callCount = 0
      mockSupabase.from.mockImplementation((table: string) => {
        callCount++
        if (table === 'leagues' || callCount === 1) {
          return { select: mockSelectLeagues }
        }
        // drafts table
        return { select: mockSelectDraft }
      })

      await expect(
        LeagueService.createLeagueFromDraft('nonexistent-draft', {
          splitIntoConferences: false,
          totalWeeks: 4,
        })
      ).rejects.toThrow('Draft not found')
    })

    it('should throw when draft is not completed', async () => {
      // First call: leagues check (no existing league)
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockLimit = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockEqLeagues = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockSelectLeagues = vi.fn().mockReturnValue({ eq: mockEqLeagues })

      // Second call: drafts fetch (status = active, not completed)
      const mockSingleDraft = vi.fn().mockResolvedValue({
        data: {
          id: 'draft-1',
          name: 'Test Draft',
          status: 'active',
          teams: [
            { id: 'team-1', draft_id: 'draft-1', name: 'Team 1', owner_id: 'u1', budget_remaining: 100, draft_order: 1, undos_remaining: 3 },
            { id: 'team-2', draft_id: 'draft-1', name: 'Team 2', owner_id: 'u2', budget_remaining: 100, draft_order: 2, undos_remaining: 3 },
          ],
        },
        error: null,
      })
      const mockEqDraft = vi.fn().mockReturnValue({ single: mockSingleDraft })
      const mockSelectDraft = vi.fn().mockReturnValue({ eq: mockEqDraft })

      let callCount = 0
      mockSupabase.from.mockImplementation((table: string) => {
        callCount++
        if (table === 'leagues' || callCount === 1) {
          return { select: mockSelectLeagues }
        }
        return { select: mockSelectDraft }
      })

      await expect(
        LeagueService.createLeagueFromDraft('draft-1', {
          splitIntoConferences: false,
          totalWeeks: 4,
        })
      ).rejects.toThrow('Draft must be completed to create league')
    })

    it('should throw when draft has fewer than 2 teams', async () => {
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockLimit = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockEqLeagues = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockSelectLeagues = vi.fn().mockReturnValue({ eq: mockEqLeagues })

      const mockSingleDraft = vi.fn().mockResolvedValue({
        data: {
          id: 'draft-1',
          name: 'Test Draft',
          status: 'completed',
          teams: [
            { id: 'team-1', draft_id: 'draft-1', name: 'Team 1', owner_id: 'u1', budget_remaining: 100, draft_order: 1, undos_remaining: 3 },
          ],
        },
        error: null,
      })
      const mockEqDraft = vi.fn().mockReturnValue({ single: mockSingleDraft })
      const mockSelectDraft = vi.fn().mockReturnValue({ eq: mockEqDraft })

      let callCount = 0
      mockSupabase.from.mockImplementation((table: string) => {
        callCount++
        if (table === 'leagues' || callCount === 1) {
          return { select: mockSelectLeagues }
        }
        return { select: mockSelectDraft }
      })

      await expect(
        LeagueService.createLeagueFromDraft('draft-1', {
          splitIntoConferences: false,
          totalWeeks: 4,
        })
      ).rejects.toThrow('Need at least 2 teams to create league')
    })
  })

  // =========================================================================
  // getLeague
  // =========================================================================
  describe('getLeague', () => {
    it('should return null when league is not found', async () => {
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getLeague('nonexistent-league')
      expect(result).toBeNull()
    })

    it.each([
      ['a failed read', '57014', true], ['a dropped connection', '', true], ['no such league', 'PGRST116', false], ['a malformed id', '22P02', false],
    ])('%s', async (_, code, throws) => {
      const single = async () => ({ data: null, error: { code, message: 'x' } })
      mockSupabase.from.mockReturnValue({ select: () => ({ eq: () => ({ single }) }) })
      const read = LeagueService.getLeague('league-1')
      if (throws) await expect(read).rejects.toThrow('Could not load this league. Try again.')
      else expect(await read).toBeNull()
    })

    it('should return league with teams when found', async () => {
      const leagueRow = {
        id: 'league-1',
        draft_id: 'draft-1',
        name: 'Test League',
        league_type: 'single',
        season_number: 1,
        status: 'active',
        start_date: '2025-01-01T00:00:00Z',
        end_date: null,
        current_week: 1,
        total_weeks: 4,
        settings: {},
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
        league_teams: [
          {
            team: {
              id: 'team-1',
              draft_id: 'draft-1',
              name: 'Team Alpha',
              owner_id: 'u1',
              budget_remaining: 50,
              draft_order: 1,
              undos_remaining: 3,
            },
          },
          {
            team: {
              id: 'team-2',
              draft_id: 'draft-1',
              name: 'Team Beta',
              owner_id: 'u2',
              budget_remaining: 75,
              draft_order: 2,
              undos_remaining: 3,
            },
          },
        ],
      }

      const mockSingle = vi.fn().mockResolvedValue({ data: leagueRow, error: null })
      const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getLeague('league-1')

      expect(result).not.toBeNull()
      expect(result!.id).toBe('league-1')
      expect(result!.name).toBe('Test League')
      expect(result!.teams).toHaveLength(2)
      expect(result!.teams[0].name).toBe('Team Alpha')
      expect(result!.teams[1].name).toBe('Team Beta')
    })

    it('should throw when supabase is not available', async () => {
      const supabaseModule = await import('@/lib/supabase')
      const original = supabaseModule.supabase
      Object.defineProperty(supabaseModule, 'supabase', {
        value: null,
        writable: true,
        configurable: true,
      })

      await expect(LeagueService.getLeague('league-1')).rejects.toThrow(
        'Supabase not configured'
      )

      Object.defineProperty(supabaseModule, 'supabase', {
        value: original,
        writable: true,
        configurable: true,
      })
    })
  })

  // =========================================================================
  // getStandings
  // =========================================================================
  describe('getStandings', () => {
    it('should return empty array when no standings exist', async () => {
      const mockOrder = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getStandings('league-1')
      expect(result).toEqual([])
    })

    it('should return standings with team data mapped correctly', async () => {
      const standingRows = [
        {
          id: 'standing-1',
          league_id: 'league-1',
          team_id: 'team-1',
          wins: 3,
          losses: 1,
          draws: 0,
          points_for: 9,
          points_against: 3,
          point_differential: 6,
          rank: 1,
          current_streak: 'W2',
          updated_at: '2025-01-15T00:00:00Z',
          team: {
            id: 'team-1',
            draft_id: 'draft-1',
            name: 'Team Alpha',
            owner_id: 'u1',
            budget_remaining: 50,
            draft_order: 1,
            undos_remaining: 3,
          },
        },
        {
          id: 'standing-2',
          league_id: 'league-1',
          team_id: 'team-2',
          wins: 1,
          losses: 3,
          draws: 0,
          points_for: 3,
          points_against: 9,
          point_differential: -6,
          rank: 2,
          current_streak: 'L1',
          updated_at: '2025-01-15T00:00:00Z',
          team: {
            id: 'team-2',
            draft_id: 'draft-1',
            name: 'Team Beta',
            owner_id: 'u2',
            budget_remaining: 75,
            draft_order: 2,
            undos_remaining: 3,
          },
        },
      ]

      const mockOrder = vi.fn().mockResolvedValue({ data: standingRows, error: null })
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getStandings('league-1')

      expect(result).toHaveLength(2)
      expect(result[0].wins).toBe(3)
      expect(result[0].rank).toBe(1)
      expect(result[0].team.name).toBe('Team Alpha')
      expect(result[1].losses).toBe(3)
      expect(result[1].team.name).toBe('Team Beta')
    })
  })

  // =========================================================================
  // updateMatchResult
  // =========================================================================
  describe('updateMatchResult', () => {
    it('should throw when supabase is not available', async () => {
      const supabaseModule = await import('@/lib/supabase')
      const original = supabaseModule.supabase
      Object.defineProperty(supabaseModule, 'supabase', {
        value: null,
        writable: true,
        configurable: true,
      })

      await expect(
        LeagueService.updateMatchResult('match-1', {
          homeScore: 2,
          awayScore: 1,
          winnerTeamId: 'team-1',
          status: 'completed',
        })
      ).rejects.toThrow('Supabase not configured')

      Object.defineProperty(supabaseModule, 'supabase', {
        value: original,
        writable: true,
        configurable: true,
      })
    })

    it('should throw when update fails', async () => {
      const select = vi.fn().mockResolvedValue({ data: null, error: { message: 'Update failed' } })
      const mockUpdate = vi.fn().mockReturnValue({ eq: () => ({ eq: () => ({ select }) }) })
      const single = vi.fn().mockResolvedValue({ data: { league_id: 'L', notes: null, status: 'scheduled', updated_at: 'v1' }, error: null })
      mockSupabase.from.mockReturnValue({ update: mockUpdate, select: () => ({ eq: () => ({ single }) }) })

      await expect(
        LeagueService.updateMatchResult('match-1', {
          homeScore: 2,
          awayScore: 1,
          winnerTeamId: 'team-1',
          status: 'completed',
        })
      ).rejects.toThrow('Failed to update match result')
    })
  })

  // =========================================================================
  // getLeagueByDraftId
  // =========================================================================
  describe('getLeagueByDraftId', () => {
    it('should return null when no league exists for draft', async () => {
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const mockLimit = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockOrder = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getLeagueByDraftId('draft-999')
      expect(result).toBeNull()
    })

    it('should return league when found by draft ID', async () => {
      const leagueRow = {
        id: 'league-1',
        draft_id: 'draft-1',
        name: 'Test League',
        league_type: 'single',
        season_number: 1,
        status: 'active',
        start_date: null,
        end_date: null,
        current_week: 2,
        total_weeks: 6,
        settings: {},
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-10T00:00:00Z',
      }

      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: leagueRow, error: null })
      const mockLimit = vi.fn().mockReturnValue({ maybeSingle: mockMaybeSingle })
      const mockOrder = vi.fn().mockReturnValue({ limit: mockLimit })
      const mockEq = vi.fn().mockReturnValue({ order: mockOrder })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getLeagueByDraftId('draft-1')

      expect(result).not.toBeNull()
      expect(result!.id).toBe('league-1')
      expect(result!.draftId).toBe('draft-1')
      expect(result!.currentWeek).toBe(2)
    })
  })

  // =========================================================================
  // submitMatchResult (dual confirmation)
  // =========================================================================
  describe('submitMatchResult', () => {
    it('should throw when team is not part of the match', async () => {
      const mockSingle = vi.fn().mockResolvedValue({
        data: {
          id: 'match-1',
          home_team_id: 'team-1',
          away_team_id: 'team-2',
          notes: null,
          league_id: 'league-1',
        },
        error: null,
      })
      const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      await expect(
        LeagueService.submitMatchResult('match-1', 'team-outsider', {
          homeScore: 2,
          awayScore: 1,
          winnerTeamId: 'team-1',
        })
      ).rejects.toThrow('Team is not part of this match')
    })

    const matchRow = () => {
      const mockSingle = vi.fn().mockResolvedValue({
        data: { id: 'match-1', home_team_id: 'team-1', away_team_id: 'team-2', notes: null, league_id: 'league-1', status: 'scheduled' },
        error: null,
      })
      mockSupabase.from.mockImplementation(() => ({
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: mockSingle }) }),
        update: vi.fn(() => { throw new Error('no direct matches UPDATE (050)') }),
      }))
    }

    it('submits through confirm_match_side and returns its status', async () => {
      matchRow()
      mockSupabase.rpc.mockResolvedValue({ data: { notes: {}, status: 'pending' }, error: null })

      const result = await LeagueService.submitMatchResult('match-1', 'team-1', {
        homeScore: 2,
        awayScore: 1,
        winnerTeamId: 'team-1',
      }, { g1: 'https://replay.pokemonshowdown.com/x' })

      expect(result.status).toBe('pending')
      expect(mockSupabase.rpc).toHaveBeenCalledWith('confirm_match_side', {
        p_match_id: 'match-1',
        p_side: 'home',
        p_submission: expect.objectContaining({
          homeScore: 2, awayScore: 1, winnerTeamId: 'team-1',
          replayUrls: { g1: 'https://replay.pokemonshowdown.com/x' },
        }),
      })
    })

    it('says what the result is based on only when asked to, and passes the refusal on with its code', async () => {
      matchRow()
      mockSupabase.rpc.mockReset()
      mockSupabase.rpc.mockResolvedValue({ data: null, error: { code: 'PT409', message: 'A newer result was sent for this side' } })
      const result = { homeScore: 2, awayScore: 1, winnerTeamId: 'team-1' }
      await expect(LeagueService.submitMatchResult('match-1', 'team-1', result, undefined, undefined, null)).rejects.toMatchObject({ code: 'PT409' })
      await expect(LeagueService.submitMatchResult('match-1', 'team-1', result)).rejects.toThrow()
      const [based, plain] = mockSupabase.rpc.mock.calls.map(c => c[1].p_submission)
      expect(based).toHaveProperty('basedOn', null)
      expect(plain).not.toHaveProperty('basedOn')
    })

    it('returns confirmed without client-side match writes when both sides agree', async () => {
      matchRow()
      mockSupabase.rpc.mockResolvedValue({ data: { notes: {}, status: 'confirmed' }, error: null })
      const result = await LeagueService.submitMatchResult('match-1', 'team-2', { homeScore: 2, awayScore: 1, winnerTeamId: 'team-1' })
      expect(result.status).toBe('confirmed')
      expect((mockSupabase.rpc.mock.calls[0][1] as { p_side: string }).p_side).toBe('away')
    })

    it('surfaces the RPC error message', async () => {
      matchRow()
      mockSupabase.rpc.mockResolvedValue({ data: null, error: { message: 'Match result has already been confirmed' } })
      await expect(
        LeagueService.submitMatchResult('match-1', 'team-1', { homeScore: 1, awayScore: 0, winnerTeamId: 'team-1' }),
      ).rejects.toThrow('Match result has already been confirmed')
    })
  })

  // =========================================================================
  // getMatchSubmissionStatus
  // =========================================================================
  describe('getMatchSubmissionStatus', () => {
    it('should return none status when no notes exist', async () => {
      const mockSingle = vi.fn().mockResolvedValue({
        data: { notes: null },
        error: null,
      })
      const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getMatchSubmissionStatus('match-1')

      expect(result.homeSubmitted).toBe(false)
      expect(result.awaySubmitted).toBe(false)
      expect(result.confirmationStatus).toBe('none')
    })

    it('should return submission status from parsed notes', async () => {
      const notes = JSON.stringify({
        submissions: {
          home: { homeScore: 2, awayScore: 1, winnerTeamId: 'team-1' },
        },
        confirmationStatus: 'pending',
      })

      const mockSingle = vi.fn().mockResolvedValue({
        data: { notes },
        error: null,
      })
      const mockEq = vi.fn().mockReturnValue({ single: mockSingle })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      mockSupabase.from.mockReturnValue({ select: mockSelect })

      const result = await LeagueService.getMatchSubmissionStatus('match-1')

      expect(result.homeSubmitted).toBe(true)
      expect(result.awaySubmitted).toBe(false)
      expect(result.confirmationStatus).toBe('pending')
      expect(result.homeSubmission?.homeScore).toBe(2)
    })
  })
})

describe('league read failures', () => {
  it.each(['getUserLeagueStandings', 'getUpcomingMatches', 'getStandings'] as const)(
    '%s propagates returned database errors', async method => {
      const error = { message: 'Database unavailable', code: '08006' }
      const query = {
        select: () => query, eq: () => query, order: () => query,
        then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data: null, error }).then(resolve),
      }
      mockSupabase.from.mockReturnValue(query)
      await expect(LeagueService[method]('id')).rejects.toEqual(error)
    },
  )
  it.each(['getUserLeagueStandings', 'getUpcomingMatches', 'getStandings'] as const)(
    '%s preserves a genuinely empty successful result', async method => {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
      }
      mockSupabase.from.mockReturnValue(query)
      await expect(LeagueService[method]('id')).resolves.toEqual([])
    },
  )
})

describe('getLeagueScoutingData', () => {
  /** Every query on a table resolves to its rows; filters are recorded. */
  const tables = (rows: Record<string, unknown>) => {
    const calls: [string, string, unknown[]][] = []
    mockSupabase.from.mockImplementation((table: string) => {
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'like', 'order']) query[method] = (...args: unknown[]) => { calls.push([table, method, args]); return query }
      const result = { data: rows[table] ?? null, error: rows[`${table}Error`] ?? null }
      query.maybeSingle = query.single = async () => result
      query.then = (done: (v: unknown) => unknown) => Promise.resolve(result).then(done)
      return query
    })
    return calls
  }
  const reported = { id: 'm1', status: 'completed', home_team_id: 'A', away_team_id: 'B', notes: JSON.stringify({ submissions: { home: { report: { games: [{ gameNumber: 1, brought: { home: ['a1'], away: ['b1'] }, events: [], winner: 'home' }] } } } }) }

  it('reads older KO rows only for matches without a game report, by the team in the row', async () => {
    const calls = tables({
      leagues: { settings: {} },
      matches: [reported, { ...reported, id: 'm2', notes: null }],
      match_pokemon_kos: [
        { match_id: 'm2', pick_id: 'b1', team_id: 'B', scorer_pick_id: 'a1', scorer_team_id: 'A', ko_count: 1 }, // live-scored
        { match_id: 'm2', pick_id: 'b1', team_id: 'B', scorer_pick_id: 'a1', scorer_team_id: null, ko_count: 1 },
        { match_id: 'm2', pick_id: null, team_id: 'A', scorer_pick_id: 'a1', scorer_team_id: 'A', ko_count: 3 }, // tally
        { match_id: 'm2', pick_id: 'a1', team_id: 'A', scorer_pick_id: null, scorer_team_id: null, ko_count: 2 }, // faints
      ],
      // Traded to B since.
      picks: [{ id: 'a1', team_id: 'B', pokemon_name: 'Garchomp', pokemon_id: '445' }],
    })
    const source = await LeagueService.getLeagueScoutingData('league-1')
    expect(source.matches).toHaveLength(2)
    expect([...source.legacy]).toEqual([['m2', { A: { a1: { k: 5, d: 2 } }, B: { b1: { k: 0, d: 2 } } }]])
    expect(source.picks.get('a1')).toEqual({ name: 'Garchomp', pokemonId: '445' })
    expect(calls).toContainEqual(['match_pokemon_kos', 'in', ['match_id', ['m2']]])
    expect(calls).toContainEqual(['matches', 'eq', ['status', 'completed']])
  })

  it('credits imported sheet totals to the owner before a later trade', async () => {
    tables({
      leagues: { draft_id: 'd', settings: { seriesTotals: { m2: { a1: [4, 1], b1: [2, 3] } } } },
      matches: [{ ...reported, id: 'm2', notes: null, completed_at: '2026-11-08T00:00:00Z' }],
      match_pokemon_kos: [],
      picks: [{ id: 'a1', team_id: 'B' }, { id: 'b1', team_id: 'B' }],
      trades: [{ team_a_id: 'A', team_b_id: 'B', team_a_gives: ['a1'], team_b_gives: [], completed_at: '2026-11-15T00:00:00Z' }],
    })
    const { legacy } = await LeagueService.getLeagueScoutingData('league-1')
    expect(legacy.get('m2')).toEqual({ A: { a1: { k: 4, d: 1 } }, B: { b1: { k: 2, d: 3 } } })
  })

  it.each(['leagues', 'matches', 'match_pokemon_kos', 'picks', 'trades'])('throws when %s cannot be read, so the page offers Try again', async table => {
    tables({
      leagues: { settings: { seriesTotals: { m2: { a1: [4, 1] } } } }, matches: [{ ...reported, id: 'm2', notes: null }],
      match_pokemon_kos: [], picks: [], trades: [], [`${table}Error`]: { message: 'offline' },
    })
    await expect(LeagueService.getLeagueScoutingData('league-1')).rejects.toThrow('offline')
  })
})

describe('getTeamScoutingData', () => {
  it('reads imported totals from each match\'s own league, not the first one', async () => {
    const TEAM = '11111111-1111-4111-8111-111111111111'
    const row = { status: 'completed', home_team_id: TEAM, away_team_id: 'B', winner_team_id: TEAM, notes: null }
    const settings: Record<string, unknown> = {
      season: { seriesTotals: { m1: { a1: [4, 1] } } },
      knockout: { seriesTotals: { m2: { a1: [2, 3] } } },
    }
    mockSupabase.from.mockImplementation((table: string) => {
      let id = ''
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'in', 'or', 'order']) query[method] = () => query
      query.eq = (column: string, value: string) => { if (column === 'id') id = value; return query }
      const rows: Record<string, unknown> = {
        matches: [{ ...row, id: 'm1', league_id: 'season', week_number: 1 }, { ...row, id: 'm2', league_id: 'knockout', week_number: 2 }],
        picks: [{ id: 'a1', team_id: TEAM, pokemon_name: 'Garchomp', pokemon_id: '445' }],
        match_pokemon_kos: [], trades: [],
      }
      query.maybeSingle = async () => ({ data: { draft_id: 'd', settings: settings[id] }, error: null })
      query.then = (done: (v: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(done)
      return query
    })
    const { legacy } = await LeagueService.getTeamScoutingData(TEAM)
    expect(legacy.get('m1')).toEqual({ [TEAM]: { a1: { k: 4, d: 1 } } })
    expect(legacy.get('m2')).toEqual({ [TEAM]: { a1: { k: 2, d: 3 } } })
  })
})
