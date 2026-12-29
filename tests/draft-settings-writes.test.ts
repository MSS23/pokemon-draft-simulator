import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * drafts.settings has many writers (Tera Captains, team sheets, prices, the turn clock). A small drafts row
 * with the real update rules stands in for the database: updated_at moves on every write, filters must match.
 */
const db = vi.hoisted(() => {
  type Row = Record<string, unknown> & { settings: Record<string, unknown> }
  const store = { row: {} as Row, writes: [] as Record<string, unknown>[], afterRead: null as null | (() => void), refuse: false }
  const write = (patch: Record<string, unknown>) => { store.row = { ...store.row, ...patch, updated_at: `v${Number(String(store.row.updated_at).slice(1)) + 1}` } }
  const client = {
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'missing' } }),
    from: (table: string) => {
      const filters: [string, unknown][] = []
      let patch: Record<string, unknown> | null = null
      const run = () => {
        if (table !== 'drafts') return { data: [], error: null }
        if (!patch) {
          const data = structuredClone(store.row)
          store.afterRead?.()
          return { data, error: null }
        }
        if (store.refuse || filters.some(([col, value]) => store.row[col] !== value)) return { data: [], error: null }
        store.writes.push(patch)
        write(patch)
        return { data: [{ id: 'd1' }], error: null }
      }
      const b = {
        select: () => b, update: (p: Record<string, unknown>) => { patch = p; return b },
        eq: (col: string, value: unknown) => { filters.push([col, value]); return b },
        single: async () => run(), maybeSingle: async () => run(),
        then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, fail),
      }
      return b
    },
  }
  return { store, client, write }
})
vi.mock('@/lib/supabase', () => ({ supabase: db.client }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
// The room's copy of the draft: read before the other writer saved.
const stale = (status: string) => ({ draft: { id: 'd1', status, settings: { timeLimit: 60, pausedRemainingSeconds: 40 }, turn_started_at: new Date().toISOString() }, teams: [] })
const getDraftState = vi.fn()
vi.mock('@/lib/draft-service', () => ({ DraftService: { getDraftState: () => getDraftState(), invalidateDraftStateCache: vi.fn() } }))

import { setAuctionTimerDuration } from '@/lib/draft-auction-methods'
import { pauseDraft, unpauseDraft, updateTimerSetting } from '@/lib/draft-lifecycle-service'
import { mergeDraftSettings } from '@/lib/league-rules/settings-write'
import { TeamSheetService, type TeamSheet } from '@/lib/teamsheet-service'

const { store } = db
const captains = { t9: { pickIds: ['p1'] } }
const sheet = [{ name: 'Incineroar', item: '', ability: 'Intimidate', teraType: '', moves: ['Fake Out', '', '', ''] }] as TeamSheet

const writers: [string, string, () => Promise<unknown>, Record<string, unknown>][] = [
  ['the pick timer', 'active', () => updateTimerSetting('ABC', 30), { timeLimit: 30 }],
  ['the auction timer', 'active', () => setAuctionTimerDuration('ABC', 45), { auctionDurationSeconds: 45 }],
  ['a team sheet', 'active', () => TeamSheetService.submitTeamSheet('d1', 't1', sheet), { teamSheets: { t1: sheet } }],
  ['a rules change', 'active', () => mergeDraftSettings(db.client as unknown as Parameters<typeof mergeDraftSettings>[0], 'd1', { complexBans: [] }), { complexBans: [] }],
  ['pause', 'active', () => pauseDraft('ABC'), {}],
  ['resume', 'paused', () => unpauseDraft('ABC'), {}],
]

describe('a host write never undoes what another writer saved in drafts.settings', () => {
  beforeEach(() => { Object.assign(store, { writes: [], afterRead: null, refuse: false }) })

  it.each(writers)('%s keeps a record saved after the room loaded', async (_name, status, save, written) => {
    store.row = { id: 'd1', status, updated_at: 'v1', settings: { timeLimit: 60, teraCaptainDeclarations: captains } }
    getDraftState.mockResolvedValue(stale(status))
    await save()
    expect(store.row.settings).toEqual({ timeLimit: 60, teraCaptainDeclarations: captains, ...written })
  })

  it.each(writers.slice(0, 4))('%s keeps a record saved between its own read and write', async (_name, status, save, written) => {
    store.row = { id: 'd1', status, updated_at: 'v1', settings: { timeLimit: 60 } }
    getDraftState.mockResolvedValue(stale(status))
    let raced = false
    store.afterRead = () => { if (!raced) { raced = true; db.write({ settings: { ...store.row.settings, teraCaptainDeclarations: captains } }) } }
    await save()
    expect(store.row.settings).toEqual({ timeLimit: 60, teraCaptainDeclarations: captains, ...written })
    expect(store.writes).toHaveLength(1)
  })

  it.each(writers.slice(0, 4))('%s reports an error when the write is refused or never gets through', async (_name, status, save) => {
    store.row = { id: 'd1', status, updated_at: 'v1', settings: { timeLimit: 60 } }
    getDraftState.mockResolvedValue(stale(status))
    store.refuse = true
    await expect(save()).rejects.toThrow()
    store.refuse = false
    store.afterRead = () => db.write({}) // another write every time
    await expect(save()).rejects.toThrow()
    expect(store.writes).toEqual([])
  })

  it('restarts the turn from the status saved now, not the one the room remembers', async () => {
    store.row = { id: 'd1', status: 'active', updated_at: 'v1', settings: {} }
    getDraftState.mockResolvedValue(stale('setup'))
    await updateTimerSetting('ABC', 30)
    expect(store.writes[0]).toHaveProperty('turn_started_at')
  })
})
