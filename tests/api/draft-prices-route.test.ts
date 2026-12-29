/** POST /api/draft/[id]/prices: who may ask, and that nothing the client sends reaches the prices. */
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({ user: null as string | null, tables: {} as Record<string, unknown>, ensure: vi.fn() }))
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: state.user }) }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/draft-prices', () => ({ ensureDraftPrices: state.ensure }))
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      let owner: string | null = null
      const answer = async () => {
        const data = state.tables[table]
        return { data: owner ? (data as { owner_id: string }[]).filter(r => r.owner_id === owner) : data, error: null }
      }
      const q: Record<string, unknown> = { maybeSingle: answer, then: (done: (v: unknown) => unknown) => answer().then(done) }
      for (const m of ['select', 'limit']) q[m] = () => q
      q.eq = (column: string, value: string) => { if (column === 'owner_id') owner = value; return q }
      return q
    },
  }),
}))

import { POST } from '@/app/api/draft/[id]/prices/route'

const DRAFT = '11111111-1111-4111-8111-111111111111'
const call = (id = DRAFT) => POST(
  new NextRequest(`http://localhost/api/draft/${id}/prices`, { method: 'POST', body: JSON.stringify({ cost: 0, prices: { 445: 0 } }) }),
  { params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  state.user = 'coach'
  state.tables = { drafts: { host_id: 'host' }, teams: [{ owner_id: 'coach' }], leagues: [{ settings: { commissionerId: 'boss' } }] }
  state.ensure.mockResolvedValue({ ready: true })
})

it.each(['coach', 'host', 'boss'])('answers the %s, passing on the draft id only', async who => {
  state.user = who
  const res = await call()
  expect([res.status, await res.json()]).toEqual([200, { ready: true }])
  expect(state.ensure.mock.calls.map(c => c.slice(1))).toEqual([[DRAFT]])
})

it('refuses everyone else', async () => {
  state.user = null
  expect((await call()).status).toBe(401)
  state.user = 'stranger'
  expect((await call()).status).toBe(403)
  expect((await call('nope')).status).toBe(404)
  state.tables.drafts = null
  expect((await call()).status).toBe(404)
  expect(state.ensure).not.toHaveBeenCalled()
})

it('tells a draft without a price list from a failure', async () => {
  state.ensure.mockResolvedValue({ ready: false, reason: 'why' })
  const res = await call()
  expect([res.status, await res.json()]).toEqual([200, { ready: false, reason: 'why' }])
  state.ensure.mockRejectedValue(new Error('down'))
  expect((await call()).status).toBe(500)
})
