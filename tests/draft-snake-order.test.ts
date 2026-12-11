import { describe, it, expect } from 'vitest'
import { snakeOrderForTurn, upcomingSnakeTurns, getNextTeamTurn, isDraftComplete, generateSnakeDraftOrder, isDraftLive } from '@/utils/draft'
import type { Draft, Team } from '@/types'

describe('snakeOrderForTurn', () => {
  it('matches generateSnakeDraftOrder inside the normal rounds', () => {
    const teams = [1, 2, 3].map(n => ({ draftOrder: n }) as Team)
    const order = generateSnakeDraftOrder(teams, 4)
    order.forEach((expected, i) => expect(snakeOrderForTurn(i + 1, 3)).toBe(expected))
  })

  it('keeps going past teams x rounds (make-up turns)', () => {
    // 3 teams: 1 2 3 | 3 2 1 | 1 2 3 ...
    expect([7, 8, 9, 10].map(t => snakeOrderForTurn(t, 3))).toEqual([1, 2, 3, 3])
  })

  it('returns null for invalid input', () => {
    expect(snakeOrderForTurn(0, 3)).toBeNull()
    expect(snakeOrderForTurn(1, 0)).toBeNull()
  })

  it('getNextTeamTurn is unbounded too', () => {
    expect(getNextTeamTurn([1, 2, 2, 1], 4)).toBe(1)
  })
})

describe('upcomingSnakeTurns', () => {
  const t = (id: string, draftOrder: number, picks: number) => ({ id, draftOrder, picks: Array(picks).fill('x') })

  it('lists the next raw snake turns while everyone has slots', () => {
    const teams = [t('a', 1, 0), t('b', 2, 0), t('c', 3, 0)]
    expect(upcomingSnakeTurns(teams, 1, 'a', 6, 3).map(x => [x.team.id, x.pick])).toEqual([['b', 2], ['c', 3], ['c', 4]])
  })

  it('skips teams whose roster is full', () => {
    // b is full (turn 2 skipped); c has one slot left, a uses its last one now.
    const teams = [t('a', 1, 1), t('b', 2, 2), t('c', 3, 1)]
    expect(upcomingSnakeTurns(teams, 1, 'a', 2, 3).map(x => [x.team.id, x.pick])).toEqual([['c', 3]])
  })

  it('stops when no picks remain (final pick on the clock)', () => {
    const teams = [t('a', 1, 2), t('b', 2, 1)]
    expect(upcomingSnakeTurns(teams, 4, 'b', 2, 3)).toEqual([])
  })
})

describe('isDraftComplete (snake)', () => {
  const draft = (status: Draft['status'], currentTurn: number) =>
    ({ format: 'snake', status, currentTurn, settings: {} }) as unknown as Draft

  it('follows draft.status, not the turn count', () => {
    expect(isDraftComplete(draft('active', 99), [], [1, 2, 2, 1])).toBe(false)
    expect(isDraftComplete(draft('completed', 3), [], [1, 2, 2, 1])).toBe(true)
  })
})

describe('isDraftLive', () => {
  const now = Date.parse('2026-12-11T12:00:00Z')
  it('is live only when active with activity in the last 24 hours', () => {
    expect(isDraftLive('active', '2026-12-11T11:00:00Z', now)).toBe(true)
    expect(isDraftLive('active', '2026-12-10T11:59:00Z', now)).toBe(false)
    expect(isDraftLive('active', null, now)).toBe(false)
    expect(isDraftLive('setup', '2026-12-11T11:00:00Z', now)).toBe(false)
  })
})
