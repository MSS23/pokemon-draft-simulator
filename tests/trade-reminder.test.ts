import { describe, expect, it } from 'vitest'
import { offerDueAt, reminderLabel, stripReminder, withReminder } from '@/lib/trade-reminder'

const proposed_at = '2026-12-18T17:00:00Z'
const start = Date.parse(proposed_at)

describe('offer reminders', () => {
  it.each(['', '[Counter] ', '[Hijack] '])('uses the proposal timestamp, including offers without notes (%s)', prefix => {
    const notes = prefix + withReminder('', 60)
    expect(offerDueAt({ proposed_at, notes })).toBe(start + 3600000)
    expect(stripReminder(notes)).toBe(prefix)
  })

  it('preserves the message, removes stale metadata and ignores invalid targets', () => {
    const notes = withReminder('Offer', 1440)
    expect(stripReminder(notes)).toBe('Offer')
    expect(withReminder(notes!, 0)).toBe('Offer')
    expect(offerDueAt({ proposed_at, notes: 'Offer' })).toBeNull()
    expect(offerDueAt({ proposed_at: 'bad', notes })).toBeNull()
    expect(offerDueAt({ proposed_at, notes: '[reply-minutes:999]' })).toBeNull()
  })

  it('rounds up until the due time and keeps the offer open afterwards', () => {
    expect(reminderLabel(start + 3600001, start)).toBe('Reply in 1h 1m')
    expect(reminderLabel(start + 1, start)).toBe('Reply in 1m')
    expect(reminderLabel(start, start)).toBe('Reply due · offer still open')
  })
})
