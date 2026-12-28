import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/** GET /api/draft/join room preview: exposes the competitive format name for the invite card. */

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, error: null as null | { message: string } }))

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: null }), currentUser: async () => null }))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from() {
      const builder: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'ilike', 'is']) builder[m] = () => builder
      builder.maybeSingle = async () => ({
        data: {
          room_code: 'abc123', status: 'setup', format: 'snake', max_teams: 8, has_password: false,
          settings: h.settings, teams: [{ id: 't1' }], participants: [],
        },
        error: h.error,
      })
      return builder
    },
  }),
}))

import { GET } from '@/app/api/draft/join/route'

const preview = async () =>
  (await GET(new NextRequest('http://localhost/api/draft/join?roomCode=ABC123'))).json()

describe('GET /api/draft/join preview', () => {
  beforeEach(() => { h.settings = {}; h.error = null })

  it('reports a temporary lookup failure without returning a misleading preview', async () => {
    h.error = { message: 'internal database error' }
    const res = await GET(new NextRequest('http://localhost/api/draft/join?roomCode=ABC123'))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'Could not load this draft. Please try again.' })
  })

  it('returns the format name for a known formatId', async () => {
    h.settings = { formatId: 'vgc-reg-h' }
    const body = await preview()
    expect(typeof body.formatName).toBe('string')
    expect(body.formatName.length).toBeGreaterThan(0)
    expect(body.currentTeams).toBe(1)
    expect(body.status).toBe('waiting')
  })

  it('returns null for a missing or unknown formatId', async () => {
    expect((await preview()).formatName).toBeNull()
    h.settings = { formatId: 'not-a-format' }
    expect((await preview()).formatName).toBeNull()
  })
})
