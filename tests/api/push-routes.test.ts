// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The subscribe route, and the three routes that report a new turn. */

let userId: string | null
let keys: object | null
let ready: boolean
const calls: unknown[][] = []
const pushDraftTurn = vi.hoisted(() => vi.fn(async () => {}))
const tick = vi.hoisted(() => vi.fn())
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId }) }))
vi.mock('@/lib/web-push', async (original) => ({ ...await original<object>(), vapidKeys: () => keys }))
vi.mock('@/lib/draft-push', () => ({ pushDraftTurn, MAX_DEVICES: 20, unannouncedTurns: async (_db: unknown, drafts: { id: string }[]) => drafts.map(d => d.id) }))
vi.mock('@/lib/draft-tick', () => ({ processDraftTick: tick }))
vi.mock('@/lib/league-upkeep', () => ({ runLeagueUpkeep: async () => {} }))
vi.mock('@/lib/discord-dispatch', () => ({
  afterResponse: (job: () => Promise<unknown>) => { void job() },
  announceDraftProgress: async () => {}, announceMatchResult: async () => {}, announceTrade: async () => {}, announceFreeAgency: async () => {},
}))
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'in', 'order', 'range', 'limit', 'delete', 'upsert']) {
        q[m] = (...args: unknown[]) => { calls.push([table, m, ...args]); return q }
      }
      q.then = (done: (v: unknown) => void) => done({ data: [{ id: ID }], count: 1, error: ready ? null : { message: 'no table' } })
      return q
    },
  }),
}))
import { DELETE, GET, POST } from '@/app/api/push/subscribe/route'
import { POST as notify } from '@/app/api/discord/notify/route'
import { POST as tickRoute } from '@/app/api/draft/[id]/tick/route'
import { GET as cron } from '@/app/api/cron/draft-tick/route'

const ID = '11111111-1111-4111-8111-111111111111'
const device = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', auth: Buffer.alloc(16).toString('base64url') }
const full = { ...device, p256dh: Buffer.alloc(65, 4).toString('base64url') }
const req = (body?: unknown, headers = {}) => new NextRequest('http://localhost/x', body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers })

beforeEach(() => { userId = 'ann'; keys = {}; ready = true; calls.length = 0; pushDraftTurn.mockClear(); vi.stubEnv('CRON_SECRET', 's') })

describe('/api/push/subscribe', () => {
  it('is on only with keys and the table', async () => {
    const enabled = async () => (await (await GET()).json()).enabled
    expect(await enabled()).toBe(true)
    ready = false
    expect(await enabled()).toBe(false)
    ready = true; keys = null
    expect(await enabled()).toBe(false)
    expect((await POST(req(full))).status).toBe(503)
  })

  it('saves a device for the session account, whatever the body says', async () => {
    expect((await POST(req({ ...full, user_id: 'bob' }))).status).toBe(200)
    expect(calls.find(c => c[1] === 'upsert')![2]).toMatchObject({ ...full, user_id: 'ann' })
    // Devices beyond the newest 20 never get an alert, so they go.
    expect(calls.filter(c => ['range', 'in'].includes(c[1] as string))).toEqual([['push_subscriptions', 'range', 20, 119], ['push_subscriptions', 'in', 'id', [ID]]])
  })

  it('refuses a caller without an account, a guest cookie included', async () => {
    userId = null
    expect((await POST(req(full, { cookie: 'guest-session-id=guest-1' }))).status).toBe(401)
    expect(calls).toEqual([])
  })

  it('refuses any other host and bad keys', async () => {
    for (const bad of [{ ...full, endpoint: 'https://169.254.169.254/' }, { ...full, p256dh: 'x' }, { ...full, auth: '' }, null]) {
      expect((await POST(req(bad))).status).toBe(400)
    }
    expect(calls).toEqual([])
  })

  it('removes a device signed out, by its own secret only', async () => {
    userId = null
    expect((await DELETE(req({ endpoint: device.endpoint }))).status).toBe(400)
    expect((await DELETE(req(device))).status).toBe(200)
    expect(calls.filter(c => c[1] === 'eq')).toEqual([['push_subscriptions', 'eq', 'endpoint', device.endpoint], ['push_subscriptions', 'eq', 'auth', device.auth]])
  })
})

describe('who reports a turn', () => {
  it('notify: a draft change and a turn, not a trade', async () => {
    for (const kind of ['draft', 'turn', 'trade']) expect((await notify(req({ kind, id: ID }))).status).toBe(202)
    expect(pushDraftTurn).toHaveBeenCalledTimes(2)
  })

  it('tick: only when the turn moved', async () => {
    for (const [action, times] of [['none', 0], ['auto_picked', 1], ['skipped', 2], ['auction_resolved', 3], ['nomination_skipped', 4]] as const) {
      tick.mockResolvedValueOnce({ draftId: ID, action })
      expect((await tickRoute(req({}, { authorization: 'Bearer s' }), { params: Promise.resolve({ id: ID }) })).status).toBe(200)
      expect(pushDraftTurn).toHaveBeenCalledTimes(times)
    }
  })

  it('cron: a draft that finishes after the time limit too', async () => {
    vi.useFakeTimers()
    let finish = (_: object) => {}
    tick.mockReturnValueOnce(new Promise(r => { finish = r }))
    const reply = cron(req(undefined, { authorization: 'Bearer s' }))
    await vi.advanceTimersByTimeAsync(26_000)
    expect(await (await reply).json()).toMatchObject({ unfinished: 1 })
    expect(pushDraftTurn).not.toHaveBeenCalled()
    finish({ draftId: ID, action: 'auto_picked' })
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
    expect(pushDraftTurn).toHaveBeenCalledTimes(1)
  })

  it('cron: every running draft, so the end of a night pause is announced', async () => {
    tick.mockResolvedValueOnce({ draftId: ID, action: 'none' })
    await cron(req(undefined, { authorization: 'Bearer s' }))
    expect(pushDraftTurn).toHaveBeenCalledTimes(1)
    tick.mockResolvedValueOnce({ draftId: ID, action: 'not_active' })
    await cron(req(undefined, { authorization: 'Bearer s' }))
    expect(pushDraftTurn).toHaveBeenCalledTimes(1)
  })
})
