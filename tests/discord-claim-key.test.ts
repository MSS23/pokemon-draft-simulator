import { describe, expect, it, vi } from 'vitest'
import { claimKey } from '@/lib/discord-dispatch'

vi.mock('next/server', () => ({ after: () => {} }))

type Row = { draft_id: string; posted_keys: string[] }

/** A fake service-role client whose RPC behaves like the SQL: claim only when the key is absent. */
function fakeDb(row: Row, rpcMissing = false) {
  const updates: unknown[] = []
  const db = {
    rpc: vi.fn(async (_fn: string, args: { p_key: string }) => {
      if (rpcMissing) return { data: null, error: { code: 'PGRST202', message: 'missing' } }
      if (row.posted_keys.includes(args.p_key)) return { data: false, error: null }
      row.posted_keys = [...row.posted_keys, args.p_key]
      return { data: true, error: null }
    }),
    from: () => ({
      update: (value: unknown) => {
        updates.push(value)
        return { eq: async () => ({ error: null }) }
      },
    }),
  }
  return { db: db as never, updates }
}

const settings = (keys: string[] = []) => ({ draft_id: 'd1', posted_keys: keys }) as never

describe('claimKey', () => {
  it('lets only one of two simultaneous dispatches claim the same key', async () => {
    const row = { draft_id: 'd1', posted_keys: [] as string[] }
    const { db } = fakeDb(row)
    // Both callers read the same stale settings (key absent) before either claims.
    const [a, b] = await Promise.all([claimKey(db, settings(), 'result:m1'), claimKey(db, settings(), 'result:m1')])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    expect(row.posted_keys).toEqual(['result:m1'])
  })

  it('refuses a key already posted without a database call', async () => {
    const { db } = fakeDb({ draft_id: 'd1', posted_keys: ['trade:t1'] })
    expect(await claimKey(db, settings(['trade:t1']), 'trade:t1')).toBe(false)
  })

  it('a claim that fails is an error, never "already posted"', async () => {
    const { db } = fakeDb({ draft_id: 'd1', posted_keys: [] })
    ;(db as unknown as { rpc: unknown }).rpc = async () => ({ data: null, error: { code: '57014', message: 'timeout' } })
    await expect(claimKey(db, settings(), 'result:m1')).rejects.toThrow('timeout')
  })

  it('falls back to the old claim while the RPC is not deployed', async () => {
    const { db, updates } = fakeDb({ draft_id: 'd1', posted_keys: [] }, true)
    expect(await claimKey(db, settings(['a']), 'fa:x')).toBe(true)
    expect(updates).toEqual([{ posted_keys: ['a', 'fa:x'] }])
  })
})
