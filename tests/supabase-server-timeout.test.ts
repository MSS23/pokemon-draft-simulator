// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

/** A database that accepts the connection and never answers must not hold a request open. */

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ getToken: async () => null }) }))

let server: Server
beforeAll(async () => {
  server = createServer(() => { /* never answers */ })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service')
  vi.resetModules()
})
afterAll(() => { server.closeAllConnections(); server.close(); vi.unstubAllEnvs() })

it('turns a hung query into an { error } for both server clients', async () => {
  const real = AbortSignal.timeout.bind(AbortSignal)
  const asked: number[] = []
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { asked.push(ms); return real(50) })
  const { createServiceRoleClient, createClerkSupabaseClientServer } = await import('@/lib/supabase-server')
  for (const db of [createServiceRoleClient(), await createClerkSupabaseClientServer()]) {
    const { data, error } = await db.from('drafts').select('id').limit(1)
    expect(data).toBeNull()
    expect(error).toBeTruthy()
  }
  expect(asked).toEqual([10_000, 10_000])
}, 5000)
