import { describe, it, expect } from 'vitest'
import { teamIdForTurn, upcomingSnakeTurns, isMakeupTurn, formatTimeRemaining } from '@/utils/draft'
import { checkDraftFeasibility, priceCapError } from '@/lib/draft-feasibility'
import {
  DEFAULT_LEAGUE_RULES,
  LEAGUE_PRESETS,
  leagueRulesErrors,
  leagueRulesPayload,
  priceCapsFromRows,
} from '@/app/create-draft/league-rules'

const teams = [
  { id: 'a', draftOrder: 1, picks: [] as unknown[] },
  { id: 'b', draftOrder: 2, picks: [] as unknown[] },
  { id: 'c', draftOrder: 3, picks: [] as unknown[] },
]

describe('make-up turn order (mirrors get_current_team_id)', () => {
  it('uses the snake for regular turns and the queue afterwards', () => {
    // 3 teams x 2 picks = 6 regular turns.
    expect([1, 2, 3, 4, 5, 6].map((turn) => teamIdForTurn({ turn, teams, maxPicks: 2, makeupQueue: ['c', 'a'] })))
      .toEqual(['a', 'b', 'c', 'c', 'b', 'a'])
    expect(teamIdForTurn({ turn: 7, teams, maxPicks: 2, makeupQueue: ['c', 'a'] })).toBe('c')
    expect(teamIdForTurn({ turn: 8, teams, maxPicks: 2, makeupQueue: ['c', 'a'] })).toBe('a')
    expect(teamIdForTurn({ turn: 9, teams, maxPicks: 2, makeupQueue: ['c', 'a'] })).toBeNull()
    // Without a queue (default drafts) the snake continues as before.
    expect(teamIdForTurn({ turn: 7, teams, maxPicks: 2 })).toBe('a')
    expect(isMakeupTurn(7, 3, 2, 'wishlist_then_skip')).toBe(true)
    expect(isMakeupTurn(7, 3, 2, undefined)).toBe(false)
  })

  it('lists upcoming turns through the make-up queue', () => {
    // Turn 6 (team a) on the clock; skipped team c owes one pick (c has 1 of 2).
    const state = [
      { ...teams[0], picks: [1] },
      { ...teams[1], picks: [1, 2] },
      { ...teams[2], picks: [1] },
    ]
    const next = upcomingSnakeTurns(state, 6, 'a', 2, 3, ['c'])
    expect(next.map((n) => [n.team.id, n.pick])).toEqual([['c', 7]])
  })
})

describe('price caps', () => {
  const caps = [{ minCost: 20, maxCost: 20, maxCount: 1 }, { minCost: 15, maxCost: 19, maxCount: 2 }]
  it('explains why a pick is over a cap', () => {
    expect(priceCapError(20, [20], caps)).toBe('Price cap: teams can have at most 1 Pokemon at 20 pts, and you already have 1.')
    expect(priceCapError(20, [19], caps)).toBeNull()
    expect(priceCapError(16, [15, 19], caps)).toMatch(/at most 2 Pokemon at 15-19 pts/)
    expect(priceCapError(5, [20, 20], caps)).toBeNull()
    expect(priceCapError(5, [], undefined)).toBeNull()
  })

  it('feasibility uses the cheapest roster that respects the caps', () => {
    const base = { draftType: 'points' as const, maxTeams: 2, rosterSize: 3, budgetPerTeam: 100, poolCosts: [1, 1, 1, 5, 5, 5, 9, 9] }
    expect(checkDraftFeasibility(base).minBudget).toBe(3)
    const capped = checkDraftFeasibility({ ...base, priceCaps: [{ minCost: 1, maxCost: 1, maxCount: 1 }] })
    expect(capped).toMatchObject({ ok: true, minBudget: 11 })
    const blocked = checkDraftFeasibility({ ...base, priceCaps: [{ minCost: 0, maxCount: 2 }] })
    expect(blocked.ok).toBe(false)
    expect(blocked.issues[0].field).toBe('priceCaps')
  })
})

describe('create-draft league rules', () => {
  it('sends nothing by default', () => {
    expect(leagueRulesPayload(DEFAULT_LEAGUE_RULES, 60, false)).toEqual({})
  })

  it('never sends price caps (or skip rules) for an auction', () => {
    const rules = { ...DEFAULT_LEAGUE_RULES, timeoutAction: 'wishlist_then_skip' as const, priceCaps: [{ maxCount: '1', minCost: '20', maxCost: '' }] }
    expect(leagueRulesPayload(rules, 60, true)).toEqual({})
  })

  it('League of Rage preset: 4 h, night pause, skip + 2 h penalty', () => {
    const preset = LEAGUE_PRESETS.find((p) => p.id === 'league-of-rage')!
    expect(preset.settings).toMatchObject({ maxTeams: '14', draftType: 'points', timeLimit: '14400', pokemonPerTeam: '10', budgetPerTeam: '300' })
    const rules = { ...DEFAULT_LEAGUE_RULES, ...preset.leagueRules }
    expect(leagueRulesPayload(rules, 14400, false)).toEqual({
      quietHours: { start: '00:00', end: '08:00', timeZone: 'Europe/London' },
      timeoutAction: 'wishlist_then_skip',
      skipPenaltySeconds: 7200,
    })
  })

  it('price-cap rows: empty upper price means exactly that price; incomplete rows are dropped', () => {
    expect(priceCapsFromRows([
      { maxCount: '1', minCost: '20', maxCost: '' },
      { maxCount: '2', minCost: '15', maxCost: '19' },
      { maxCount: '', minCost: '5', maxCost: '' },
    ])).toEqual([{ minCost: 20, maxCost: 20, maxCount: 1 }, { minCost: 15, maxCost: 19, maxCount: 2 }])
  })

  it('flags an empty night window and inverted caps', () => {
    expect(leagueRulesErrors({ ...DEFAULT_LEAGUE_RULES, quietEnabled: true, quietStart: '08:00', quietEnd: '08:00' }, 60)).toHaveLength(1)
    expect(leagueRulesErrors({ ...DEFAULT_LEAGUE_RULES, priceCaps: [{ maxCount: '1', minCost: '10', maxCost: '5' }] }, 60)).toHaveLength(1)
  })

  it('formats multi-hour countdowns', () => {
    expect(formatTimeRemaining(14400)).toBe('4:00:00')
    expect(formatTimeRemaining(125)).toBe('2:05')
  })
})
