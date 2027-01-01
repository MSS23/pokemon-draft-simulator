import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/** POST /api/draft/[id]/tick: CRON_SECRET or a participant session only. */

let currentUser: string | null = null
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: currentUser }),
}))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

const tick = vi.fn()
vi.mock('@/lib/draft-tick', () => ({ processDraftTick: (id: string) => tick(id) }))

let participants: string[] = []
let teamOf: Record<string, string | null> = {}
let participantError: { message: string } | null = null
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from() {
      let userId = ''
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.limit = () => builder
      builder.eq = (col: string, val: string) => { if (col === 'user_id') userId = val; return builder }
      builder.maybeSingle = async () => ({ data: participantError ? null : participants.includes(userId) ? { id: `p-${userId}`, team_id: teamOf[userId] ?? null } : null, error: participantError })
      return builder
    },
  }),
}))

import { POST } from '@/app/api/draft/[id]/tick/route'

const DRAFT = '11111111-1111-1111-1111-111111111111'
function callTick(headers: Record<string, string> = {}, guestCookie?: string) {
  const req = new NextRequest(`http://localhost/api/draft/${DRAFT}/tick`, { method: 'POST', headers })
  // happy-dom strips a literal Cookie header, so set it through the cookie API.
  if (guestCookie) req.cookies.set('guest-session-id', guestCookie)
  return POST(req, { params: Promise.resolve({ id: DRAFT }) })
}

describe('/api/draft/[id]/tick auth', () => {
  beforeEach(() => {
    currentUser = null
    participantError = null
    participants = ['user_host', 'guest-abc']
    teamOf = {}
    process.env.CRON_SECRET = 'cron-secret'
    tick.mockResolvedValue({ draftId: DRAFT, action: 'none', detail: 'raw rpc error text' })
  })

  it('rejects callers with no session', async () => {
    expect((await callTick()).status).toBe(401)
    expect(tick).not.toHaveBeenCalled()
  })

  it('rejects signed-in non-participants', async () => {
    currentUser = 'user_stranger'
    expect((await callTick()).status).toBe(403)
    expect(tick).not.toHaveBeenCalled()
  })

  it('ticks for a participant and hides raw detail', async () => {
    currentUser = 'user_host'
    const res = await callTick()
    expect(res.status).toBe(200)
    expect(tick).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ draftId: DRAFT, action: 'none' })
  })

  it('allows retry after a temporary participant lookup failure', async () => {
    currentUser = 'user_host'
    participantError = { message: 'database temporarily unavailable' }
    const failed = await callTick()
    expect(failed.status).toBe(500)
    expect(await failed.json()).toEqual({ error: 'Tick failed' })
    expect(tick).not.toHaveBeenCalled()
    participantError = null
    expect((await callTick()).status).toBe(200)
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('keeps the auto-picked species name for the client toast', async () => {
    currentUser = 'user_host'
    tick.mockResolvedValue({ draftId: DRAFT, action: 'auto_picked', detail: 'Pikachu' })
    expect((await (await callTick()).json()).detail).toBe('Pikachu')
  })

  it('returns the committed pick, so a notice never depends on whose turn it is by then', async () => {
    currentUser = 'user_host'
    tick.mockResolvedValue({ draftId: DRAFT, action: 'auto_picked', detail: 'Pikachu', turn: 4, pickId: 'pick-4', teamId: 'A', pokemonId: '25', source: 'queue', reason: 'timeout' })
    expect(await (await callTick()).json()).toEqual({ draftId: DRAFT, action: 'auto_picked', detail: 'Pikachu', turn: 4, pickId: 'pick-4', teamId: 'A', pokemonId: '25' })
  })

  it('says where a queued pick came from to the participant whose queue it was only', async () => {
    participants = ['picker', 'coowner', 'rival', 'spectator']
    teamOf = { picker: 'A', coowner: 'A', rival: 'B', spectator: null }
    const toast = { draftId: DRAFT, action: 'auto_picked', detail: 'Pikachu', turn: 4, teamId: 'A' }
    tick.mockResolvedValue({ ...toast, source: 'queue', reason: 'timeout', participantId: 'p-picker' })
    const bodyFor = async (user: string | null, headers?: Record<string, string>) => { currentUser = user; return (await callTick(headers)).json() }
    expect(await bodyFor('picker')).toEqual({ ...toast, source: 'queue', reason: 'timeout' })
    expect(await bodyFor('coowner')).toEqual({ ...toast, reason: 'timeout' })
    for (const other of ['rival', 'spectator']) expect(await bodyFor(other)).toEqual(toast)
    expect(await bodyFor(null, { authorization: 'Bearer cron-secret' })).toEqual(toast)
    // Anyone can send a guest cookie with the picking team's participant id.
    currentUser = null
    participants.push('guest-picker')
    teamOf['guest-picker'] = 'A'
    expect(await (await callTick({}, 'guest-picker')).json()).toEqual(toast)
    expect((await callTick({}, 'picker')).status).toBe(401) // an account id in the cookie is nobody
    // A fallback pick came from nobody's queue: the whole team may know.
    tick.mockResolvedValue({ ...toast, source: 'best_available', reason: 'timeout' })
    for (const owner of ['picker', 'coowner']) expect(await bodyFor(owner)).toEqual({ ...toast, source: 'best_available', reason: 'timeout' })
    expect(await bodyFor('rival')).toEqual(toast)
    // A result without a team never matches a spectator, who has none either.
    tick.mockResolvedValue({ ...toast, teamId: undefined, source: 'queue' })
    expect(await bodyFor('spectator')).not.toHaveProperty('source')
  })

  it.each(['none', 'not_expired'])('answers "%s" to everyone but the queue\'s owner when only a queue can have made the pick', async publicAction => {
    participants = ['picker', 'coowner', 'rival', 'spectator', 'guest-picker']
    teamOf = { picker: 'A', coowner: 'A', 'guest-picker': 'A', rival: 'B', spectator: null }
    const own = { draftId: DRAFT, action: 'auto_picked', detail: 'Pikachu', turn: 4, pickId: 'pick-4', teamId: 'A', pokemonId: '25', source: 'queue', reason: 'auto_draft' }
    tick.mockResolvedValue({ ...own, publicAction, participantId: 'p-picker' })
    const idle = { draftId: DRAFT, action: publicAction }
    for (const user of ['coowner', 'rival', 'spectator']) {
      currentUser = user
      expect(await (await callTick()).json()).toEqual(idle)
    }
    currentUser = null
    expect(await (await callTick({}, 'guest-picker')).json()).toEqual(idle)
    expect(await (await callTick({ authorization: 'Bearer cron-secret' })).json()).toEqual(idle)
    currentUser = 'picker'
    expect(await (await callTick()).json()).toEqual(own)
    // Even when the queue belongs to a guest, whose cookie proves nothing.
    tick.mockResolvedValue({ ...own, publicAction, participantId: 'p-guest-picker' })
    currentUser = null
    expect(await (await callTick({}, 'guest-picker')).json()).toEqual(idle)
  })

  it('accepts a guest cookie participant (spectators included)', async () => {
    expect((await callTick({}, 'guest-abc')).status).toBe(200)
  })

  it('accepts the cron secret without a session', async () => {
    expect((await callTick({ authorization: 'Bearer cron-secret' })).status).toBe(200)
    expect((await callTick({ authorization: 'Bearer wrong' })).status).toBe(401)
  })
})
