import { describe, expect, it } from 'vitest'
import { canDrop, claimBudget, claimNote, lastWaiverRun, nextWaiverRun, pendingBudget, readClaimNote, readWaiverRun, waiverOrderRule } from '@/lib/waiver-rules'

it('waiverOrderRule describes the tiebreak this league uses', () => {
  expect(waiverOrderRule('ko_diff')).toMatch(/fewest league points first.*KO difference and fewer wins/)
  expect(waiverOrderRule('ko_diff')).not.toMatch(/head-to-head/)
  expect(waiverOrderRule('record_game_diff_h2h')).toMatch(/worst record first.*game difference.*head-to-head.*KO difference.*by name, Z to A/)
  expect(waiverOrderRule('ko_diff')).toMatch(/reverse of their order in the table/)
})

describe('weekly run', () => {
  const run = { weekly: true, day: 3, time: '09:00' }
  it('finds the runs either side of now on the league clock', () => {
    const now = new Date('2026-12-29T12:00:00Z') // Tuesday
    expect(nextWaiverRun(run, 'America/New_York', now).toISOString()).toBe('2026-12-30T14:00:00.000Z')
    expect(lastWaiverRun(run, 'America/New_York', now).toISOString()).toBe('2026-12-23T14:00:00.000Z')
  })

  it('at the run time itself, that run is the last one', () => {
    const now = new Date('2026-12-30T09:00:00Z')
    expect(lastWaiverRun(run, 'UTC', now)).toEqual(now)
    expect(nextWaiverRun(run, 'UTC', now).toISOString()).toBe('2027-01-06T09:00:00.000Z')
  })

  it('keeps the wall-clock time across a clock change', () => {
    // London leaves summer time on 25 October 2026.
    const now = new Date('2026-10-22T12:00:00Z')
    expect(lastWaiverRun(run, 'Europe/London', now).toISOString()).toBe('2026-10-21T08:00:00.000Z')
    expect(nextWaiverRun(run, 'Europe/London', now).toISOString()).toBe('2026-10-28T09:00:00.000Z')
  })

  it.each([
    // [zone, day, time, the run that week, a week earlier]
    ['Europe/London', 0, '01:30', '2027-03-28T01:30:00.000Z', '2027-03-21T01:30:00.000Z'], // 01:30 is skipped: 02:30 BST
    ['America/New_York', 0, '02:30', '2027-03-14T07:30:00.000Z', '2027-03-07T07:30:00.000Z'], // 03:30 EDT
    ['Pacific/Auckland', 0, '02:30', '2027-09-25T14:30:00.000Z', '2027-09-18T14:30:00.000Z'], // 03:30 NZDT
    ['Europe/London', 0, '01:30', '2027-10-31T00:30:00.000Z', '2027-10-24T00:30:00.000Z'], // 01:30 comes twice: the first
  ])('in %s, day %i at %s, never runs before that time on a clock change', (zone, day, time, at, before) => {
    const run = { weekly: true, day, time }
    const minute = (n: number) => new Date(Date.parse(at) + n * 60_000)
    expect(lastWaiverRun(run, zone, minute(-1)).toISOString()).toBe(before)
    expect(nextWaiverRun(run, zone, minute(-1)).toISOString()).toBe(at)
    expect(lastWaiverRun(run, zone, minute(0)).toISOString()).toBe(at)
    expect(lastWaiverRun(run, zone, minute(90)).toISOString()).toBe(at)
  })

  it('is off unless the league uses reverse standings, and bad values fall back', () => {
    expect(readWaiverRun({}).weekly).toBe(false)
    expect(readWaiverRun({ waiverPriority: 'inverse_standings', waiverRunDay: 9, waiverRunTime: '25:00' })).toEqual({ weekly: true, day: 3, time: '09:00' })
  })
})

