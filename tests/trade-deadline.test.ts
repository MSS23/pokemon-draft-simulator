import { describe, expect, it } from 'vitest'
import {
  leagueTradeWindow,
  canTrade, formatTradeDeadline, getNextTradeDeadline, isWeeklyTradeWindowOpen, leagueTimeZone, tradeEffectCopy,
} from '@/lib/trade-deadline'

// Saturday 2026-12-26 23:30 UTC = Sunday 10:30 in Sydney, Saturday 18:30 in New York.
const satLateUtc = new Date('2026-12-26T23:30:00Z')

describe('weekly lock in the league time zone', () => {
  it('locks on the league zone Sunday, not the viewer clock', () => {
    expect(isWeeklyTradeWindowOpen(satLateUtc, 'UTC')).toBe(true)
    expect(isWeeklyTradeWindowOpen(satLateUtc, 'Australia/Sydney')).toBe(false)
    expect(isWeeklyTradeWindowOpen(satLateUtc, 'America/New_York')).toBe(true)
    expect(isWeeklyTradeWindowOpen(new Date('2026-12-27T12:00:00Z'), 'UTC')).toBe(false)
  })

  it('finds the next Sunday midnight in the zone, across DST', () => {
    expect(getNextTradeDeadline(new Date('2026-12-23T12:00:00Z'), 'UTC').toISOString()).toBe('2026-12-27T00:00:00.000Z')
    expect(getNextTradeDeadline(new Date('2026-12-23T12:00:00Z'), 'America/New_York').toISOString()).toBe('2026-12-27T05:00:00.000Z')
    // London clocks go forward on Sunday 2027-03-28 at 01:00; midnight is still GMT.
    expect(getNextTradeDeadline(new Date('2027-03-24T12:00:00Z'), 'Europe/London').toISOString()).toBe('2027-03-28T00:00:00.000Z')
    // Sunday after the change: midnight is BST (23:00 UTC the day before).
    expect(getNextTradeDeadline(new Date('2027-03-31T12:00:00Z'), 'Europe/London').toISOString()).toBe('2027-04-03T23:00:00.000Z')
  })

  it('names the zone in the deadline copy', () => {
    expect(formatTradeDeadline(new Date('2026-12-23T12:00:00Z'), 'Europe/London')).toBe('Trades lock Sunday 00:00 (Europe/London). 4 days left.')
    expect(formatTradeDeadline(new Date('2026-12-26T12:00:00Z'), 'UTC')).toBe('Today is the last day to trade. Trades lock Sunday 00:00 (UTC).')
    expect(formatTradeDeadline(satLateUtc, 'Australia/Sydney')).toBe('Locked: Sunday is match day (Australia/Sydney). Trades reopen Monday.')
    expect(formatTradeDeadline(new Date('2026-12-23T12:00:00Z'), 'America/New_York')).toContain('(America/New York)')
  })

  it('canTrade uses the zone and keeps the commissioner override', () => {
    const base = { enableTrades: true, weeklyTradeDeadline: true, now: satLateUtc }
    expect(canTrade({ ...base, timeZone: 'UTC' }).allowed).toBe(true)
    expect(canTrade({ ...base, timeZone: 'Australia/Sydney' })).toMatchObject({ allowed: false })
    expect(canTrade({ ...base, timeZone: 'Australia/Sydney', isCommissioner: true, adminOverrideTradeDeadline: true }).allowed).toBe(true)
    expect(canTrade({ ...base, weeklyTradeDeadline: false, timeZone: 'Australia/Sydney' }).allowed).toBe(true)
  })
})

describe('leagueTimeZone', () => {
  it('prefers the league setting, then the draft night pause, then UTC', () => {
    expect(leagueTimeZone({ timeZone: 'Europe/Paris' }, { quietHours: { timeZone: 'Asia/Tokyo' } })).toBe('Europe/Paris')
    expect(leagueTimeZone({}, { quietHours: { start: '23:00', end: '08:00', timeZone: 'Asia/Tokyo' } })).toBe('Asia/Tokyo')
    expect(leagueTimeZone(null, null)).toBe('UTC')
    expect(leagueTimeZone({ timeZone: 'Not/AZone' }, {})).toBe('UTC')
  })
})

describe('leagueTradeWindow', () => {
  const sunday = new Date('2026-12-27T12:00:00Z'), monday = new Date('2026-12-28T12:00:00Z')
  const open = (settings: object, commissioner = false, now = sunday, draft: unknown = null) =>
    leagueTradeWindow({ settings, currentWeek: 3 }, draft, commissioner, now).allowed

  it('locks Sunday unless the league switched it off, and opens on Monday', () => {
    expect(open({})).toBe(false)
    expect(open({ weeklyTradeDeadline: false })).toBe(true)
    expect(open({}, false, monday)).toBe(true)
  })
  it('uses the league clock, not the viewer clock', () => {
    const late = new Date('2026-12-28T03:00:00Z') // still Sunday in New York
    expect(open({ timeZone: 'America/New_York' }, false, late)).toBe(false)
    expect(open({}, false, late, { quietHours: { timeZone: 'America/New_York' } })).toBe(false)
    expect(open({}, false, late)).toBe(true)
  })
  it('lets the commissioner through a lock only with the override, but always through a roster lock', () => {
    expect(open({}, true)).toBe(false)
    expect(open({ adminOverrideTradeDeadline: true }, true)).toBe(true)
    expect(open({ adminOverrideTradeDeadline: true })).toBe(false)
    expect(open({ rosterLocked: true }, false, monday)).toBe(false)
    expect(open({ rosterLocked: true }, true, monday)).toBe(true)
  })
  it('closes after the deadline week and when trades are off, for everyone', () => {
    expect(open({ tradeDeadlineWeek: 2 }, false, monday)).toBe(false)
    expect(open({ enableTrades: false, adminOverrideTradeDeadline: true }, true, monday)).toBe(false)
  })
})

describe('tradeEffectCopy', () => {
  it('says rosters change now, and that a future week only labels the offer', () => {
    expect(tradeEffectCopy({ week: 3, currentWeek: 3 })).toBe('Takes effect: now, once they accept.')
    expect(tradeEffectCopy({ week: 5, currentWeek: 3 })).toBe('Takes effect: now, once they accept. Week 5 only labels the offer.')
    expect(tradeEffectCopy({ week: 3, currentWeek: 3, requireApproval: true })).toBe('Takes effect: now, once they accept and the commissioner approves.')
    expect(tradeEffectCopy({ week: 3, currentWeek: 3, accepting: true })).toBe('Takes effect: now, when you accept.')
    expect(tradeEffectCopy({ week: 4, currentWeek: 3, accepting: true, requireApproval: true })).toBe('Takes effect: after the commissioner approves. Week 4 only labels the offer.')
  })
})
