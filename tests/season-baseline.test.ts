import { describe, it, expect } from 'vitest'
import { mergeSeriesTotals } from '../src/lib/season-baseline'

describe('imported season totals', () => {
  it('counts each series once and keeps app entries when a series has its own tracking', () => {
    const kills = new Map([['a', 3]])
    const deaths = new Map<string, number>()
    mergeSeriesTotals({ seriesTotals: { first: { a: [6,2] }, second: { a: [3,1] }, other: { a: [99,99] } } },
      ['first','second'], new Set(['second']), kills, deaths)
    expect(kills.get('a')).toBe(9)
    expect(deaths.get('a')).toBe(2)
  })
  it('ignores incomplete and negative counts', () => {
    const kills = new Map<string, number>()
    mergeSeriesTotals({ seriesTotals: { first: { a: [-1,2], b: [2] } } }, ['first'], new Set(), kills, new Map())
    expect(kills.size).toBe(0)
  })
})
