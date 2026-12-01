import { describe, it, expect } from 'vitest'
import {
  effectiveElapsedSeconds,
  turnDeadline,
  quietStatus,
  remainingTurnSeconds,
  normalizeQuietHours,
  parseDraftClockSettings,
  turnTimeLimit,
  formatClock,
  turnElapsedSeconds,
  turnDeadlineWithClock,
  type QuietHours,
} from '@/lib/draft-clock'

const LONDON: QuietHours = { start: '00:00', end: '08:00', timeZone: 'Europe/London' }
const H = 3600

describe('draft-clock: no quiet hours', () => {
  it('counts wall time', () => {
    expect(effectiveElapsedSeconds('2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z')).toBe(1800)
    expect(turnDeadline('2026-12-01T10:00:00Z', 4 * H)?.toISOString()).toBe('2026-12-01T14:00:00.000Z')
    expect(remainingTurnSeconds('2026-12-01T10:00:00Z', 60, '2026-12-01T10:00:30.400Z')).toBe(30)
  })

  it('is never negative and handles no limit', () => {
    expect(effectiveElapsedSeconds('2026-12-01T10:00:00Z', '2026-12-01T09:00:00Z')).toBe(0)
    expect(turnDeadline('2026-12-01T10:00:00Z', 0)).toBeNull()
    expect(remainingTurnSeconds('2026-12-01T10:00:00Z', 0, '2026-12-01T10:00:00Z')).toBe(0)
  })
})

describe('draft-clock: quiet hours 00:00-08:00 Europe/London', () => {
  it('pauses overnight in winter (GMT)', () => {
    // 22:00 start, 4 h limit: 2 h before midnight, then 2 h after 08:00.
    const start = '2026-12-05T22:00:00Z'
    expect(turnDeadline(start, 4 * H, LONDON)?.toISOString()).toBe('2026-12-06T10:00:00.000Z')
    expect(effectiveElapsedSeconds(start, '2026-12-06T07:59:00Z', LONDON)).toBe(2 * H)
    expect(effectiveElapsedSeconds(start, '2026-12-06T09:00:00Z', LONDON)).toBe(3 * H)
  })

  it('uses BST in summer (window is 23:00-07:00 UTC)', () => {
    const start = '2026-07-01T21:00:00Z' // 22:00 BST
    // 2 h of play (22:00-00:00 BST), then resumes 08:00 BST = 07:00Z.
    expect(turnDeadline(start, 3 * H, LONDON)?.toISOString()).toBe('2026-07-02T08:00:00.000Z')
  })

  it('handles the spring-forward night (7 h window) and fall-back night (9 h window)', () => {
    // 2026-03-29: clocks go 01:00 GMT -> 02:00 BST. 00:00 GMT to 08:00 BST = 07:00Z: 7 h quiet.
    expect(effectiveElapsedSeconds('2026-03-28T23:00:00Z', '2026-03-29T08:00:00Z', LONDON)).toBe(2 * H)
    // 2026-10-25: clocks go 02:00 BST -> 01:00 GMT. 00:00 BST (23:00Z) to 08:00 GMT: 9 h quiet.
    expect(effectiveElapsedSeconds('2026-10-24T22:00:00Z', '2026-10-25T09:00:00Z', LONDON)).toBe(2 * H)
  })

  it('spans several nights', () => {
    // 24 h of active time with 16 h/day active: starts 08:00 Mon, ends 16:00 Tue.
    const start = '2026-12-07T08:00:00Z'
    expect(turnDeadline(start, 24 * H, LONDON)?.toISOString()).toBe('2026-12-08T16:00:00.000Z')
    expect(effectiveElapsedSeconds(start, '2026-12-10T08:00:00Z', LONDON)).toBe(48 * H)
  })

  it('starting inside the window waits for it to end', () => {
    const start = '2026-12-06T03:00:00Z'
    expect(turnDeadline(start, H, LONDON)?.toISOString()).toBe('2026-12-06T09:00:00.000Z')
    expect(remainingTurnSeconds(start, H, '2026-12-06T07:00:00Z', LONDON)).toBe(H)
  })

  it('reports quiet status and when it resumes', () => {
    expect(quietStatus('2026-12-06T03:00:00Z', LONDON)).toEqual({ isQuiet: true, resumesAt: new Date('2026-12-06T08:00:00Z') })
    expect(quietStatus('2026-12-06T12:00:00Z', LONDON)).toEqual({ isQuiet: false, resumesAt: null })
  })
})

describe('draft-clock: window crossing midnight', () => {
  const NIGHT: QuietHours = { start: '22:00', end: '07:00', timeZone: 'America/New_York' }
  it('excludes 22:00-07:00 local', () => {
    // EST = UTC-5: 22:00 local = 03:00Z next day, 07:00 local = 12:00Z.
    const start = '2026-12-01T01:00:00Z' // 20:00 EST
    expect(turnDeadline(start, 3 * H, NIGHT)?.toISOString()).toBe('2026-12-01T13:00:00.000Z')
    expect(quietStatus('2026-12-01T05:00:00Z', NIGHT).isQuiet).toBe(true)
    expect(quietStatus('2026-12-01T05:00:00Z', NIGHT).resumesAt?.toISOString()).toBe('2026-12-01T12:00:00.000Z')
  })

  it('agrees: elapsed at the deadline equals the limit', () => {
    const start = '2026-11-01T02:30:00Z'
    const deadline = turnDeadline(start, 10 * H, NIGHT)!
    expect(effectiveElapsedSeconds(start, deadline, NIGHT)).toBe(10 * H)
  })
})

