import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let missing: string[] = []
let dbError: { message: string } | null = null
vi.mock('@/lib/env', () => ({ reportMissingServerEnv: () => missing }))
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ limit: async () => ({ data: [], error: dbError }) }) }) },
}))

import { GET } from '@/app/api/health/route'

describe('GET /api/health', () => {
  beforeEach(() => {
    missing = []
    dbError = null
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('healthy and cacheable when config is complete', async () => {
    const res = await GET()
    const body = await res.json()
    expect(body.status).toBe('healthy')
    expect(body.config).toBeUndefined()
    expect(res.headers.get('Cache-Control')).toContain('s-maxage')
  })

  it('503 when the database does not answer, so an uptime monitor notices', async () => {
    dbError = { message: 'down' }
    const res = await GET()
    expect(res.status).toBe(503)
    expect((await res.json()).status).toBe('unhealthy')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })

  it('never waits for another site', async () => {
    await GET()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('degraded without naming the variables when a server secret is missing', async () => {
    missing = ['CRON_SECRET']
    const res = await GET()
    const text = await res.text()
    const body = JSON.parse(text)
    expect(res.status).toBe(200)
    expect(body.status).toBe('degraded')
    expect(body.config).toBe('missing')
    expect(text).not.toContain('CRON_SECRET')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })
})
