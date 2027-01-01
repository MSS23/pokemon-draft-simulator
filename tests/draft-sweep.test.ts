// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { idleDraftIds, nothingDue, SWEEP_COLUMNS, type SweepDraft } from '@/lib/draft-sweep'

/** The cron may only pass over a draft when processDraftTick would have done nothing with it. */
const NOW = Date.parse('2027-01-04T12:00:00Z')
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()
const draft = (change: Partial<SweepDraft> = {}): SweepDraft =>
  ({ id: 'd', format: 'snake', current_turn: 3, turn_started_at: ago(100), custom_format_id: null, timeLimit: 3600, ...change })

describe('nothingDue', () => {
  it.each<[string, Partial<SweepDraft>, boolean]>([
    ['time left', {}, true],
    ['time up', { timeLimit: 60 }, false],
    ['exactly at the limit', { timeLimit: 100 }, false],
    ['no time limit', { timeLimit: 0 }, true],
    ['no turn yet', { turn_started_at: null }, true],
    ['time up under the skip penalty, which the team may owe', { skipPenaltySeconds: 60 }, false],
    ['time left under the penalty too', { skipPenaltySeconds: 600 }, true],
    ['time up, but in the night pause since before the turn', { timeLimit: 60, quietHours: { start: '11:00', end: '13:00', timeZone: 'UTC' } }, true],
    ['time up when the time before a pause counts', { timeLimit: 60, turn_started_at: ago(65), turnResumedAt: ago(10), turnClockSegments: [{ start: ago(200), end: ago(145) }] }, false],
    ['an auction', { format: 'auction' }, false],
    ['an old custom draft without its pool keys', { custom_format_id: 'f', firstPoolKey: null }, false],
    ['a custom draft with its pool keys', { custom_format_id: 'f', firstPoolKey: 'abra' }, true],
  ])('%s', (_name, change, expected) => expect(nothingDue(draft(change), NOW)).toBe(expected))
})

describe('idleDraftIds', () => {
  beforeAll(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
  afterAll(() => { vi.useRealTimers() })

  const answers = (tables: Record<string, { data?: unknown[]; error?: object }>) => {
    const from = vi.fn((table: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'limit']) q[m] = () => q
      q.then = (done: (v: unknown) => void) => done({ data: null, error: null, ...tables[table] })
      return q
    })
    return { db: { from } as never, from }
  }
  const drafts = [draft({ id: 'a', timeLimit: 0 }), draft({ id: 'b', timeLimit: 0 }), draft({ id: 'late', timeLimit: 1 })]
  const idle = async (tables: Parameters<typeof answers>[0]) => [...await idleDraftIds(answers(tables).db, drafts)]

  it('keeps every draft in which somebody has auto-draft on, by the new table or the old column', async () => {
    expect(await idle({})).toEqual(['a', 'b'])
    expect(await idle({ auto_draft_opt_ins: { data: [{ draft_id: 'a' }] } })).toEqual(['b'])
    expect(await idle({ participants: { data: [{ draft_id: 'b' }] }, auto_draft_opt_ins: { error: { code: 'PGRST205' } } })).toEqual(['a'])
  })

  it('passes over nothing when the opt-ins are not known for certain', async () => {
    expect(await idle({ auto_draft_opt_ins: { error: { message: 'down' } } })).toEqual([])
    expect(await idle({ participants: { error: { message: 'down' } } })).toEqual([])
    expect(await idle({ auto_draft_opt_ins: { data: Array(1000).fill({ draft_id: 'x' }) } })).toEqual([])
  })

  it('asks nothing when every draft is due', async () => {
    const { db, from } = answers({})
    expect((await idleDraftIds(db, [draft({ timeLimit: 1 })])).size).toBe(0)
    expect(from).not.toHaveBeenCalled()
  })

  it('reads single settings keys, never the whole settings', () => {
    expect(SWEEP_COLUMNS).toContain('timeLimit:settings->timeLimit')
    expect(SWEEP_COLUMNS).not.toMatch(/settings(,|$)/)
  })
})
