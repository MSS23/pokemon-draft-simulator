// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

const sendPush = vi.hoisted(() => vi.fn())
let keys: object | null
vi.mock('@/lib/web-push', () => ({ sendPush, vapidKeys: () => keys }))
import { pushDraftTurn, unannouncedTurns } from '@/lib/draft-push'

const DRAFT = '11111111-1111-4111-8111-111111111111'
type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let broken: string | null
let beforeClaim: () => void
let afterClaim: () => void
let claimed = 0

/** Just enough of the Supabase client: equality filters, the claim function, delete. */
const db = {
  rpc: async (fn: string, args: { p_turn: number }) => {
    if (fn !== 'claim_push_turn') return { data: 't1', error: null }
    beforeClaim()
    if (broken === 'draft_push_turns') return { data: null, error: { message: 'down' } }
    const [d] = tables.drafts
    if (d.current_turn !== args.p_turn || d.status !== 'active' || tables.draft_push_turns.some(r => r.turn === args.p_turn)) return { data: null, error: null }
    const id = `claim-${++claimed}`
    tables.draft_push_turns.push({ id, draft_id: DRAFT, turn: args.p_turn })
    afterClaim()
    return { data: id, error: null }
  },
  from(table: string) {
    const tests: ((r: Row) => boolean)[] = []
    let remove = false
    const rows = () => (tables[table] ?? []).filter(r => tests.every(t => t(r)))
    const answer = (single: boolean) => {
      if (broken === table) return { data: null, error: { message: 'down' } }
      if (remove) { const gone = rows(); tables[table] = tables[table].filter(r => !gone.includes(r)); return { data: null, error: null } }
      return { data: single ? rows()[0] ?? null : rows(), error: null }
    }
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q },
      in: (c: string, v: unknown[]) => { tests.push(r => v.includes(r[c])); return q },
      delete: () => { remove = true; return q },
      maybeSingle: async () => answer(true),
      then: (done: (v: unknown) => void) => done(answer(false)),
    }
    return q
  },
}
const push = () => pushDraftTurn(db as never, DRAFT)
const draft = (change: Row) => Object.assign(tables.drafts[0], change)
const recipients = () => sendPush.mock.calls.map(c => c[0].user_id).sort()

beforeEach(() => {
  keys = {}
  broken = null
  beforeClaim = () => {}
  afterClaim = () => {}
  sendPush.mockReset().mockResolvedValue('sent')
  tables = {
    drafts: [{ id: DRAFT, name: 'Kanto\nCup', room_code: 'AbC123', status: 'active', format: 'snake', current_turn: 3, turn_started_at: new Date(Date.now() - 60_000).toISOString(), settings: { timeLimit: 3600 }, deleted_at: null }],
    teams: [{ id: 't1', draft_id: DRAFT, draft_order: 1 }, { id: 't2', draft_id: DRAFT, draft_order: 2 }, { id: 't3', draft_id: DRAFT, draft_order: 3 }],
    participants: [['ann', 't1'], ['amy', 't1'], ['guest-9', 't1'], ['bob', 't2'], ['cat', 't3']].map(([user_id, team_id]) => ({ draft_id: DRAFT, user_id, team_id })),
    push_subscriptions: ['ann', 'amy', 'guest-9', 'bob', 'cat'].map(user_id => ({ endpoint: `e-${user_id}`, user_id })),
    auctions: [],
    draft_push_turns: [],
  }
})

it('alerts the signed-in coaches of the team on the clock, and says nothing about the pick before', async () => {
  await push()
  expect(recipients()).toEqual(['amy', 'ann'])
  const [, alert, , options] = sendPush.mock.calls[0]
  expect(alert).toEqual({ title: 'Your turn came up', body: 'Open the draft room to see if it is still your pick.', url: '/draft/abc123', tag: 'draft-turn-abc123' })
  expect(options.ttl).toBeGreaterThan(3500)
  expect(options.ttl).toBeLessThanOrEqual(3540)
})

it('sends once per turn, however many callers report it at the same time or later', async () => {
  await Promise.all([push(), push(), push()])
  await push()
  expect(sendPush).toHaveBeenCalledTimes(2) // two devices, one alert each
  draft({ turn_started_at: new Date().toISOString() }) // a pause and resume restarts this, the turn is the same
  await push()
  expect(sendPush).toHaveBeenCalledTimes(2)
  draft({ current_turn: 4 })
  await push()
  expect(sendPush).toHaveBeenCalledTimes(4)
})

it.each<[string, () => void]>([
  ['without keys', () => { keys = null }],
  ['when the time is up', () => draft({ turn_started_at: new Date(Date.now() - 2 * 3600_000).toISOString() })],
  ['while paused', () => draft({ status: 'paused' })],
  ['for a deleted draft', () => draft({ deleted_at: 'x' })],
  ['when the pick was made meanwhile', () => { beforeClaim = () => draft({ current_turn: 4 }) }],
  ['when the turn cannot be claimed', () => { broken = 'draft_push_turns' }],
  ['when a read fails', () => { broken = 'push_subscriptions' }],
])('sends nothing %s, and never throws', async (_, arrange) => {
  arrange()
  await expect(push()).resolves.toBeUndefined()
  expect(sendPush).not.toHaveBeenCalled()
})

