import { describe, it, expect } from 'vitest'
import {
  checkDraftFeasibility,
  customPoolCosts,
  rosterSizeFromSettings,
} from '@/lib/draft-feasibility'
import type { TierDefinition } from '@/types'

const repeat = (cost: number, n: number) => Array.from({ length: n }, () => cost)

describe('rosterSizeFromSettings', () => {
  it('matches the pick RPC COALESCE order', () => {
    expect(rosterSizeFromSettings({ maxPokemonPerTeam: 11, pokemonPerTeam: 6 })).toBe(11)
    expect(rosterSizeFromSettings({ pokemonPerTeam: 8 })).toBe(8)
    expect(rosterSizeFromSettings({})).toBe(6)
    expect(rosterSizeFromSettings(null)).toBe(6)
  })
})

describe('checkDraftFeasibility: points', () => {
  it('blocks the prod case: 100 points, 11 picks, cheapest Pokemon 15', () => {
    const r = checkDraftFeasibility({
      draftType: 'points', maxTeams: 4, rosterSize: 11, budgetPerTeam: 100, poolCosts: repeat(15, 60),
    })
    expect(r.ok).toBe(false)
    expect(r.minBudget).toBe(165)
    expect(r.issues).toEqual([{
      field: 'budget',
      message: 'Each team needs at least 165 points to draft 11 Pokemon (the 11 cheapest cost 165). Raise the budget to 165 or lower picks per team.',
    }])
  })

  it('accepts a budget exactly equal to the cheapest roster', () => {
    const r = checkDraftFeasibility({
      draftType: 'points', maxTeams: 4, rosterSize: 11, budgetPerTeam: 165, poolCosts: repeat(15, 44),
    })
    expect(r.ok).toBe(true)
  })

  it('rejects one point under the boundary', () => {
    const r = checkDraftFeasibility({
      draftType: 'points', maxTeams: 2, rosterSize: 6, budgetPerTeam: 20, poolCosts: [1, 2, 3, 4, 5, 6, 50, 50, 50, 50, 50, 50],
    })
    expect(r.minBudget).toBe(21)
    expect(r.ok).toBe(false)
  })

  it('counts 0-cost and negative-cost Pokemon as free', () => {
    const r = checkDraftFeasibility({
      draftType: 'points', maxTeams: 2, rosterSize: 6, budgetPerTeam: 10,
      poolCosts: [0, 0, -5, 0, 0, 10, 99, 99, 99, 99, 99, 99],
    })
    expect(r.minBudget).toBe(10)
    expect(r.ok).toBe(true)
  })

  it('blocks a pool smaller than teams x roster size', () => {
    const r = checkDraftFeasibility({
      draftType: 'points', maxTeams: 4, rosterSize: 11, budgetPerTeam: 1000, poolCosts: repeat(1, 43),
    })
    expect(r.ok).toBe(false)
    expect(r.issues).toHaveLength(1)
    expect(r.issues[0].field).toBe('pool')
    expect(r.issues[0].message).toMatch(/^This pool has 43 Pokemon, but 4 teams x 11 picks needs 44\+\./)
  })

  it('accepts a pool of exactly teams x roster size', () => {
    expect(checkDraftFeasibility({
      draftType: 'points', maxTeams: 4, rosterSize: 11, budgetPerTeam: 100, poolCosts: repeat(1, 44),
    }).ok).toBe(true)
  })

  it('defers shape errors (NaN teams) to the caller', () => {
    expect(checkDraftFeasibility({
      draftType: 'points', maxTeams: NaN, rosterSize: 6, budgetPerTeam: 100, poolCosts: [],
    }).ok).toBe(true)
  })
})

describe('checkDraftFeasibility: auction', () => {
  it('floors every lot at 1 point', () => {
    const r = checkDraftFeasibility({
      draftType: 'auction', maxTeams: 2, rosterSize: 6, budgetPerTeam: 5, poolCosts: repeat(0, 12),
    })
    expect(r.minBudget).toBe(6)
    expect(r.ok).toBe(false)
    expect(r.issues[0].message).toContain('to win 6 Pokemon')
    expect(checkDraftFeasibility({
      draftType: 'auction', maxTeams: 2, rosterSize: 6, budgetPerTeam: 6, poolCosts: repeat(0, 12),
    }).ok).toBe(true)
  })

  it('uses the server cost floor when above 1', () => {
    const r = checkDraftFeasibility({
      draftType: 'auction', maxTeams: 2, rosterSize: 3, budgetPerTeam: 29, poolCosts: [10, 10, 10, 20, 20, 20],
    })
    expect(r.minBudget).toBe(30)
    expect(r.ok).toBe(false)
  })

  it('still enforces pool size', () => {
    const r = checkDraftFeasibility({
      draftType: 'auction', maxTeams: 3, rosterSize: 4, budgetPerTeam: 500, poolCosts: repeat(1, 11),
    })
    expect(r.issues[0].field).toBe('pool')
  })
})

