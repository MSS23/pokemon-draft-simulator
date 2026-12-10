import { describe, expect, it } from 'vitest'
import { applyPick, createMockDraft, createRng, currentSeat, isComplete, rngForTurn, type MockPokemon } from '@/lib/mock-draft/engine'
import { choosePick, scorePokemon } from '@/lib/mock-draft/bot-strategy'

const TYPES = ['fire', 'water', 'grass', 'electric', 'psychic', 'dragon', 'steel', 'fairy']

function randomPool(rng: () => number, size: number): MockPokemon[] {
  return Array.from({ length: size }, (_, i) => {
    const mega = rng() < 0.08
    return {
      id: String(mega ? 10000 + i : i + 1),
      name: mega ? `Mon${i}-Mega` : `Mon${i}`,
      types: [TYPES[Math.floor(rng() * TYPES.length)]],
      cost: [0, 4, 7, 10, 15, 20, 25, 30, 35, 50][Math.floor(rng() * 10)],
      bst: 250 + Math.floor(rng() * 450),
    }
  })
}

describe('mock draft bots', () => {
  it('200 seeded drafts all complete with full rosters, no overspend, no duplicates', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rng = createRng(seed)
      const teams = 4 + Math.floor(rng() * 9) // 4-12
      const rosterSize = 6 + Math.floor(rng() * 7) // 6-12
      const draftType = rng() < 0.75 ? 'points' : 'tiered'
      const pool = randomPool(rng, teams * rosterSize + 20 + Math.floor(rng() * 80))
      const budget = draftType === 'points' ? 80 + Math.floor(rng() * 250) : 0
      let s
      try {
        s = createMockDraft({ formatId: 'x', draftType, teams, rosterSize, budget, userSeat: 'random', seed }, pool)
      } catch {
        // Settings the setup screen rejects (budget too low, thin tiers); retry with a roomy budget.
        s = createMockDraft({ formatId: 'x', draftType: 'points', teams, rosterSize, budget: 5000, userSeat: 'random', seed }, pool)
      }
      const difficulty = seed % 2 ? 'easy' : 'normal'
      let guard = 0
      while (!isComplete(s)) {
        const seat = currentSeat(s)!
        const pick = choosePick(s, seat, rngForTurn(s), difficulty)
        expect(pick, `seed ${seed} turn ${s.currentTurn}`).not.toBeNull()
        s = applyPick(s, pick!.id)
        expect(++guard).toBeLessThanOrEqual(teams * rosterSize)
      }
      const ids = s.picks.map((p) => p.pokemonId)
      expect(new Set(ids).size).toBe(ids.length)
      for (const t of s.teams) {
        expect(t.picks).toHaveLength(rosterSize)
        expect(t.budgetRemaining).toBeGreaterThanOrEqual(0)
      }
    }
  // 1.4 s locally, but a busy CI runner passed the 5 s default and failed the build.
  }, 30_000)

  it('same seed gives the same draft', () => {
    const pool = randomPool(createRng(9), 80)
    const run = () => {
      let s = createMockDraft({ formatId: 'x', draftType: 'points', teams: 6, rosterSize: 6, budget: 300, userSeat: 0, seed: 7 }, pool)
      while (!isComplete(s)) s = applyPick(s, choosePick(s, currentSeat(s)!, rngForTurn(s))!.id)
      return s.picks.map((p) => p.pokemonId)
    }
    expect(run()).toEqual(run())
  })

  it('penalises a third same primary type and a second Mega', () => {
    const mon = (id: string, name: string, type: string): MockPokemon => ({ id, name, types: [type], cost: 10, bst: 500 })
    const fire = mon('1', 'Fire', 'fire')
    expect(scorePokemon(fire, [mon('2', 'A', 'fire')])).toBe(500)
    expect(scorePokemon(fire, [mon('2', 'A', 'fire'), mon('3', 'B', 'fire')])).toBeLessThan(500)
    const mega = mon('10', 'Venusaur-Mega', 'grass')
    expect(scorePokemon(mega, [])).toBe(500)
    expect(scorePokemon(mega, [mon('11', 'Charizard-Mega-Y', 'fire')])).toBeLessThan(500)
  })
})