it('keeps the turn for the next caller when a read failed', async () => {
  broken = 'push_subscriptions'
  await push()
  broken = null
  await push()
  expect(sendPush).toHaveBeenCalledTimes(2)
})

it('waits for the end of the night pause', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T02:00:00Z') })
  draft({ turn_started_at: '2027-01-01T01:00:00Z', settings: { timeLimit: 3600, quietHours: { start: '00:00', end: '08:00', timeZone: 'UTC' } } })
  await push()
  expect(sendPush).not.toHaveBeenCalled()
  vi.setSystemTime(new Date('2027-01-01T08:02:00Z'))
  await push()
  expect(sendPush).toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})

it('auction: alerts the nominator, in draft order, and nobody while a lot is live', async () => {
  draft({ format: 'auction', current_turn: 5 })
  tables.auctions = [{ id: 'a', draft_id: DRAFT, status: 'active' }]
  await push()
  expect(sendPush).not.toHaveBeenCalled()
  tables.auctions = []
  await push()
  expect(recipients()).toEqual(['bob'])
  expect(sendPush.mock.calls[0][1].title).toBe('Your turn to nominate came up')
})

it.each<[string, () => void, () => void]>([
  ['the host pauses', () => draft({ status: 'paused' }), () => draft({ status: 'active' })],
  ['the draft is deleted', () => draft({ deleted_at: 'x' }), () => draft({ deleted_at: null })],
  ['the night pause begins', () => draft({ settings: { quietHours: { start: '00:00', end: '23:59', timeZone: 'UTC' } } }), () => draft({ settings: {} })],
  ['the last read fails', () => { broken = 'drafts' }, () => { broken = null }],
])('still announces the turn later when %s right after the claim', async (_, happens, ends) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T12:00:00Z') })
  draft({ turn_started_at: '2027-01-01T11:59:00Z' })
  afterClaim = happens
  await push()
  expect(sendPush).not.toHaveBeenCalled()
  expect(tables.draft_push_turns).toEqual([])
  afterClaim = () => {}
  ends()
  await push()
  expect(sendPush).toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})

it('sends nothing, and keeps the turn, when a lot opens right after the claim', async () => {
  draft({ format: 'auction', current_turn: 5 })
  afterClaim = () => { tables.auctions = [{ id: 'a', draft_id: DRAFT, status: 'active' }] }
  await push()
  expect([sendPush.mock.calls.length, tables.draft_push_turns]).toEqual([0, []])
})

it('tries again when no device could be reached, and not once one was', async () => {
  sendPush.mockResolvedValue('failed: HTTP 500')
  await push()
  sendPush.mockResolvedValueOnce('sent')
  await push()
  await push()
  expect(sendPush).toHaveBeenCalledTimes(4)
})

it('keeps an alert at the push service for a short time, and never into the night pause', async () => {
  const ttl = async (now: string, settings: Row) => {
    vi.setSystemTime(new Date(now))
    draft({ turn_started_at: now, settings })
    tables.draft_push_turns = []
    sendPush.mockClear()
    await push()
    return sendPush.mock.calls[0][3].ttl
  }
  const quietHours = { start: '23:00', end: '08:00', timeZone: 'UTC' }
  vi.useFakeTimers({ toFake: ['Date'] })
  expect(await ttl('2027-01-01T12:00:00Z', {})).toBe(900)
  expect(await ttl('2027-01-01T22:55:00Z', { quietHours })).toBe(300)
  expect(await ttl('2027-01-01T22:00:00Z', { timeLimit: 7200, quietHours })).toBe(3600)
  expect(await ttl('2027-01-01T22:00:00Z', { timeLimit: 86400, quietHours })).toBe(3600)
  expect(await ttl('2027-01-01T12:00:00Z', { timeLimit: 7200, quietHours })).toBe(7200)
  vi.useRealTimers()
})

it('removes devices that are gone and keeps the ones that only failed', async () => {
  sendPush.mockImplementation(async ({ endpoint }) => (endpoint === 'e-ann' ? 'gone' : 'failed: HTTP 500'))
  await push()
  expect(tables.push_subscriptions.map(s => s.user_id)).toEqual(['amy', 'guest-9', 'bob', 'cat'])
})

it('unannouncedTurns leaves out announced turns, and nobody when that cannot be read', async () => {
  const drafts = [{ id: 'a', current_turn: 3 }, { id: 'b', current_turn: 9 }, { id: 'c', current_turn: null }]
  const or = vi.fn(async (): Promise<object> => ({ data: [{ draft_id: 'a' }], error: null }))
  const reader = { from: () => ({ select: () => ({ or }) }) } as never
  expect(await unannouncedTurns(reader, drafts)).toEqual(['b', 'c'])
  expect(or).toHaveBeenCalledWith('and(draft_id.eq.a,turn.eq.3),and(draft_id.eq.b,turn.eq.9)')
  or.mockResolvedValueOnce({ data: null, error: { message: 'down' } })
  expect(await unannouncedTurns(reader, drafts)).toEqual(['a', 'b', 'c'])
  keys = null
  expect(await unannouncedTurns(reader, drafts)).toEqual([])
})
