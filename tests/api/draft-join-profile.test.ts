import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/** L9: a brand-new Clerk user joins with their Clerk name and gets a profile row. */

const h = vi.hoisted(() => ({
  clerkUser: null as null | Record<string, unknown>,
  profile: null as null | { display_name: string },
  upserts: [] as Array<{ row: unknown; opts: unknown }>,
  rpcArgs: [] as Array<Record<string, unknown>>,
  draftError: null as null | { message: string },
}))

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_3abcdefXYZ' }),
  currentUser: async () => h.clerkUser,
}))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'ilike', 'is']) builder[m] = () => builder
      builder.maybeSingle = async () => {
        if (table === 'drafts') return { data: h.draftError ? null : { id: 'draft-1', has_password: false, settings: {} }, error: h.draftError }
        if (table === 'user_profiles') return { data: h.profile, error: null }
        return { data: null, error: null }
      }
      builder.upsert = async (row: unknown, opts: unknown) => { h.upserts.push({ row, opts }); return { error: null } }
      return builder
    },
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      h.rpcArgs.push(args)
      return { data: { success: true, teamId: 'team-1', asSpectator: false }, error: null }
    },
  }),
}))

import { POST } from '@/app/api/draft/join/route'

const join = () => POST(new NextRequest('http://localhost/api/draft/join', {
  method: 'POST',
  body: JSON.stringify({ roomCode: 'abc123', teamName: 'Team Rocket' }),
}))

describe('/api/draft/join display name + profile (L9)', () => {
  beforeEach(() => {
    h.clerkUser = null
    h.profile = null
    h.upserts = []
    h.rpcArgs = []
    h.draftError = null
  })

  it.each([null, [], { roomCode: 123 }, { roomCode: 'abc123', teamName: {} }, { roomCode: 'abc123', password: 12 }, { roomCode: 'abc123', asSpectator: 'yes' }])('rejects malformed join details: %j', async body => {
    const res = await POST(new NextRequest('http://localhost/api/draft/join', { method: 'POST', body: JSON.stringify(body) }))
    expect(res.status).toBe(400)
    expect(h.rpcArgs).toEqual([])
  })

  it('reports a temporary lookup failure without claiming the room is missing', async () => {
    h.draftError = { message: 'private database failure' }
    const res = await join()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'Could not load this draft. Please try again.' })
    expect(h.rpcArgs).toEqual([])
  })

  it('uses the Clerk username, never Player-user_3, and creates the missing profile', async () => {
    h.clerkUser = { username: 'ashk', firstName: 'Ash', lastName: 'Ketchum', primaryEmailAddress: { emailAddress: 'ash@example.com' } }
    const res = await join()
    expect(res.status).toBe(200)
    expect(h.rpcArgs[0].p_display_name).toBe('ashk')
    expect(h.upserts).toEqual([{ row: { user_id: 'user_3abcdefXYZ', display_name: 'ashk' }, opts: { onConflict: 'user_id', ignoreDuplicates: true } }])
  })

  it('falls back to "Player" (not an id slice) when Clerk has no name or email', async () => {
    await join()
    expect(h.rpcArgs[0].p_display_name).toBe('Player')
    expect(String(h.rpcArgs[0].p_display_name)).not.toMatch(/user_/)
  })

  it('keeps an existing profile name and does not rewrite the row', async () => {
    h.profile = { display_name: 'Misty' }
    h.clerkUser = { username: 'ashk' }
    await join()
    expect(h.rpcArgs[0].p_display_name).toBe('Misty')
    expect(h.upserts).toEqual([])
  })
})