describe('draft-clock: settings', () => {
  it('validates quiet hours', () => {
    expect(normalizeQuietHours({ start: '00:00', end: '08:00', timeZone: 'Europe/London' })).toEqual(LONDON)
    expect(normalizeQuietHours({ start: '08:00', end: '08:00', timeZone: 'Europe/London' })).toBeNull()
    expect(normalizeQuietHours({ start: '24:00', end: '08:00', timeZone: 'Europe/London' })).toBeNull()
    expect(normalizeQuietHours({ start: '00:00', end: '08:00', timeZone: 'Mars/Base' })).toBeNull()
  })

  it('defaults keep today\'s behaviour', () => {
    expect(parseDraftClockSettings({ timeLimit: 60 })).toEqual({ timeLimit: 60, quietHours: null, skipPenaltySeconds: 0, timeoutAction: 'autopick' })
    expect(parseDraftClockSettings(null).timeLimit).toBe(0)
  })

  it('applies the skip penalty only to a pending team with a limit', () => {
    const clock = { timeLimit: 4 * H, skipPenaltySeconds: 2 * H }
    expect(turnTimeLimit(clock, false)).toBe(4 * H)
    expect(turnTimeLimit(clock, true)).toBe(2 * H)
    expect(turnTimeLimit({ timeLimit: 0, skipPenaltySeconds: 2 * H }, true)).toBe(0)
    expect(turnTimeLimit({ timeLimit: 60, skipPenaltySeconds: 0 }, true)).toBe(60)
  })

  it('formats long clocks', () => {
    expect(formatClock(45)).toBe('0:45')
    expect(formatClock(14399)).toBe('3:59:59')
  })
})

describe('draft-clock: DST gap and overlap disambiguation', () => {
  it('a window boundary inside the skipped hour resolves after the jump', () => {
    // London 2026-03-29: 01:00-02:00 local does not exist. 01:30 -> 02:30 BST = 01:30Z.
    const q: QuietHours = { start: '01:30', end: '08:00', timeZone: 'Europe/London' }
    expect(quietStatus('2026-03-29T01:29:00Z', q).isQuiet).toBe(false)
    expect(quietStatus('2026-03-29T01:30:00Z', q)).toEqual({ isQuiet: true, resumesAt: new Date('2026-03-29T07:00:00Z') })
    // 00:00Z-08:00Z minus the 01:30Z-07:00Z window = 2.5 h.
    expect(effectiveElapsedSeconds('2026-03-29T00:00:00Z', '2026-03-29T08:00:00Z', q)).toBe(2.5 * H)
    // End inside the gap too: 00:00 GMT to 01:30 (-> 01:30Z) = 1.5 h window.
    const endInGap: QuietHours = { start: '00:00', end: '01:30', timeZone: 'Europe/London' }
    expect(effectiveElapsedSeconds('2026-03-28T23:00:00Z', '2026-03-29T03:00:00Z', endInGap)).toBe(2.5 * H)
  })

  it('a window boundary inside the repeated hour uses the first occurrence', () => {
    // London 2026-10-25: 01:00-02:00 local happens twice. 01:30 -> first = 01:30 BST = 00:30Z.
    const q: QuietHours = { start: '01:30', end: '08:00', timeZone: 'Europe/London' }
    expect(quietStatus('2026-10-25T00:29:00Z', q).isQuiet).toBe(false)
    expect(quietStatus('2026-10-25T00:30:00Z', q)).toEqual({ isQuiet: true, resumesAt: new Date('2026-10-25T08:00:00Z') })
    // 23:00Z-09:00Z minus 00:30Z-08:00Z = 2.5 h.
    expect(effectiveElapsedSeconds('2026-10-24T23:00:00Z', '2026-10-25T09:00:00Z', q)).toBe(2.5 * H)
    const endInOverlap: QuietHours = { start: '00:00', end: '01:30', timeZone: 'Europe/London' }
    // 00:00 BST = 23:00Z to first 01:30 = 00:30Z: 1.5 h window.
    expect(quietStatus('2026-10-25T00:29:00Z', endInOverlap).resumesAt?.toISOString()).toBe('2026-10-25T00:30:00.000Z')
  })
})

describe('draft-clock: manual pause segments (settings.turnClockSegments)', () => {
  // 4 h turn from 22:00 GMT: 2 h ran before midnight, 2 h left at 08:00.
  const start = '2026-12-05T22:00:00Z'
  const segments = [{ start, end: '2026-12-06T08:00:00Z' }]

  it('resume at noon keeps the 2 h left (not 4 h)', () => {
    const clock = { turnClockSegments: segments, turnResumedAt: '2026-12-06T12:00:00Z' }
    expect(turnElapsedSeconds(start, '2026-12-06T12:00:00Z', LONDON, clock)).toBe(2 * H)
    expect(remainingTurnSeconds(start, 4 * H, '2026-12-06T13:00:00Z', LONDON, clock)).toBe(H)
    expect(turnDeadlineWithClock(start, 4 * H, LONDON, clock)?.toISOString()).toBe('2026-12-06T14:00:00.000Z')
  })

  it('freezes while paused and works with penalty limits', () => {
    const paused = { turnPausedAt: '2026-12-06T09:00:00Z' }
    expect(turnElapsedSeconds(start, '2026-12-06T20:00:00Z', LONDON, paused)).toBe(3 * H)
    expect(remainingTurnSeconds(start, 2 * H, '2026-12-06T20:00:00Z', LONDON, paused)).toBe(0)
    expect(turnDeadlineWithClock(start, 4 * H, LONDON, paused)).toBeNull()
  })

  it('without clock state matches plain effective elapsed', () => {
    expect(turnElapsedSeconds(start, '2026-12-06T09:00:00Z', LONDON, null)).toBe(effectiveElapsedSeconds(start, '2026-12-06T09:00:00Z', LONDON))
  })
})
