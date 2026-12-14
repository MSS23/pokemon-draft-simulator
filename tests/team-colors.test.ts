import { describe, it, expect } from 'vitest'
import { TEAM_COLORS, contrastRatio, readableTextColor } from '@/utils/team-colors'

describe('readableTextColor', () => {
  it('knows the WCAG ratio of black on white', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
  })

  it('gives every team colour initials at 4:1 or better (white alone fell to 2.15:1)', () => {
    for (const c of TEAM_COLORS) {
      expect(contrastRatio(c.hex, readableTextColor(c.hex)), c.hex).toBeGreaterThanOrEqual(4)
    }
  })

  it('uses dark text on amber, where white is 2.15:1', () => {
    expect(readableTextColor('#f59e0b')).toBe('#111827')
    expect(readableTextColor('#1e3a8a')).toBe('#ffffff')
  })
})
