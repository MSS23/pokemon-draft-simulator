/** When TradeService refuses an offer or an acceptance, and how an accepted trade is completed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown> | null>,
  inserts: [] as string[],
  updates: [] as string[],
  rpc: vi.fn(),
}))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: db.rpc,
    from: (table: string) => {
      const answer = async () => ({ data: db.tables[table] ?? null, error: db.tables[table] ? null : { message: 'gone' } })
      const q: Row = { single: answer, maybeSingle: answer, then: (done: (v: unknown) => unknown) => answer().then(done) }
      for (const m of ['select', 'eq']) q[m] = () => q
      q.insert = () => { db.inserts.push(table); return q }
      q.update = () => { db.updates.push(table); return q }
      return q
    },
  },
}))
vi.mock('@/lib/league-broadcast', () => ({ broadcastLeagueUpdate: vi.fn(async () => {}) }))
const { notifyDiscord } = vi.hoisted(() => ({ notifyDiscord: vi.fn() }))
vi.mock('@/lib/discord-notify', () => ({ notifyDiscord }))

import { TradeService } from '@/lib/trade-service'

const trade = (status: string): Row => ({ id: 'T', league_id: 'L', status, team_a_id: 'a', team_b_id: 'b', team_a_gives: ['p1'], team_b_gives: ['p2'], week_number: 1 })
const league = (settings: Row = {}, current_week = 1) => { db.tables.leagues = { settings, current_week, draft_id: 'D' } }
const calls = () => db.rpc.mock.calls.map(c => c[0])

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00Z'), toFake: ['Date'] }) // Monday
  db.tables = { trades: trade('proposed'), drafts: { settings: {} } }
  db.inserts = []
  db.updates = []
  db.rpc.mockResolvedValue({ data: null, error: null })
  league()
})
afterEach(() => { vi.useRealTimers() })

const paths: [string, () => Promise<unknown>][] = [
  ['a new offer', () => TradeService.proposeTrade('L', 'a', 'b', ['p1'], ['p2'], 'a', 1)],
  ['a counter', () => TradeService.counterTrade('T', 'b', 'a', ['p2'], ['p1'], 'b', 1)],
  ['a competing offer', () => TradeService.hijackTrade('T', 'c', ['p3'], ['p1'], 'a', 'c', 1)],
  ['an acceptance', () => TradeService.respondToTrade('T', true)],
]

describe.each(paths)('%s', (_, send) => {
  const refused = async (reason: RegExp) => {
    await expect(send()).rejects.toThrow(reason)
    expect([db.inserts, db.updates, calls()]).toEqual([[], [], []])
  }
  it('is refused on match day in the league time zone, and changes nothing', async () => {
    vi.setSystemTime(new Date('2026-12-28T03:00:00Z')) // Monday in UTC, Sunday in New York
    league({ timeZone: 'America/New_York' })
    await refused(/Sunday - Match Day, America\/New York/)
  })
  it('is refused after the deadline week and when trades are off', async () => {
    league({ tradeDeadlineWeek: 2 }, 3)
    await refused(/Trade deadline passed/)
    league({ enableTrades: false })
    await refused(/Trades are disabled/)
  })
  it('is refused when the league cannot be read', async () => {
    db.tables.leagues = null
    await refused(/Could not check the trade deadline/)
  })
})

it('declining works on match day', async () => {
  vi.setSystemTime(new Date('2026-12-27T12:00:00Z'))
  await TradeService.respondToTrade('T', false)
  expect(db.rpc).toHaveBeenCalledWith('respond_to_trade', { p_trade_id: 'T', p_response: 'rejected' })
})

describe('a counter', () => {
  const counter = () => TradeService.counterTrade('T', 'b', 'a', ['p2'], ['p1'], 'b', 1, 'deal?')
  it('is one database call that closes the offer and sends the new one', async () => {
    db.rpc.mockResolvedValue({ data: { id: 'N', league_id: 'L' }, error: null })
    expect(await counter()).toMatchObject({ id: 'N' })
    expect(db.rpc.mock.calls).toEqual([['counter_trade', { p_trade_id: 'T', p_gives: ['p2'], p_wants: ['p1'], p_week_number: 1, p_notes: '[Counter] deal?' }]])
    expect([db.inserts, db.updates]).toEqual([[], []])
  })
  it('writes nothing else when that call fails', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Trades are locked on Sunday' } })
    await expect(counter()).rejects.toThrow('Trades are locked on Sunday')
    expect([db.inserts, db.updates, calls()]).toEqual([[], [], ['counter_trade']])
  })
  it('uses the two older steps on a database without migration 066', async () => {
    db.rpc.mockImplementation(async (name: string) => ({ data: null, error: name === 'counter_trade' ? { code: 'PGRST202' } : null }))
    await counter()
    expect(calls()).toEqual(['counter_trade', 'respond_to_trade'])
    expect(db.inserts).toEqual(['trades'])
  })
})

describe('completing an accepted trade', () => {
  const answered = (status: string) => db.rpc.mockImplementation(async (name: string) => {
    if (name === 'respond_to_trade') db.tables.trades = trade(status)
    return { data: null, error: null }
  })
  it('makes no second call when the database completed it with the answer', async () => {
    answered('completed')
    await TradeService.respondToTrade('T', true)
    expect(calls()).toEqual(['respond_to_trade'])
    expect(notifyDiscord).toHaveBeenCalledWith('trade', 'T')
  })
  it('completes it itself on a database without migration 066', async () => {
    answered('accepted')
    await TradeService.respondToTrade('T', true)
    expect(calls()).toEqual(['respond_to_trade', 'execute_trade'])
  })
  it('leaves a trade under review alone', async () => {
    answered('accepted')
    await TradeService.respondToTrade('T', true, true)
    expect(calls()).toEqual(['respond_to_trade'])
  })
})
