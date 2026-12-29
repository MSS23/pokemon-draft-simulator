import { describe, expect, it } from 'vitest'
import { countdown, needsReview, priceCapsError, readTradeReview, reviewState, rosterRules, tierError, tierOf, tradeImpact, type TradeSide } from '@/lib/trade-rules'

const side = (name: string, budgetRemaining: number | null, costs: number[], gives: number[]): TradeSide => ({
  name, budgetRemaining,
  roster: costs.map((cost, i) => ({ id: `${name}${i}`, cost })),
  gives: gives.map(i => `${name}${i}`),
})
const six = [10, 10, 10, 10, 10, 10]
const rules = { minRoster: 6, maxRoster: 7, usesBudget: true }

describe('tradeImpact', () => {
  it('reports both sides of a valid trade', () => {
    const r = tradeImpact(side('Ash', 5, [14, ...six.slice(1)], [0]), side('Gary', 5, six, [0]), rules)
    expect(r).toEqual({ valid: true, a: { budgetAfter: 9, rosterAfter: 6, errors: [] }, b: { budgetAfter: 1, rosterAfter: 6, errors: [] } })
  })

  it('names the side that goes over budget, whichever it is', () => {
    const dear = [16, ...six.slice(1)]
    const theirs = tradeImpact(side('Ash', 5, dear, [0]), side('Gary', 5, six, [0]), rules)
    expect(theirs.valid).toBe(false)
    expect(theirs.a.errors).toEqual([])
    expect(theirs.b.errors).toEqual(['Gary would be 1 point over budget.'])
    const mine = tradeImpact(side('Ash', 2, six, [0]), side('Gary', 5, dear, [0]), rules)
    expect(mine.a.errors).toEqual(['Ash would be 4 points over budget.'])
  })

  it('checks roster size on both sides', () => {
    const r = tradeImpact(side('Ash', 99, six, [0, 1, 2]), side('Gary', 99, six, [0]), rules)
    expect(r.a.errors).toEqual(['Ash would have 4 Pokémon. The minimum is 6.'])
    expect(r.b.errors).toEqual(['Gary would have 8 Pokémon. The limit is 7.'])
  })

  it('lets a short roster trade one for one, and skips points in tiered drafts', () => {
    expect(tradeImpact(side('Ash', 5, [10, 10], [0]), side('Gary', 5, six, [0]), rules).valid).toBe(true)
    const tiered = tradeImpact(side('Ash', 0, six, [0]), side('Gary', 0, [90, ...six.slice(1)], [0]), { ...rules, usesBudget: false })
    expect(tiered).toMatchObject({ valid: true, a: { budgetAfter: null } })
  })

  it('needs something from both sides, still on their rosters', () => {
    expect(tradeImpact(side('Ash', 5, six, [0]), side('Gary', 5, six, []), rules).valid).toBe(false)
    expect(tradeImpact(side('Ash', 5, six, [9]), side('Gary', 5, six, [0]), rules).a.errors.join(' ')).toContain('no longer has a Pokémon')
  })
})

it('rosterRules reads the draft size and bounds the minimum by it', () => {
  expect(rosterRules({ maxPokemonPerTeam: 10 })).toEqual({ minRoster: 6, maxRoster: 10, usesBudget: true })
  expect(rosterRules({ pokemonPerTeam: 4, scoringSystem: 'tiered' })).toEqual({ minRoster: 4, maxRoster: 4, usesBudget: false, tiers: [] })
  expect(rosterRules(null)).toEqual({ minRoster: 6, maxRoster: 6, usesBudget: true })
})

describe('price caps', () => {
  const rules = rosterRules({ priceCaps: [{ minCost: 20, maxCount: 1 }, { minCost: 5, maxCost: 5, maxCount: 0 }, null, { minCost: 1 }] })
  it('reads the draft settings and skips entries without a limit', () => {
    expect(rules.priceCaps).toEqual([{ minCost: 20, maxCount: 1 }, { minCost: 5, maxCost: 5, maxCount: 0 }])
    expect(rosterRules({ priceCaps: 'x' }).priceCaps).toBeUndefined()
    expect(rosterRules({ priceCaps: [{ minCost: 20, maxCost: null, maxCount: 1 }] }).priceCaps).toEqual([{ minCost: 20, maxCount: 1 }])
  })
  it('refuses a trade that breaks one on either side, but not like for like', () => {
    const star = [25, ...six.slice(1)]
    const r = tradeImpact(side('Ash', 99, star, [1]), side('Gary', 99, star, [0]), rules)
    expect(r.valid).toBe(false)
    expect(r.a.errors).toEqual(['Ash would have 2 Pokémon at 20+ pts. The limit is 1.'])
    expect(tradeImpact(side('Ash', 99, star, [0]), side('Gary', 99, star, [1]), rules).b.errors).toHaveLength(1)
    expect(tradeImpact(side('Ash', 99, star, [0]), side('Gary', 99, star, [0]), rules).valid).toBe(true)
  })
  it('a team already over a cap may still make other changes', () => {
    const over = [{ cost: 25 }, { cost: 25 }]
    expect(priceCapsError('You', over, [...over, { cost: 10 }], rules.priceCaps)).toBeNull()
    expect(priceCapsError('You', over, [...over, { cost: 5 }], rules.priceCaps)).toBe('You would have 1 Pokémon at 5 pts. The limit is 0.')
  })
})

