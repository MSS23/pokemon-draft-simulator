import { beforeEach, describe, expect, it, vi } from 'vitest'

/** GET /api/draft/[id]/auto-picks: the caller's own private records, nobody else's. */
let user: string | null = null
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: user }) }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))

const D = '11111111-1111-1111-1111-111111111111'
const rows = [
  { user_id: 'user_a', notebook_key: `auto-pick:${D}:p1`, book: { reason: 'auto_draft', source: 'queue' } },
  { user_id: 'user_a', notebook_key: `auto-pick:${D}:p2`, book: { reason: 'timeout', source: 'made-up' } },
  { user_id: 'user_a', notebook_key: `auto-pick:${D}:p3`, book: { reason: 'nonsense' } },
  { user_id: 'user_a', notebook_key: 'auto-pick:other-draft:p4', book: { reason: 'timeout' } },
  { user_id: 'user_a', notebook_key: `league:${D}`, book: { games: [] } },
  { user_id: 'user_b', notebook_key: `auto-pick:${D}:p5`, book: { reason: 'timeout', source: 'queue' } },
]
let fail = false
const from = vi.fn((table: string) => {
  let found = table === 'private_game_notes' ? rows : []
  const b = {
    select: () => b,
    eq: (col: 'user_id', value: string) => { found = found.filter(r => r[col] === value); return b },
    like: async (col: 'notebook_key', pattern: string) => ({ data: fail ? null : found.filter(r => r[col].startsWith(pattern.replace(/%$/, ''))), error: fail ? { message: 'secret detail' } : null }),
  }
  return b
})
vi.mock('@/lib/supabase-server', () => ({ createServiceRoleClient: () => ({ from }) }))

import { GET } from '@/app/api/draft/[id]/auto-picks/route'
const get = (id = D) => GET(new Request(`http://localhost/api/draft/${id}/auto-picks`), { params: Promise.resolve({ id }) })

describe('/api/draft/[id]/auto-picks', () => {
  beforeEach(() => { user = null; fail = false; from.mockClear() })

  it('refuses callers who are not signed in, and ids with wildcards, without a read', async () => {
    expect((await get()).status).toBe(401)
    user = 'user_a'
    expect((await get('%')).status).toBe(400)
    expect(from).not.toHaveBeenCalled()
  })

  it('returns only the caller\'s own well-formed records of this draft, uncached', async () => {
    user = 'user_a'
    const res = await get()
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ picks: [{ pickId: 'p1', reason: 'auto_draft', source: 'queue' }, { pickId: 'p2', reason: 'timeout' }] })
  })

  it('gives a rival nothing about another team', async () => {
    user = 'user_c'
    expect(await (await get()).json()).toEqual({ picks: [] })
  })

  it('reports a database error without its text', async () => {
    user = 'user_a'; fail = true
    const res = await get()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'Auto-picks unavailable' })
  })
})
