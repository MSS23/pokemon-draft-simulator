import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[] | undefined>, selects: [] as string[], errors: {} as Record<string, unknown> }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      let ids: unknown[] | null = null
      const q: Record<string, unknown> = {}
      for (const m of ['eq', 'not', 'order', 'limit', 'gte', 'lte']) q[m] = () => q
      q.select = (columns?: string) => { if (table === 'match_pokemon_kos') db.selects.push(columns ?? ''); return q }
      q.in = (_: string, values: unknown[]) => { ids = values; return q }
      // As in the database: weekly_highlights_no_write refuses every client write, and nothing is stored.
      q.insert = () => { throw new Error('new row violates row-level security policy') }
      q.then = (done: (r: unknown) => unknown) => {
        if (db.errors[table]) return Promise.resolve({ data: null, error: db.errors[table] }).then(done)
        const rows = db.tables[table]
        return Promise.resolve(rows ? { data: rows.filter(r => !ids || ids.includes(r.id)), error: null } : { data: null, error: { code: 'PGRST205', message: 'no table' } }).then(done)
      }
      return q
    },
  },
}))

import { WeeklyHighlightsService } from '@/lib/weekly-highlights-service'

const mon = (id: string, team_id: string, pokemon_name: string) => ({ id, team_id, pokemon_id: '1', pokemon_name, cost: 1, teams: { name: `Team ${team_id}` } })
const read = () => WeeklyHighlightsService.getWeeklyHighlights('L1', 1)
const lines = async () => (await read()).filter(h => ['pokemon_milestone', 'tragic_death'].includes(h.type)).map(h => [h.description, h.pickId, h.teamId])

beforeEach(() => {
  db.selects = []
  db.errors = {}
  db.tables = {
    weekly_highlights: [],
    matches: [{ id: 'm1', home_team_id: 'A', away_team_id: 'B', home_score: 1, away_score: 0, winner_team_id: 'A', home_team: { id: 'A', name: 'A' }, away_team: { id: 'B', name: 'B' } }],
    picks: [mon('g', 'A', 'garchomp'), mon('b', 'B', 'bulbasaur')],
    match_pokemon_kos: [{ pick_id: 'b', scorer_pick_id: 'g', ko_count: 1, is_death: true }, { pick_id: null, scorer_pick_id: 'g', ko_count: 2, is_death: false }],
  }
})

it('names the KO leader and the fallen, without an ambiguous embed of picks, before migration 069', async () => {
  expect(await lines()).toEqual([
    ['Garchomp from Team A racks up 3 KOs this week', 'g', 'A'],
    ['RIP Bulbasaur from Team B - taken too soon', 'b', 'B'],
  ])
  // match_pokemon_kos has two keys to picks: an embed without a hint fails with PGRST201.
  expect(db.selects).toEqual(['*, matches!inner(league_id, week_number)'])
})

it('names a dropped Pokemon too, without linking a pick that is gone', async () => {
  db.tables.picks = []
  db.tables.dropped_picks = [mon('g', 'A', 'garchomp'), mon('b', 'B', 'bulbasaur')]
  db.tables.match_pokemon_kos = [{ pick_id: null, dropped_pick_id: 'b', scorer_pick_id: null, dropped_scorer_pick_id: 'g', ko_count: 3, is_death: true }]
  expect(await lines()).toEqual([
    ['Garchomp from Team A racks up 3 KOs this week', undefined, 'A'],
    ['RIP Bulbasaur from Team B - taken too soon', undefined, 'B'],
  ])
})

it('works match highlights out from the results on every read, and a failed read is an error', async () => {
  const types = async () => (await read()).filter(h => h.matchId).map(h => [h.type, h.matchId, h.teamId])
  expect(await types()).toEqual([])
  Object.assign(db.tables.matches![0], { home_score: 8, away_score: 0 })
  expect(await types()).toEqual([['dominant_win', 'm1', 'A'], ['high_scoring', 'm1', undefined], ['shutout', 'm1', 'A']])
  db.errors.match_pokemon_kos = { message: 'timeout' }
  await expect(read()).rejects.toThrow('timeout')
})