describe('checkDraftFeasibility: tiered', () => {
  const tiers: TierDefinition[] = [
    { name: 'S', label: 'S Tier', cost: 30, minCost: 20, color: '', slotsPerTeam: 1 },
    { name: 'A', label: 'A Tier', cost: 20, minCost: 10, color: '', slotsPerTeam: 2 },
    { name: 'C', label: 'C Tier', cost: 5, minCost: 0, color: '', slotsPerTeam: 3 },
  ]

  it('accepts exact per-tier counts and ignores budget', () => {
    const r = checkDraftFeasibility({
      draftType: 'tiered', maxTeams: 2, rosterSize: 6, budgetPerTeam: 0, tiers,
      poolCosts: [...repeat(25, 2), ...repeat(15, 4), ...repeat(1, 6)],
    })
    expect(r).toEqual({ ok: true, issues: [], warnings: [] })
  })

  it('warns (does not block) on a short tier', () => {
    const r = checkDraftFeasibility({
      draftType: 'tiered', maxTeams: 2, rosterSize: 6, budgetPerTeam: 0, tiers,
      poolCosts: [...repeat(25, 1), ...repeat(15, 4), ...repeat(1, 20)],
    })
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])
    expect(r.warnings).toEqual([{
      field: 'tiers',
      message: 'S Tier has 1 Pokemon but 2 teams x 1 slot need 2; some rosters may not fill. Adjust tier thresholds.',
    }])
  })

  it('blocks a short tier for custom pools (60 Pokemon all in one tier)', () => {
    const r = checkDraftFeasibility({
      draftType: 'tiered', maxTeams: 2, rosterSize: 6, budgetPerTeam: 0, tiers, customPool: true,
      poolCosts: [...repeat(25, 1), ...repeat(15, 4), ...repeat(1, 20)],
    })
    expect(r.ok).toBe(false)
    expect(r.warnings).toEqual([])
    expect(r.issues).toEqual([{
      field: 'tiers',
      message: 'S Tier has 1 Pokemon but 2 teams x 1 slot need 2; rosters cannot fill. Add Pokemon to this tier or lower its slots.',
    }])
  })

  it('does not block empty default tiers when the total pool is big enough', () => {
    const r = checkDraftFeasibility({
      draftType: 'tiered', maxTeams: 8, rosterSize: 6, budgetPerTeam: 0, tiers,
      poolCosts: repeat(1, 200), // every Pokemon lands in C Tier; S and A are empty
    })
    expect(r.ok).toBe(true)
    expect(r.warnings.map((w) => w.message.split(' has ')[0])).toEqual(['S Tier', 'A Tier'])
  })

  it('does not count Pokemon in 0-slot tiers or below every tier', () => {
    const zeroC = tiers.map((t) => (t.name === 'C' ? { ...t, slotsPerTeam: 0 } : t))
    const r = checkDraftFeasibility({
      draftType: 'tiered', maxTeams: 2, rosterSize: 3, budgetPerTeam: 0, tiers: zeroC,
      poolCosts: [...repeat(25, 2), ...repeat(15, 3), ...repeat(1, 50)],
    })
    expect(r.ok).toBe(false)
    expect(r.issues).toEqual([{ field: 'pool', message: 'This pool has 5 draftable Pokemon, but 2 teams x 3 picks needs 6+.' }])
    expect(r.warnings.map((w) => w.field)).toEqual(['tiers'])
  })

  it('blocks tier slots that cannot fill the roster', () => {
    const r = checkDraftFeasibility({
      draftType: 'tiered', maxTeams: 2, rosterSize: 8, budgetPerTeam: 0, tiers,
      poolCosts: [...repeat(25, 10), ...repeat(15, 10), ...repeat(1, 10)],
    })
    expect(r.issues[0]).toEqual({
      field: 'tiers',
      message: 'Tier slots add up to 6, but each team drafts 8 Pokemon. Add tier slots or lower picks per team.',
    })
  })
})

describe('customPoolCosts', () => {
  it('normalizes name keys and dedupes species keeping the lowest cost', () => {
    const costs = customPoolCosts({ Pikachu: 10, pikachu: 7, 'Mr. Mime': 3, 'mr mime': 4 })
    expect(costs.sort()).toEqual([3, 7])
  })

  it('drops names the resolver does not know and merges aliases', () => {
    const dex: Record<string, string> = { pikachu: '25', flabebe: '669', garchomp: '445' }
    const costs = customPoolCosts(
      { Pikachu: 5, 'Flabébé': 2, flabb: 1, Garchomp: 20, Urshifu: 30, 'Rotom-Wash': 12 },
      (key) => dex[key],
    )
    expect(costs.sort((a, b) => a - b)).toEqual([1, 5, 20])
  })

  it('keeps 0-cost entries', () => {
    expect(customPoolCosts({ magikarp: 0, feebas: 0 })).toEqual([0, 0])
  })
})
