/** Cron upkeep: what it asks the database for, what it announces, and that nothing it does can throw. */
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
const { announceTrade, announceFreeAgency } = vi.hoisted(() => ({ announceTrade: vi.fn(), announceFreeAgency: vi.fn() }))
vi.mock('@/lib/discord-dispatch', () => ({ announceTrade, announceFreeAgency }))

const ensureDraftPrices = vi.hoisted(() => vi.fn())
vi.mock('@/lib/draft-prices', () => ({ ensureDraftPrices }))

import { runLeagueUpkeep } from '@/lib/league-upkeep'

const NOW = new Date('2026-12-30T10:00:00Z') // Wednesday, an hour after the default run
const weekly = { waiverPriority: 'inverse_standings' }
type League = { league_id: string; draft_id: string; oldest_claim: string; settings: object; draft_settings: null }
const due = (league_id: string, oldest_claim = '2026-12-29T00:00:00Z'): League => ({ league_id, draft_id: `draft-${league_id}`, oldest_claim, settings: weekly, draft_settings: null })
let leagues: League[]
let rpc: ReturnType<typeof vi.fn>
/** Accepted trades on each read, in turn: before and after the settling RPC. */
let accepted: { id: string; league_id: string }[][]
let httpSend: ReturnType<typeof vi.fn>
const db = () => ({
  rpc,
  from: () => { const q = { select: () => q, eq: () => q, order: async () => ({ data: accepted.shift() ?? [], error: null }) }; return q },
  channel: (topic: string, options: unknown) => ({ httpSend: (event: string) => httpSend(topic, event, options) }),
}) as never
const nudged = () => httpSend.mock.calls.map(c => c[0]).sort()
const runs = () => rpc.mock.calls.filter(c => c[0] === 'run_waiver_claims').map(c => c[1].p_league_id)

beforeEach(() => {
  vi.clearAllMocks()
  leagues = []
  accepted = []
  httpSend = vi.fn(async () => ({ success: true }))
  ensureDraftPrices.mockResolvedValue({ ready: true })
  rpc = vi.fn(async (fn: string, args: { p_after?: string; p_limit: number }) => {
    if (fn === 'system_settle_due_trades') return { data: ['t1'], error: null }
    if (fn === 'run_waiver_claims') return { data: ['c1'], error: null }
    const from = args.p_after ? leagues.findIndex(l => l.league_id === args.p_after) + 1 : 0
    return { data: leagues.slice(from, from + args.p_limit), error: null }
  })
})

it('announces settled trades and runs only leagues with a due claim', async () => {
  leagues = [due('due'), due('fresh', '2026-12-30T09:30:00Z')]
  await runLeagueUpkeep(db(), NOW)
  expect(announceTrade.mock.calls.map(c => c[1])).toEqual(['t1'])
  expect(rpc.mock.calls.filter(c => c[0] === 'run_waiver_claims').map(c => c[1])).toEqual([{ p_league_id: 'due', p_cutoff: '2026-12-30T09:00:00.000Z' }])
  expect(announceFreeAgency.mock.calls.map(c => c[1])).toEqual(['c1'])
})

it('saves missing prices before the run, and leaves the claims waiting when that fails', async () => {
  leagues = [due('down'), due('none'), due('fine'), due('fresh', '2026-12-30T09:30:00Z')]
  ensureDraftPrices.mockImplementation(async (_: unknown, draftId: string) => {
    if (draftId === 'draft-down') throw new Error('down')
    expect(runs()).not.toContain(draftId.slice('draft-'.length))
    return draftId === 'draft-none' ? { ready: false, reason: 'no list' } : { ready: true }
  })
  await runLeagueUpkeep(db(), NOW)
  expect(ensureDraftPrices.mock.calls.map(c => c[1])).toEqual(['draft-down', 'draft-none', 'draft-fine'])
  expect(runs()).toEqual(['none', 'fine']) // 'none': the database rejects its claims with the reason
})

it('reaches every league however many are waiting', async () => {
  leagues = Array.from({ length: 450 }, (_, i) => due(`l${i}`))
  await runLeagueUpkeep(db(), NOW)
  expect(runs()).toEqual(leagues.map(l => l.league_id))
})

it('goes on to the next league when one fails', async () => {
  leagues = [due('refused'), due('broken'), due('fine')]
  const answer = rpc.getMockImplementation()!
  rpc.mockImplementation(async (fn: string, args: { p_league_id?: string; p_limit: number }) => {
    if (args?.p_league_id === 'refused') return { data: null, error: { message: 'deadlock' } }
    if (args?.p_league_id === 'broken') throw new Error('network')
    return answer(fn, args)
  })
  await runLeagueUpkeep(db(), NOW)
  expect(runs()).toEqual(['refused', 'broken', 'fine'])
  expect(announceFreeAgency).toHaveBeenCalledTimes(1)
})

it('does nothing on a database without the migration, and a failure in one step does not stop the other', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no function' } })
  await runLeagueUpkeep(db(), NOW)
  expect(announceTrade).not.toHaveBeenCalled()
  expect(runs()).toEqual([])
  rpc.mockReset()
  rpc.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ data: [due('due')], error: null }).mockResolvedValueOnce({ data: ['c1'], error: null })
  await runLeagueUpkeep(db(), NOW)
  expect(announceFreeAgency).toHaveBeenCalledTimes(1)
})

it('nudges each changed league once, for cancelled trades and rejected claims too, on the private topics pages listen to', async () => {
  // t1 completed, t2 cancelled because it no longer fits, t3 still in review.
  accepted = [[{ id: 't1', league_id: 'A' }, { id: 't2', league_id: 'B' }, { id: 't3', league_id: 'C' }], [{ id: 't3', league_id: 'C' }]]
  leagues = [due('A'), due('rejected'), due('fresh', '2026-12-30T09:30:00Z')]
  const answer = rpc.getMockImplementation()!
  rpc.mockImplementation(async (fn: string, args: { p_league_id?: string; p_limit: number }) => args?.p_league_id === 'rejected' ? { data: [], error: null } : answer(fn, args))
  await runLeagueUpkeep(db(), NOW)
  expect(nudged()).toEqual(['A', 'B', 'rejected'].flatMap(id => [`league-roster-invalidate:${id}`, `league-trades:${id}`]).sort())
  for (const [, event, options] of httpSend.mock.calls) {
    expect(event).toBe('trade_update')
    expect(options).toEqual({ config: { private: true } })
  }
})

it('sends nothing when nothing changed, and a refused nudge stops neither the cron nor the other leagues', async () => {
  accepted = [[{ id: 't3', league_id: 'C' }], [{ id: 't3', league_id: 'C' }]]
  await runLeagueUpkeep(db(), NOW)
  expect(httpSend).not.toHaveBeenCalled()
  leagues = [due('one'), due('two')]
  httpSend.mockRejectedValue(new Error('Realtime is down'))
  await expect(runLeagueUpkeep(db(), NOW)).resolves.toBeUndefined()
  expect(nudged()).toHaveLength(4)
})