describe('tiered drafts', () => {
  const tiers = [{ name: 'S', minCost: 20, slotsPerTeam: 1 }, { name: 'A', minCost: 10, slotsPerTeam: 2 }, { name: 'B', minCost: 0, slotsPerTeam: 6 }]
  const rules = rosterRules({ maxPokemonPerTeam: 6, scoringSystem: 'tiered', tierConfig: { tiers } })
  const side = (name: string, costs: number[], gives: number[]): TradeSide =>
    ({ name, budgetRemaining: 0, roster: costs.map((cost, i) => ({ id: `${name}${i}`, cost })), gives: gives.map(i => `${name}${i}`) })

  it('uses the recorded tier first, then the cost', () => {
    expect(tierOf({ cost: 25 }, tiers)?.name).toBe('S')
    expect(tierOf({ cost: 25, tierName: 'b' }, tiers)?.name).toBe('B')
    expect(tierOf({ cost: 12, tierName: 'gone' }, tiers)?.name).toBe('A')
  })
  it('refuses a trade that overfills a tier on either side, and never counts points', () => {
    const full = side('Mine', [20, 10, 1, 1, 1, 1], [2]), other = side('Rivals', [20, 10, 1, 1, 1, 1], [0])
    const r = tradeImpact(full, other, rules)
    expect(r.a.errors).toEqual(['Mine would have 2 Pokémon in tier S. The limit is 1.'])
    expect(r.b.errors).toEqual([])
    expect(r.a.budgetAfter).toBeNull()
    expect(tradeImpact(other, full, rules).b.errors).toHaveLength(1)
  })
  it('allows a swap inside one tier', () => {
    expect(tradeImpact(side('Mine', [20, 1, 1, 1, 1, 1], [0]), side('Rivals', [30, 1, 1, 1, 1, 1], [0]), rules).valid).toBe(true)
  })
  it('refuses an overfull tier only when it grows', () => {
    const over = [{ cost: 20 }, { cost: 22 }]
    expect(tierError('You', over, [...over, { cost: 1 }], tiers)).toBeNull()
    expect(tierError('You', over, [...over, { cost: 21 }], tiers)).toBe('You would have 3 Pokémon in tier S. The limit is 1.')
  })
})

describe('commissioner review', () => {
  const accepted = { status: 'accepted', responded_at: '2026-12-01T12:00:00Z', commissioner_approved: null }
  const at = (h: number) => Date.parse(accepted.responded_at) + h * 3_600_000

  it('goes straight through when there is no window', () => {
    const none = readTradeReview({})
    expect(needsReview(none)).toBe(false)
    expect(reviewState(accepted, none, at(0))).toEqual({ kind: 'due' })
  })

  it('counts the veto window down, then the trade is due', () => {
    const review = readTradeReview({ tradeVetoHours: 24 })
    expect(needsReview(review)).toBe(true)
    expect(reviewState(accepted, review, at(23))).toEqual({ kind: 'window', endsAt: at(24) })
    expect(reviewState(accepted, review, at(24))).toEqual({ kind: 'due' })
    expect(reviewState({ ...accepted, commissioner_approved: true }, review, at(1))).toEqual({ kind: 'due' })
    expect(reviewState({ ...accepted, status: 'rejected' }, review, at(1))).toBeNull()
  })

  it('waits for approval however long when the league requires it', () => {
    expect(reviewState(accepted, readTradeReview({ requireCommissionerApproval: true, tradeVetoHours: 12 }), at(500))).toEqual({ kind: 'approval' })
  })

  it('leaves a trade from before 066 to the commissioner when the cron would not complete it', () => {
    const settings = { tradeVetoHours: 24, tradeDeadlineWeek: 3 }
    const old = { ...accepted, veto_ends_at: null, proposed_by: 'a', responded_by: 'b' }
    const state = (trade: typeof old | Omit<typeof old, 'veto_ends_at'>, week: number) => reviewState(trade, readTradeReview(settings, week), at(48))?.kind
    expect(state(old, 3)).toBe('due')
    expect(state(old, 4)).toBe('approval') // late
    expect(state({ ...old, responded_by: 'a' }, 3)).toBe('approval') // nobody else accepted
    expect(state({ ...accepted, proposed_by: 'a', responded_by: 'b' }, 4)).toBe('due') // a database without the column
  })

  it('follows the deadline saved when the trade was accepted, whatever the league changed since', () => {
    const until = (h: number) => ({ ...accepted, proposed_by: 'a', responded_by: null, veto_ends_at: new Date(at(h)).toISOString() })
    for (const settings of [{}, { tradeVetoHours: 72 }, { requireCommissionerApproval: true }, { tradeDeadlineWeek: 1 }]) {
      const review = readTradeReview(settings, 4)
      expect(reviewState(until(12), review, at(11))).toEqual({ kind: 'window', endsAt: at(12) })
      expect(reviewState(until(12), review, at(13))).toEqual({ kind: 'due' })
      expect(reviewState({ ...accepted, veto_ends_at: 'infinity' }, review, at(500))).toEqual({ kind: 'approval' })
    }
  })

  it('ignores values it cannot use', () => {
    for (const tradeVetoHours of [-1, 1.5, 9999, '24', null]) expect(readTradeReview({ tradeVetoHours }).vetoHours).toBe(0)
  })

  it('formats what is left', () => {
    expect([0, 1, 60_000 * 61, 3_600_000 * 27].map(countdown)).toEqual(['0m', '1m', '1h 1m', '1d 3h'])
  })
})
