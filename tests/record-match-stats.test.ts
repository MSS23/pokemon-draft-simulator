import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ kos: [] as Record<string, unknown>[], games: [] as Record<string, unknown>[], failInsert: false, id: 0 }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/supabase', () => {
  const ok = { error: null }
  return { supabase: { from: (table: string) => table === 'match_games' ? {
    select: () => ({ eq: () => ({ order: async () => ({ data: db.games, error: null }) }) }),
    upsert: async (rows: Row[]) => { db.games = [...db.games.filter(g => !rows.some(r => r.game_number === g.game_number)), ...rows]; return ok },
    delete: () => ({ eq: () => ({ not: async (_: string, __: string, list: string) => {
      db.games = db.games.filter(g => list.slice(1, -1).split(',').includes(String(g.game_number))); return ok
    } }) }),
  } : {
    select: () => ({ eq: async () => ({ data: [...db.kos], error: null }) }),
    insert: async (rows: Row[]) => {
      if (db.failInsert) return { error: { message: 'timeout' } }
      db.kos.push(...rows.map(r => ({ ...r, id: ++db.id }))); return ok
    },
    delete: () => ({ in: async (_: string, ids: unknown[]) => { db.kos = db.kos.filter(k => !ids.includes(k.id)); return ok } }),
  } } }
})

import { MatchKOService } from '@/lib/match-ko-service'

const stats = vi.spyOn(MatchKOService, 'updatePokemonMatchStats').mockResolvedValue(undefined)
const line = (pickId: string, koCount: number, faintedCount: number) => ({ pickId, koCount, faintedCount })
const save = (gameKOs: Record<number, { home: ReturnType<typeof line>[]; away: ReturnType<typeof line>[] }>, games = 1) => MatchKOService.recordMatchStats({
  matchId: 'm1', homeTeamId: 'A', awayTeamId: 'B', winnerTeamId: 'A', gameKOs,
  games: Array.from({ length: games }, (_, i) => ({ gameNumber: i + 1, winnerTeamId: 'A' })) as never,
  picks: [{ id: 's1', teamId: 'A', pokemonId: '445', pokemonName: 'garchomp' }, { id: 'v1', teamId: 'B', pokemonId: '25', pokemonName: 'pikachu' }] as never,
})
const full = { 1: { home: [line('s1', 1, 0)], away: [line('v1', 0, 1), line('species:Ditto', 0, 1)] } }
beforeEach(() => { db.kos = []; db.games = []; db.failInsert = false; stats.mockClear() })

it('saves kills for the scorer and faints for the victim, and leaves out a Pokemon of no roster', async () => {
  await save(full)
  expect(db.kos).toMatchObject([
    { scorer_pick_id: 's1', scorer_team_id: 'A', pick_id: null, team_id: 'A', pokemon_name: 'garchomp', ko_count: 1 },
    { scorer_pick_id: null, pick_id: 'v1', team_id: 'B', pokemon_id: '25', ko_count: 1, is_death: false },
  ])
})

it('a second save replaces the first: KOs, games and match counts are not added twice', async () => {
  await save(full, 2)
  await save(full)
  expect(db.kos).toHaveLength(2)
  expect(db.games.map(g => g.game_number)).toEqual([1])
  expect(stats).toHaveBeenCalledTimes(2) // once per Pokemon
  await save({ 1: { home: [], away: [] } })
  expect(db.kos).toEqual([]) // corrected to a forfeit
})

it('a failed save keeps the KOs that were there', async () => {
  await save(full)
  const before = [...db.kos]
  db.failInsert = true
  await expect(save(full)).rejects.toThrow('timeout')
  expect(db.kos).toEqual(before)
})