describe('claim points', () => {
  it('counts the dropped Pokemon back in', () => {
    expect(claimBudget(5, 12, 10)).toEqual({ net: 2, after: 3, ok: true })
    expect(claimBudget(5, 16, 10)).toEqual({ net: 6, after: -1, ok: false })
    expect(claimBudget(0, 8, 10)).toEqual({ net: -2, after: 2, ok: true })
  })

  it('runs the budget through waiting claims, skipping the ones that cannot go through', () => {
    const r = pendingBudget(5, [{ id: 'a', cost: 14, refund: 10, dropId: 'p' }, { id: 'b', cost: 12, refund: 10, dropId: 'q' }, { id: 'c', cost: 9, refund: null, dropId: null }, { id: 'd', cost: 11, refund: 10, dropId: 'r' }])
    expect([...r.values()].map(c => [c.after, c.ok])).toEqual([[1, true], [-1, false], [1, false], [0, true]])
  })

  it('refunds a dropped Pokemon once: a second claim on the same drop is a backup', () => {
    const r = pendingBudget(5, [
      { id: 'a', cost: 14, refund: 10, dropId: 'p' }, // 1 left
      { id: 'b', cost: 12, refund: 10, dropId: 'p' }, // in place of a: 3 left
      { id: 'c', cost: 16, refund: 10, dropId: 'p' }, // in place of a: 6 more than the 5 I have
      { id: 'd', cost: 11, refund: 10, dropId: 'q' }, // after a only
    ])
    expect([...r.values()]).toEqual([
      { net: 4, after: 1, ok: true },
      { net: 2, after: 3, ok: true, insteadOf: 'a' },
      { net: 6, after: -1, ok: false, insteadOf: 'a' },
      { net: 1, after: 0, ok: true },
    ])
  })

  it('a backup is worked out with the claims that go through once the first one fails', () => {
    const r = pendingBudget(5, [
      { id: 'a', cost: 15, refund: 10, dropId: 'p' }, // 0 left
      { id: 'b', cost: 14, refund: 10, dropId: 'q' }, // nothing left after a, but goes through when a fails: 1 left
      { id: 'c', cost: 13, refund: 10, dropId: 'p' }, // in place of a, after b
    ])
    expect([...r.values()]).toEqual([
      { net: 5, after: 0, ok: true },
      { net: 4, after: -4, ok: false },
      { net: 3, after: -2, ok: false, insteadOf: 'a' },
    ])
  })

  it('a backup keeps the points an earlier claim on another drop uses or returns', () => {
    const backup = (cost: number) => pendingBudget(5, [
      { id: 'a', cost: 12, refund: 10, dropId: 'p' }, { id: 'b', cost, refund: 10, dropId: 'q' }, { id: 'c', cost: 13, refund: 10, dropId: 'p' }, { id: 'd', cost: 14, refund: 10, dropId: 'p' },
    ])
    // c and d both stand in for a: neither counts against the other.
    expect([...backup(11).values()].map(c => c.after)).toEqual([3, 2, 1, 0])
    expect([...backup(8).values()].map(c => c.after)).toEqual([3, 5, 4, 3])
  })

  it('a claim that cannot go through leaves its drop for the next one', () => {
    const r = pendingBudget(0, [{ id: 'a', cost: 20, refund: 10, dropId: 'p' }, { id: 'b', cost: 10, refund: 10, dropId: 'p' }])
    expect(r.get('b')).toEqual({ net: 0, after: 0, ok: true })
  })

  it('any roster Pokemon can be dropped except the one being claimed', () => {
    expect([{ pokemonId: '6' }, { pokemonId: '10034' }].map(p => canDrop(p, '6'))).toEqual([false, true])
  })

  it('round-trips the claim note', () => {
    expect(readClaimNote(claimNote('Mr. Mime', 12))).toEqual({ drop: 'Mr. Mime', cost: 12 })
    expect(readClaimNote('Dropped Garchomp')).toBeNull()
  })
})
