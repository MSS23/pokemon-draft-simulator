// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

/** Cron batches, hung upstreams and missing optional configuration. */

const mockLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
vi.mock('@/lib/logger', () => ({ createLogger: () => mockLog }))

const tick = vi.fn()
vi.mock('@/lib/draft-tick', () => ({ processDraftTick: (id: string) => tick(id) }))
const upkeep = vi.fn(async () => {})
const announced = vi.fn(async (_draftId: string) => {})
vi.mock('@/lib/league-upkeep', () => ({ runLeagueUpkeep: () => upkeep() }))
vi.mock('@/lib/discord-dispatch', () => ({
  afterResponse: (task: () => Promise<unknown>) => { void task() },
  announceDraftProgress: (_db: unknown, id: string) => announced(id),
}))

let ids: string[] = []
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is', 'order', 'range']) b[m] = () => b
    b.then = (ok: (v: unknown) => void) => ok({ data: ids.map((id) => ({ id })), count: ids.length, error: null })
    return { from: () => b }
  },
}))
let probe: () => Promise<{ error: null }>
vi.mock('@/lib/supabase', () => ({
  supabase: { getChannels: () => [], from: () => ({ select: () => ({ limit: () => probe() }) }) },
}))

import { GET as cron, maxDuration } from '@/app/api/cron/draft-tick/route'
import { GET as health } from '@/app/api/health/route'
import { GET as monitoring } from '@/app/api/monitoring/route'

const authed = (path: string) => new NextRequest(`http://localhost${path}`, { headers: { authorization: 'Bearer s' } })

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 's')
  probe = async () => ({ error: null })
  ids = Array.from({ length: 32 }, (_, i) => `d${i}`)
  tick.mockReset().mockImplementation(async (id: string) => ({ draftId: id, action: 'skipped' }))
  upkeep.mockClear()
  mockLog.error.mockClear()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

describe('cron batch', () => {
  it('one draft that throws is reported and stops nothing', async () => {
    tick.mockImplementation(async (id: string) => { if (id === 'd3') throw new Error('bad row'); return { draftId: id, action: 'skipped' } })
    const body = await (await cron(authed('/api/cron/draft-tick'))).json()
    expect(body).toMatchObject({ scanned: 32, advanced: 31, failed: 1 })
    expect(mockLog.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ draftId: 'd3' }))
    expect(upkeep).toHaveBeenCalled()
  })

  it('works on a bounded number of drafts at a time', async () => {
    ids = Array.from({ length: 200 }, (_, i) => `d${i}`)
    let open = 0, most = 0
    tick.mockImplementation(async (id: string) => {
      most = Math.max(most, ++open)
      await new Promise((r) => setTimeout(r, 1))
      open--
      return { draftId: id, action: 'none' }
    })
    await cron(authed('/api/cron/draft-tick'))
    expect(tick).toHaveBeenCalledTimes(200)
    expect(most).toBeLessThanOrEqual(20)
  })

  it('a draft that never answers holds up neither the others nor league upkeep, within a 60 s function limit', async () => {
    vi.useFakeTimers()
    tick.mockImplementation((id: string) => id === 'd0' ? new Promise(() => {}) : Promise.resolve({ draftId: id, action: 'skipped' }))
    const pending = cron(authed('/api/cron/draft-tick'))
    // Half the limit stays free for the upkeep after the response.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(maxDuration).toBeLessThanOrEqual(60)
    expect(await (await pending).json()).toMatchObject({ scanned: 32, advanced: 31, unfinished: 1 })
    expect(upkeep).toHaveBeenCalled()
  }, 5000)

  it('a pick that lands after the time limit is announced too', async () => {
    vi.useFakeTimers()
    announced.mockClear()
    tick.mockImplementation((id: string) => id === 'd1' ? new Promise(() => {}) : id === 'd0'
      ? new Promise((done) => setTimeout(() => done({ draftId: id, action: 'auto_picked' }), 40_000))
      : Promise.resolve({ draftId: id, action: 'none' }))
    const pending = cron(authed('/api/cron/draft-tick'))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await (await pending).json()).toMatchObject({ unfinished: 2 }) // d1 never answers
    expect(announced).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(announced.mock.calls).toEqual([['d0']])
  }, 5000)

  it('starts at a different draft each run, so a run cut short does not always miss the same ones', async () => {
    const first = new Set<string>()
    const random = vi.spyOn(Math, 'random')
    for (const r of [0, 0.5]) {
      random.mockReturnValue(r)
      tick.mockClear()
      await cron(authed('/api/cron/draft-tick'))
      first.add(tick.mock.calls[0][0])
      expect(new Set(tick.mock.calls.map((c) => c[0])).size).toBe(32)
    }
    random.mockRestore()
    expect(first.size).toBe(2)
  })
})

describe('a database that never answers', () => {
  it('health says 503 within seconds', async () => {
    vi.useFakeTimers()
    probe = () => new Promise(() => {})
    const pending = health()
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await pending).status).toBe(503)
  }, 5000)
})

describe('missing optional configuration', () => {
  it('monitoring names it for the operator only', async () => {
    for (const key of ['CLERK_WEBHOOK_SIGNING_SECRET', 'UPSTASH_REDIS_REST_URL', 'NEXT_PUBLIC_SENTRY_DSN']) vi.stubEnv(key, '')
    vi.stubEnv('DISCORD_FEEDBACK_WEBHOOK_URL', 'set')
    const body = await (await monitoring(authed('/api/monitoring'))).json()
    expect(body.missingConfig).toEqual(expect.arrayContaining(['CLERK_WEBHOOK_SIGNING_SECRET', 'UPSTASH_REDIS_REST_URL', 'NEXT_PUBLIC_SENTRY_DSN']))
    expect(body.missingConfig).not.toContain('DISCORD_FEEDBACK_WEBHOOK_URL')
    const anon = await monitoring(new NextRequest('http://localhost/api/monitoring'))
    expect(await anon.text()).not.toContain('UPSTASH')
  })
})

describe('feedback with Discord hanging', () => {
  it('gives up and says it was not sent', async () => {
    vi.stubEnv('DISCORD_FEEDBACK_WEBHOOK_URL', 'https://discord.com/api/webhooks/1/x')
    let signal: AbortSignal | undefined
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => { signal = init.signal ?? undefined; throw new DOMException('late', 'TimeoutError') })
    const { POST } = await import('@/app/api/feedback/route')
    const res = await POST(new NextRequest('http://localhost/api/feedback', {
      method: 'POST', body: JSON.stringify({ category: 'bug', title: 't', description: 'd' }),
    }))
    expect(signal).toBeDefined()
    expect(res.status).toBe(502)
    expect(mockLog.error).toHaveBeenCalled()
  })
})
