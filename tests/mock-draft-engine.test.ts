import { describe, expect, it } from 'vitest'
import {
  applyPick,
  createMockDraft,
  currentSeat,
  isComplete,
  legalPicks,
  minimumMockBudget,
  restoreMockDraft,
  type MockDraftConfig,
  type MockPokemon,
} from '@/lib/mock-draft/engine'

const TYPES = ['fire', 'water', 'grass', 'electric', 'psychic', 'dragon']

function makePool(size: number): MockPokemon[] {
  return Array.from({ length: size }, (_, i) => ({
    id: String(i + 1),
    name: `Mon${i + 1}`,
    types: [TYPES[i % TYPES.length]],
    cost: [4, 7, 10, 15, 20, 25, 30, 35, 50][i % 9],
    bst: 300 + (i % 9) * 40,
  }))
}

const base: MockDraftConfig = { formatId: 'vgc-reg-mc', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 0, seed: 1 }

describe('mock draft engine', () => {
  it('runs a snake order', () => {
    let s = createMockDraft(base, makePool(60))
    const seats: number[] = []
    for (let i = 0; i < 8; i++) {
      const seat = currentSeat(s)!
      seats.push(seat)
      const cheapest = [...legalPicks(s, seat)].sort((a, b) => a.cost - b.cost)[0]
      s = applyPick(s, cheapest.id)
    }
    expect(seats).toEqual([0, 1, 2, 3, 3, 2, 1, 0])
  })

  it('is deterministic for a seed, including a random seat', () => {
    const a = createMockDraft({ ...base, userSeat: 'random', seed: 42 }, makePool(60))
    const b = createMockDraft({ ...base, userSeat: 'random', seed: 42 }, makePool(60))
    expect(a.config.userSeat).toBe(b.config.userSeat)
    expect(a.teams.filter((t) => t.isUser)).toHaveLength(1)
  })

  it('rejects out-of-range settings and budgets that cannot fill', () => {
    expect(() => createMockDraft({ ...base, teams: 3 }, makePool(60))).toThrow(/Teams/)
    expect(() => createMockDraft({ ...base, rosterSize: 13 }, makePool(120))).toThrow(/Pokemon per team/)
    expect(() => createMockDraft({ ...base, teams: 12, rosterSize: 12 }, makePool(60))).toThrow(/pool has 60/)
    const min = minimumMockBudget(makePool(60), 4, 6)
    expect(() => createMockDraft({ ...base, budget: min - 1 }, makePool(60))).toThrow(new RegExp(`at least ${min}`))
  })

  it('never lets a pick break the cheapest fill, and drafts each id once', () => {
    let s = createMockDraft({ ...base, budget: 80 }, makePool(60))
    const seat = currentSeat(s)!
    const legal = legalPicks(s, seat)
    expect(legal.every((p) => p.cost <= 80)).toBe(true)
    expect(legal.some((p) => p.cost === 50)).toBe(false) // 50 leaves 30; worst-case reserve for 5 slots is 60
    s = applyPick(s, legal[0].id)
    expect(legalPicks(s, 1).some((p) => p.id === legal[0].id)).toBe(false)
    expect(() => applyPick(s, legal[0].id)).toThrow()
  })

  it('Megas and forms are separate ids, each draftable once', () => {
    const pool = [
      ...makePool(40),
      { id: '10034', name: 'Charizard-Mega-X', types: ['fire'], cost: 30, bst: 634 },
      { id: '10035', name: 'Charizard-Mega-Y', types: ['fire'], cost: 30, bst: 634 },
    ]
    let s = createMockDraft({ ...base, budget: 200 }, pool)
    s = applyPick(s, '10034')
    expect(legalPicks(s, 1).map((p) => p.id)).toContain('10035')
    expect(legalPicks(s, 1).map((p) => p.id)).not.toContain('10034')
  })

  it('tiered drafts respect per-tier slots and complete', () => {
    let s = createMockDraft({ ...base, draftType: 'tiered', budget: 0 }, makePool(80))
    expect(s.tiers!.reduce((n, t) => n + t.slotsPerTeam, 0)).toBe(6)
    while (!isComplete(s)) {
      const seat = currentSeat(s)!
      const legal = legalPicks(s, seat)
      expect(legal.length).toBeGreaterThan(0)
      s = applyPick(s, legal[legal.length - 1].id)
    }
    expect(s.teams.every((t) => t.picks.length === 6)).toBe(true)
    expect(currentSeat(s)).toBeNull()
  })

  it('restores a saved mock by replaying its picks', () => {
    let s = createMockDraft({ ...base, userSeat: 2 }, makePool(60))
    for (let i = 0; i < 5; i++) s = applyPick(s, legalPicks(s, currentSeat(s)!)[0].id)
    // Missing optional config fields come back as their defaults
    const expected = { ...s, config: { ...s.config, difficulty: 'normal', timerSeconds: 0 } }
    expect(restoreMockDraft(JSON.parse(JSON.stringify(s)))).toEqual(expected)
    // Corrupt derived fields are rebuilt from config + picks, not trusted
    const rebuilt = restoreMockDraft({ ...JSON.parse(JSON.stringify(s)), teams: [null], currentTurn: 99 })
    expect(rebuilt).toEqual(expected)
  })

  it('rejects malformed saves', () => {
    const s = JSON.parse(JSON.stringify(applyPick(createMockDraft(base, makePool(60)), '1')))
    expect(restoreMockDraft(null)).toBeNull()
    expect(restoreMockDraft({ version: 0 })).toBeNull()
    expect(restoreMockDraft({ ...s, config: undefined })).toBeNull()
    expect(restoreMockDraft({ ...s, config: { ...s.config, userSeat: 9 } })).toBeNull()
    expect(restoreMockDraft({ ...s, config: { ...s.config, userSeat: 'random' } })).toBeNull()
    expect(restoreMockDraft({ ...s, config: { ...s.config, teams: 40 } })).toBeNull()
    expect(restoreMockDraft({ ...s, pool: [null, ...s.pool] })).toBeNull()
    expect(restoreMockDraft({ ...s, picks: [{}] })).toBeNull()
    expect(restoreMockDraft({ ...s, picks: [...s.picks, { pokemonId: '1' }] })).toBeNull() // duplicate pick
    expect(restoreMockDraft({ ...s, picks: [{ pokemonId: 'nope' }] })).toBeNull()
  })
})
