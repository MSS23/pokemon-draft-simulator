import { describe, it, expect } from 'vitest'
import { unsafePicks } from '@/utils/budget-feasibility'
import {
  evaluateQueue,
  evaluateQueueItem,
  isQueued,
  moveQueueItem,
  queueEntryBadge,
  type QueueContext,
} from '@/lib/queue-validity'

const item = (id: string, pokemonId: string, cost: number, isAvailable = true) => ({ id, pokemonId, cost, isAvailable })

const base: QueueContext = { budgetRemaining: 50, rosterCosts: [10, 20], maxPokemonPerTeam: 6 }

describe('evaluateQueueItem', () => {
  it('accepts an affordable, undrafted item', () => {
    expect(evaluateQueueItem(item('a', '6', 10), base)).toEqual({ valid: true, drafted: false, issues: [] })
  })

  it('flags drafted items from isAvailable or draftedPokemonIds', () => {
    expect(evaluateQueueItem(item('a', '6', 10, false), base).drafted).toBe(true)
    const v = evaluateQueueItem(item('a', '6', 10), { ...base, draftedPokemonIds: ['6'] })
    expect(v).toMatchObject({ valid: false, drafted: true })
    expect(v.issues[0].message).toBe('Already drafted')
  })

  it('treats a form id as distinct from its base species when drafted', () => {
    // Charizard (6) drafted does not mark Mega Charizard Y (10035) drafted
    const v = evaluateQueueItem(item('a', '10035', 10), { ...base, draftedPokemonIds: ['6'] })
    expect(v.drafted).toBe(false)
  })

  it('flags items costing more than the budget left', () => {
    const v = evaluateQueueItem(item('a', '6', 60), base)
    expect(v.valid).toBe(false)
    expect(v.issues.map(i => i.code)).toContain('unaffordable')
    expect(v.issues[0].message).toBe('Costs 60 pts, you have 50')
  })

  it('flags a price-cap break against the current roster', () => {
    const ctx = { ...base, rosterCosts: [20, 22], priceCaps: [{ minCost: 20, maxCost: 25, maxCount: 2 }] }
    const v = evaluateQueueItem(item('a', '6', 21), ctx)
    expect(v.issues.find(i => i.code === 'price-cap')?.message).toBe('Price cap: max 2 at 20-25 pts (you have 2)')
    // outside the band: fine
    expect(evaluateQueueItem(item('b', '7', 19), ctx).valid).toBe(true)
  })

  it('supports open-ended caps (no maxCost)', () => {
    const ctx = { ...base, rosterCosts: [30], priceCaps: [{ minCost: 30, maxCount: 1 }] }
    expect(evaluateQueueItem(item('a', '6', 40), { ...ctx, budgetRemaining: 100 }).issues[0].code).toBe('price-cap')
  })

  it('flags picks that leave too little to fill the roster (min-cost reserve)', () => {
    // 2 on roster, max 6: after this pick 3 slots remain, reserve 3 * 5 = 15
    const ctx = { ...base, budgetRemaining: 30, minPokemonCost: 5 }
    expect(evaluateQueueItem(item('ok', '1', 15), ctx).valid).toBe(true)
    const v = evaluateQueueItem(item('bad', '2', 16), ctx)
    expect(v.issues).toEqual([{ code: 'reserve', message: 'Leaves 14 pts for 3 more slots (need 15)' }])
  })

  it('does not double-report reserve when already unaffordable', () => {
    const v = evaluateQueueItem(item('a', '6', 99), { ...base, minPokemonCost: 5 })
    expect(v.issues.map(i => i.code)).toEqual(['unaffordable'])
  })

  it('refuses a forme that leaves too few points because its cheaper sibling goes with it', () => {
    const pool = [{ id: 'base', cost: 1 }, { id: 'mega', cost: 9 }, { id: 'other', cost: 3 }]
    const ctx = (species: Record<string, string>, budgetRemaining = 10): QueueContext =>
      ({ budgetRemaining, rosterCosts: [], maxPokemonPerTeam: 2, minPokemonCost: 1, unsafeIds: unsafePicks(pool, species, budgetRemaining, 2) })
    const kin = { base: 'mon', mega: 'mon' }
    expect(evaluateQueueItem(item('a', 'mega', 9), ctx(kin)).issues).toEqual([{ code: 'reserve', message: 'Leaves too few points to fill your roster' }])
    expect(evaluateQueueItem(item('a', 'mega', 9), ctx({})).valid).toBe(true)
    expect(evaluateQueueItem(item('a', 'mega', 9), ctx(kin, 12)).valid).toBe(true)
    // The queue goes on to the next one.
    expect(evaluateQueue([item('a', 'mega', 9), item('b', 'other', 3)], ctx(kin)).firstValidId).toBe('b')
    // A roster nobody can fill any more holds nothing back.
    expect(unsafePicks(pool, kin, 10, 5).size).toBe(0)
  })

  it('flags a full roster', () => {
    const v = evaluateQueueItem(item('a', '6', 1), { budgetRemaining: 50, rosterCount: 6, maxPokemonPerTeam: 6 })
    expect(v.issues.map(i => i.code)).toContain('roster-full')
  })
})

describe('evaluateQueue', () => {
  it('finds the first valid item in queue order and sums costs', () => {
    const items = [
      item('drafted', '1', 10, false),
      item('pricey', '2', 80),
      item('good', '3', 12),
      item('good2', '4', 5),
    ]
    const r = evaluateQueue(items, base)
    expect(r.firstValidId).toBe('good')
    expect(r.totalCost).toBe(107)
    expect(r.openCost).toBe(97)
    expect(r.draftedIds).toEqual(['drafted'])
    expect(r.validCount).toBe(2)
  })

  it('returns null when nothing is valid', () => {
    expect(evaluateQueue([item('a', '1', 999)], base).firstValidId).toBeNull()
  })
})

describe('forms helpers', () => {
  it('badges Megas and other forms', () => {
    expect(queueEntryBadge('10035', 'charizard-mega-y')).toBe('Mega')
    expect(queueEntryBadge('10035', 'Mega Charizard Y')).toBe('Mega')
    expect(queueEntryBadge('10229', 'zoroark-hisui')).toBe('Form')
    expect(queueEntryBadge('6', 'charizard')).toBeNull()
    expect(queueEntryBadge('6', 'Meganium')).toBeNull()
  })

  it('de-dupes by entry id: species and its Mega are separate entries', () => {
    const queued = [{ pokemonId: '6' }]
    expect(isQueued(queued, '6')).toBe(true)
    expect(isQueued(queued, '10035')).toBe(false)
  })
})

describe('moveQueueItem', () => {
  const list = [{ id: 'a', priority: 1 }, { id: 'b', priority: 2 }, { id: 'c', priority: 3 }]
  it('moves to top and renumbers', () => {
    expect(moveQueueItem(list, 2, 0)).toEqual([
      { id: 'c', priority: 1 }, { id: 'a', priority: 2 }, { id: 'b', priority: 3 },
    ])
  })
  it('clamps targets and ignores bad indexes', () => {
    expect(moveQueueItem(list, 0, -5).map(i => i.id)).toEqual(['a', 'b', 'c'])
    expect(moveQueueItem(list, 9, 0)).toBe(list)
  })
})
