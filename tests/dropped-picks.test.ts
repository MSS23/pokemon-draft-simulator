import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The app before and after migration 069: dropped Pokemon keep their KOs, and private columns have their own reads. */
const { db } = vi.hoisted(() => ({ db: { tables: {} as Record<string, unknown>, errors: {} as Record<string, unknown>, rpc: {} as unknown } }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: () => ({ maybeSingle: async () => db.rpc }),
    from: (table: string) => {
      let rows = db.tables[table] ?? null
      const result = () => ({ data: db.errors[table] ? null : rows, error: db.errors[table] ?? null })
      const query: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'or', 'order', 'like', 'limit']) query[m] = () => query
      query.in = (column: string, values: unknown[]) => {
        if (Array.isArray(rows)) rows = rows.filter(r => !(column in r) || values.includes(r[column]))
        return query
      }
      query.single = query.maybeSingle = async () => result()
      query.then = (done: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result()).then(done, fail)
      return query
    },
  },
}))

import { getAutoDraft } from '@/lib/auto-draft'
import { LeagueService } from '@/lib/league-service'
import { mvpRows } from '@/lib/league-mvp'
import { LeagueStatsService } from '@/lib/league-stats-service'
import { readMyProfile } from '@/lib/my-profile'

const MISSING = { code: 'PGRST205', message: 'Could not find the table' }
const TEAM = '11111111-1111-4111-8111-111111111111'
const match = { id: 'm1', league_id: 'L', week_number: 1, status: 'completed', home_team_id: TEAM, away_team_id: 'B', winner_team_id: TEAM, notes: null, scheduled_date: null, completed_at: '2026-12-01' }

beforeEach(() => {
  db.errors = {}
  // Garchomp (old pick id g) was dropped by TEAM after 3 kills and 1 faint; Bulbasaur (b) is on B's roster.
  db.tables = {
    matches: [match], trades: [], teams: { id: TEAM, name: 'Team A' },
    leagues: { draft_id: 'd', settings: {} },
    picks: [{ id: 'b', team_id: 'B', pokemon_id: '1', pokemon_name: 'bulbasaur', cost: 1, teams: { name: 'Team B' } }],
    dropped_picks: [{ id: 'g', draft_id: 'd', team_id: TEAM, pokemon_id: '445', pokemon_name: 'garchomp', cost: 10, teams: { name: 'Team A' } }],
    match_pokemon_kos: [
      { match_id: 'm1', pick_id: null, team_id: TEAM, scorer_pick_id: null, dropped_scorer_pick_id: 'g', scorer_team_id: TEAM, ko_count: 2 },
      { match_id: 'm1', pick_id: null, dropped_pick_id: 'g', team_id: TEAM, scorer_pick_id: null, scorer_team_id: null, ko_count: 1 },
      { match_id: 'm1', pick_id: 'b', team_id: 'B', scorer_pick_id: null, dropped_scorer_pick_id: 'g', scorer_team_id: TEAM, ko_count: 1 },
    ],
    team_pokemon_status: [],
  }
})

describe('KOs of a Pokemon dropped in free agency', () => {
  it('count in the MVP table for the team it played for', async () => {
    const source = await LeagueService.getLeagueScoutingData('L')
    expect(mvpRows(source, [{ id: TEAM, name: 'Team A' }])).toMatchObject([{ pickId: 'g', name: 'garchomp', teamId: TEAM, kos: 3, deaths: 1 }])
  })

  it('count in opponent scouting, by name', async () => {
    const { legacy, picks } = await LeagueService.getTeamScoutingData(TEAM)
    expect(legacy.get('m1')?.[TEAM]).toEqual({ g: { k: 3, d: 1 } })
    expect(picks.get('g')).toEqual({ name: 'garchomp', pokemonId: '445' })
  })

  it('count in imported sheet totals too', async () => {
    db.tables.match_pokemon_kos = []
    db.tables.leagues = { draft_id: 'd', settings: { seriesTotals: { m1: { g: [4, 1] } } } }
    const { legacy } = await LeagueService.getLeagueScoutingData('L')
    expect(legacy.get('m1')).toEqual({ [TEAM]: { g: { k: 4, d: 1 } } })
  })

  it('count in kill leaders and season stats, marked as dropped', async () => {
    db.tables.team_pokemon_status = [{ dropped_pick_id: 'g', status: 'alive', matches_played: 2, matches_won: 1, picks: {}, teams: {} }]
    // The roster read joins picks, so it never returns a dropped row; the mock cannot join.
    const rows = (await LeagueStatsService.getLeaguePokemonStats('L')).filter(r => r.pickId)
    expect(rows.find(r => r.pickId === 'g')).toMatchObject({ pokemonName: 'garchomp', teamName: 'Team A', totalKOs: 3, totalDeaths: 1, matchesPlayed: 2, dropped: true })
    expect(rows.find(r => r.pickId === 'b')?.dropped).toBeUndefined()
  })

  it('stay with the team they were earned for in the team stats, and a failed read is never zero', async () => {
    db.tables.standings = { wins: 1, losses: 0, draws: 0 }
    const kos = db.tables.match_pokemon_kos as { scorer_team_id: string | null; team_id: string }[]
    // The mock does not filter by `eq`, so each read gets this team's rows only.
    db.tables.match_pokemon_kos = kos.filter(k => k.team_id === TEAM)
    expect(await LeagueStatsService.getAdvancedTeamStats(TEAM)).toMatchObject({ totalKOsTaken: 1 })
    db.errors.match_pokemon_kos = { code: '500', message: 'offline' }
    await expect(LeagueStatsService.getAdvancedTeamStats('not cached')).rejects.toThrow('KO totals')
  })

  it('before the migration nothing fails, and any other read error is not hidden', async () => {
    db.errors.dropped_picks = MISSING
    expect((await LeagueService.getLeagueScoutingData('L')).picks.has('g')).toBe(false)
    db.errors.dropped_picks = { code: '500', message: 'offline' }
    await expect(LeagueService.getLeagueScoutingData('L')).rejects.toThrow('offline')
  })
})

describe('getAutoDraft', () => {
  it('reads the private opt-in, and the old column only when the table is missing', async () => {
    db.tables.participants = { auto_draft: true }
    db.tables.auto_draft_opt_ins = []
    expect(await getAutoDraft('d', 'u')).toBe(false)
    db.tables.auto_draft_opt_ins = [{ participant_id: 'p' }]
    expect(await getAutoDraft('d', 'u')).toBe(true)
    db.errors.auto_draft_opt_ins = MISSING
    expect(await getAutoDraft('d', 'u')).toBe(true)
    db.errors.auto_draft_opt_ins = { code: '500', message: 'offline' }
    await expect(getAutoDraft('d', 'u')).rejects.toThrow('offline')
  })
})

describe('readMyProfile', () => {
  it('uses get_my_profile, and the table only when the function is missing', async () => {
    db.tables.user_profiles = { user_id: 'u', display_name: 'table' }
    db.rpc = { data: { user_id: 'u', display_name: 'rpc' }, error: null }
    expect((await readMyProfile('u')).data?.display_name).toBe('rpc')
    db.rpc = { data: null, error: { code: 'PGRST202', message: 'no function' } }
    expect((await readMyProfile('u')).data?.display_name).toBe('table')
    db.rpc = { data: null, error: { code: '500', message: 'offline' } }
    expect(await readMyProfile('u')).toMatchObject({ data: null, error: { message: 'offline' } })
  })
})
