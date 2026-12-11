import { describe, it, expect } from 'vitest'
import { recapRoundLabel } from '@/components/draft/DraftResults'

describe('recapRoundLabel (regression: make-up pick shown as "Round 7" of a 6-round draft)', () => {
  it('labels regular rounds by number', () => {
    expect(recapRoundLabel(1, 6)).toBe('Round 1')
    expect(recapRoundLabel(6, 6)).toBe('Round 6')
  })
  it('labels picks after the last regular round as extra picks', () => {
    expect(recapRoundLabel(7, 6)).toBe('Extra picks')
  })
  it('keeps the number when roster sizes are unknown', () => {
    expect(recapRoundLabel(3, 0)).toBe('Round 3')
  })
})
