import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

/** Cron sweep auth (CRON_SECRET) and soft-deleted draft filtering. */

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
const processDraftTick = vi.fn(async (id: string) => ({ draftId: id, action: 'none' }))
vi.mock('@/lib/draft-tick', () => ({ processDraftTick: (id: string) => processDraftTick(id) }))

const queries: string[][] = []
let activeCount = 1
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from() {
      const q: string[] = []
      queries.push(q)
      const builder: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'order', 'range']) {
        builder[m] = (...args: unknown[]) => {
          q.push(`${m}(${args.filter((a) => a === null || typeof a !== 'object').join(',')})`)
          return builder
        }
      }
      builder.then = (resolve: (v: unknown) => void) => resolve({ data: [{ id: 'd1' }], count: activeCount, error: null })
      return builder
    },
  }),
}))

import { GET } from '@/app/api/cron/draft-tick/route'
import { DRAFT_TICK_CRON_INTERVAL_MS, MAX_DRAFTS_PER_RUN, selectDraftTickPage } from '@/lib/draft-tick-page'

const call = (authorization?: string) => GET(new NextRequest('http://localhost/api/cron/draft-tick', {
  headers: authorization ? { authorization } : {},
}))

beforeEach(() => {
  queries.length = 0
  activeCount = 1
  processDraftTick.mockClear()
})
afterEach(() => { vi.unstubAllEnvs() })

describe('/api/cron/draft-tick', () => {
  it('returns 503 when CRON_SECRET is unset', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await call('Bearer anything')).status).toBe(503)
    expect(processDraftTick).not.toHaveBeenCalled()
  })

  it('returns 401 for a missing or wrong bearer token', async () => {
    vi.stubEnv('CRON_SECRET', 's')
    expect((await call()).status).toBe(401)
    expect((await call('Bearer wrong')).status).toBe(401)
    expect(processDraftTick).not.toHaveBeenCalled()
  })

  it('sweeps with the correct bearer, in one query, without deleted drafts', async () => {
    vi.stubEnv('CRON_SECRET', 's')
    const res = await call('Bearer s')
    expect(res.status).toBe(200)
    expect(processDraftTick).toHaveBeenCalledWith('d1')
    expect(queries).toHaveLength(1)
    for (const q of queries) expect(q).toContain('is(deleted_at,)')
  })

  // The old pager used floor(now / 60_000) % pageCount. A */5 schedule steps
  // that index by 5, so five pages stay on page 0 and ten pages only see 0 and 5.
  it('visits every page across 20 successive five-minute runs', () => {
    const start = Date.UTC(2026, 0, 1, 0, 0, 0)
    for (const pages of [5, 10]) {
      const seen = new Set<number>()
      for (let i = 0; i < 20; i++) {
        const selected = selectDraftTickPage(start + i * DRAFT_TICK_CRON_INTERVAL_MS, pages * MAX_DRAFTS_PER_RUN)
        expect(selected.pageCount).toBe(pages)
        expect(selected.rangeStart).toBe(selected.page * MAX_DRAFTS_PER_RUN)
        seen.add(selected.page)
      }
      expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: pages }, (_, i) => i))
    }
  })

  // Any page count, not just 5 and 10: one full cycle of pageCount runs visits
  // each page exactly once, whatever wall-clock slot the cycle starts in.
  it('visits each page exactly once per cycle for page counts 1-20', () => {
    for (const startSlot of [0, 3, 7]) {
      const start = Date.UTC(2026, 0, 1, 0, 0, 0) + startSlot * DRAFT_TICK_CRON_INTERVAL_MS
      for (let pages = 1; pages <= 20; pages++) {
        const visited = Array.from({ length: pages }, (_, i) =>
          selectDraftTickPage(start + i * DRAFT_TICK_CRON_INTERVAL_MS, pages * MAX_DRAFTS_PER_RUN).page
        )
        expect([...visited].sort((a, b) => a - b)).toEqual(Array.from({ length: pages }, (_, i) => i))
      }
    }
  })

  it('asks the database for the page selected for that five-minute slot', async () => {
    vi.stubEnv('CRON_SECRET', 's')
    const now = Date.UTC(2026, 0, 1, 0, 25, 0)
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now)
    activeCount = 10 * MAX_DRAFTS_PER_RUN
    const selected = selectDraftTickPage(now, activeCount)

    try {
      const res = await call('Bearer s')
      expect(res.status).toBe(200)
      await expect(res.json()).resolves.toMatchObject({
        page: selected.page + 1,
        pageCount: selected.pageCount,
        totalActive: activeCount,
      })
      const rangeCall = queries.flat().findLast((entry) => entry.startsWith('range('))
      for (const q of queries) expect(q).toContain('is(deleted_at,)')
      expect(rangeCall).toBe(`range(${selected.rangeStart},${selected.rangeStart + MAX_DRAFTS_PER_RUN - 1})`)
    } finally {
      nowSpy.mockRestore()
    }
  })
})
