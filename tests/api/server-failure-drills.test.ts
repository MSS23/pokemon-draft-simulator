import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * What the API answers when something behind it fails: database down, Clerk down,
 * service key missing, bad bodies, a retried request.
 */

const mockLog = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
vi.mock('@/lib/logger', () => ({ createLogger: () => mockLog }))

const clerk = vi.hoisted(() => ({
  down: false,
  userId: 'user_host' as string | null,
  deleteUser: null as null | (() => Promise<unknown>),
}))
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => {
    if (clerk.down) throw new Error('clerk-internal-host refused')
    return { userId: clerk.userId, getToken: async () => null }
  },
  currentUser: async () => null,
  clerkClient: async () => ({ users: { deleteUser: () => clerk.deleteUser!(), getUser: async () => ({}) } }),
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock('bcryptjs', () => ({ default: { hash: async () => 'hash', compare: async () => true } }))
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: { getAdvancedTeamStats: async () => null } }))
vi.mock('@/lib/ai-analysis-service', () => ({ AIAnalysisService: { analyzeTeam: () => ({ ok: true }) } }))
vi.mock('@/lib/server-format-pool', () => {
  const entries = Array.from({ length: 60 }, (_, i) => ({ id: String(i + 1), name: `mon${i + 1}`, cost: 5 }))
  const resolver = new Map(entries.flatMap((e) => [[e.name, e], [e.id, e]] as const))
  return {
    getServerFormatPool: async () => ({ ids: entries.map((e) => e.id), entries }),
    getServerSpeciesResolver: async () => resolver,
  }
})

interface Query { table: string; verb: string; calls: [string, unknown[]][] }
type Answer = { data?: unknown; error?: { message: string; code?: string } | null; count?: number | null }
const DOWN: Answer = { data: null, count: null, error: { message: 'db-internal-host: connection refused' } }
let noServiceKey = false
let answer: (q: Query) => Answer
let queries: Query[] = []
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => {
    if (noServiceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY missing')
    const run = (table: string) => {
      const q: Query = { table, verb: 'select', calls: [] }
      queries.push(q)
      const builder: object = new Proxy({}, {
        get(_t, prop: string) {
          if (prop === 'then') return (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve({ data: null, error: null, ...answer(q) }).then(ok, no)
          return (...args: unknown[]) => {
            if (['insert', 'update', 'delete', 'upsert'].includes(prop)) q.verb = prop
            q.calls.push([prop, args])
            return builder
          }
        },
      })
      return builder
    }
    return { from: run, rpc: (fn: string) => run(`rpc:${fn}`) }
  },
}))
vi.mock('@/lib/web-push', async (original) => ({ ...await original<object>(), vapidKeys: () => ({}) })) // set, so the database is asked

import { POST as createDraft } from '@/app/api/draft/create/route'
import { GET as previewDraft, POST as joinDraft } from '@/app/api/draft/join/route'
import { DELETE as deleteDraft } from '@/app/api/draft/[id]/route'
import { POST as tickDraft } from '@/app/api/draft/[id]/tick/route'
import { DELETE as deleteUser } from '@/app/api/user/delete/route'
import { GET as exportUser } from '@/app/api/user/export/route'
import { GET as guestGet, POST as guestPost } from '@/app/api/guest/session/route'
import { POST as subscribe, DELETE as unsubscribe } from '@/app/api/push/subscribe/route'
import { POST as notify } from '@/app/api/discord/notify/route'
import { POST as replay } from '@/app/api/replay/parse/route'
import { POST as analyze } from '@/app/api/ai/analyze-team/route'
import { GET as bridge } from '@/app/api/health/bridge/route'

const UUID = '11111111-1111-4111-8111-111111111111'
const req = (path: string, method = 'GET', body?: unknown) => new NextRequest(`http://localhost${path}`, {
  method, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
})
const payload = (extra: object = {}) => ({
  name: "Ash's Draft", hostName: 'Ash', teamName: 'Team Ash',
  settings: { maxTeams: 8, draftType: 'points', timeLimit: 3600, pokemonPerTeam: 6, budgetPerTeam: 100, formatId: 'vgc-reg-h' },
  ...extra,
})
const device = { endpoint: 'https://fcm.googleapis.com/fcm/send/1', auth: Buffer.alloc(16).toString('base64url') }
const room = (id = 'abc123') => ({ params: Promise.resolve({ id }) })

const routes: Record<string, () => Promise<Response>> = {
  'draft create': () => createDraft(req('/api/draft/create', 'POST', payload())),
  'draft preview': () => previewDraft(req('/api/draft/join?roomCode=abc123')),
  'draft join': () => joinDraft(req('/api/draft/join', 'POST', { roomCode: 'abc123', teamName: 'Team Ash' })),
  'draft delete': () => deleteDraft(req('/api/draft/abc123', 'DELETE'), room()),
  'draft tick': () => tickDraft(req(`/api/draft/${UUID}/tick`, 'POST'), room(UUID)),
  'user delete': () => deleteUser(),
  'user export': () => exportUser(),
  'push subscribe': () => subscribe(req('/api/push/subscribe', 'POST', { ...device, p256dh: Buffer.alloc(65).toString('base64url') })),
  'push unsubscribe': () => unsubscribe(req('/api/push/subscribe', 'DELETE', device)),
  'analyze team': () => analyze(req('/api/ai/analyze-team', 'POST', { teamId: UUID, leagueId: UUID })),
}
const needClerk: Record<string, () => Promise<Response>> = {
  ...routes,
  'guest session create': () => guestPost(req('/api/guest/session', 'POST')),
  'guest session read': () => guestGet(),
  'discord notify': () => notify(req('/api/discord/notify', 'POST', { kind: 'draft', id: UUID })),
  'replay parse': () => replay(req('/api/replay/parse', 'POST', { url: 'https://replay.pokemonshowdown.com/gen9vgc-1' })),
  'health bridge': () => bridge(),
}
delete needClerk['push unsubscribe'] // works signed out, so it never asks Clerk

async function expectCleanFailure(res: Response) {
  expect(res.status).toBeGreaterThanOrEqual(500)
  const text = await res.text()
  expect(text).not.toMatch(/internal-host|SUPABASE|Vercel|service[_ ]role/i)
  expect(JSON.parse(text)).toBeTypeOf('object')
}

beforeEach(() => {
  noServiceKey = false
  clerk.down = false
  clerk.userId = 'user_host'
  clerk.deleteUser = async () => ({})
  queries = []
  answer = () => ({ data: null })
  mockLog.error.mockClear()
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe.each(Object.keys(routes))('%s', (name) => {
  it('answers a clean 5xx when the database is down', async () => {
    answer = () => DOWN
    await expectCleanFailure(await routes[name]())
  })
  it('answers a clean 5xx when the service key is missing', async () => {
    noServiceKey = true
    await expectCleanFailure(await routes[name]())
  })
})

describe.each(Object.keys(needClerk))('%s with Clerk down', (name) => {
  it('answers a clean 5xx', async () => {
    clerk.down = true
    // The preview reads the room before it asks Clerk who is looking.
    answer = (q) => q.table === 'drafts' ? { data: { room_code: 'abc123', status: 'setup', format: 'snake', max_teams: 8, settings: {}, teams: [], participants: [] } } : {}
    await expectCleanFailure(await needClerk[name]())
  })
})

describe('deleting a draft', () => {
  it('never deletes when it cannot tell whether a league uses the draft', async () => {
    answer = (q) => q.table === 'leagues' ? DOWN : q.verb === 'select' ? { data: { id: 'd1', host_id: 'user_host', deleted_at: null } } : {}
    await expectCleanFailure(await routes['draft delete']())
    expect(queries.some((q) => q.verb === 'update')).toBe(false)
  })
})

describe('draft create, half finished or retried', () => {
  const ok = (q: Query): Answer => q.verb === 'insert' ? { data: { id: `${q.table}-1` } } : { data: [] }

  it('hides database text when the custom format cannot be saved', async () => {
    answer = (q) => q.table === 'custom_formats' ? DOWN : ok(q)
    const pokemonPricing = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`mon${i + 1}`, 5]))
    await expectCleanFailure(await createDraft(req('/api/draft/create', 'POST', payload({ customFormat: { name: 'Mine', description: '', pokemonPricing } }))))
  })

  it.each(['pokemon_tiers', 'teams', 'participants'])('removes the draft when %s cannot be saved', async (table) => {
    answer = (q) => q.table === table && q.verb === 'insert' ? { data: null, error: { message: 'violates check', code: '23514' } } : ok(q)
    await expectCleanFailure(await routes['draft create']())
    expect(queries.some((q) => q.table === 'drafts' && q.verb === 'delete')).toBe(true)
  })

  it.each(['', 'ECONNRESET', 'EPIPE', '08006', '57P01', '40003', 'PGRST003'])('never removes the draft when the last insert ends without a verdict (%s)', async (code) => {
    answer = (q) => q.table === 'participants' && q.verb === 'insert' ? { data: null, error: { message: 'lost', code } } : ok(q)
    const res = await routes['draft create']()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ pending: true })
    expect(queries.some((q) => q.verb === 'delete')).toBe(false)
  })

  const publishes = (q: Query) => q.table === 'drafts' && q.verb === 'update' && q.calls.some(([, [row]]) => (row as { is_public?: boolean } | undefined)?.is_public === true)

  it('lists a public room only once it is finished, and a retry makes up for a lost listing', async () => {
    const open = () => createDraft(req('/api/draft/create', 'POST', payload({ isPublic: true })))
    answer = (q) => publishes(q) ? DOWN : ok(q)
    const res = await open()
    expect(await res.json()).toMatchObject({ pending: true })
    expect(queries.find((q) => q.table === 'drafts' && q.verb === 'insert')!.calls[0][1][0]).toMatchObject({ is_public: false })
    expect(queries.findIndex(publishes)).toBeGreaterThan(queries.findIndex((q) => q.table === 'participants' && q.verb === 'insert'))

    queries = []
    answer = (q) => q.table === 'drafts' && q.verb === 'select' ? { data: [made([host])] } : ok(q)
    expect((await open()).status).toBe(200)
    expect(queries.find(publishes)?.calls).toContainEqual(['eq', ['id', 'd1']])
    queries = []
    expect((await routes['draft create']()).status).toBe(200) // private
    expect(queries.some(publishes)).toBe(false)
  })

  it('removes a draft whose insert was saved but whose answer was lost', async () => {
    answer = (q) => q.table === 'drafts' && q.verb === 'insert' ? { error: { message: 'TimeoutError', code: '' } } : ok(q)
    await expectCleanFailure(await routes['draft create']())
    const removal = queries.find((q) => q.table === 'drafts' && q.verb === 'delete')
    const { id } = queries.find((q) => q.table === 'drafts' && q.verb === 'insert')!.calls[0][1][0] as { id: string }
    expect(id).toBeTruthy()
    expect(removal?.calls).toContainEqual(['eq', ['id', id]])
  })

  const made = (participants: object[], ageMs = 0) => ({
    id: 'd1', room_code: 'abc123', status: 'setup', deleted_at: null, created_at: new Date(Date.now() - ageMs).toISOString(), participants,
  })
  const host = { user_id: 'user_host', team_id: 't1' }

  it('waits for the room of an identical request in flight, and drops its own copy of the custom pool', async () => {
    let reads = 0
    answer = (q) => q.table !== 'drafts' ? ok(q)
      : q.verb === 'insert' ? { error: { code: '23505', message: 'duplicate key value' } }
        : { data: [[], [made([])], [made([host])]][Math.min(reads++, 2)] }
    const pokemonPricing = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`mon${i + 1}`, 5]))
    const res = await createDraft(req('/api/draft/create', 'POST', payload({ customFormat: { name: 'Mine', description: '', pokemonPricing } })))
    expect(await res.json()).toMatchObject({ draftUuid: 'd1', teamId: 't1' })
    expect(queries.filter((q) => q.verb === 'insert').map((q) => q.table)).toEqual(['custom_formats', 'drafts'])
    expect(queries.find((q) => q.table === 'custom_formats' && q.verb === 'delete')?.calls).toContainEqual(['eq', ['id', 'custom_formats-1']])
  })

  it('keeps a room whose host was seated although the answer was lost, and answers with it', async () => {
    answer = (q) => q.table === 'participants' && q.verb === 'insert' ? { error: { message: 'TimeoutError', code: '' } }
      : q.table === 'drafts' && q.verb === 'select' && q.calls.some(([, [column]]) => column === 'id') ? { data: [made([host])] } : ok(q)
    const res = await routes['draft create']()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ draftUuid: 'd1', teamId: 't1' })
    expect(queries.some((q) => q.verb === 'delete')).toBe(false)
  })

  it('removes nothing when it cannot tell whether the host was seated', async () => {
    answer = (q) => (q.table === 'participants' && q.verb === 'insert') || (q.table === 'drafts' && q.verb === 'select' && q.calls.some(([, [column]]) => column === 'id')) ? DOWN : ok(q)
    const res = await routes['draft create']()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ pending: true })
    expect(queries.some((q) => q.verb === 'delete')).toBe(false)
  })

  it('refuses an attempt token that is not one', async () => {
    answer = ok
    expect((await createDraft(req('/api/draft/create', 'POST', payload({ attempt: 'x' })))).status).toBe(400)
  })

  it('answers a repeated request with the room the first one made', async () => {
    answer = (q) => q.table === 'drafts' && q.verb === 'select'
      ? { data: [made([host])] } : ok(q)
    const res = await routes['draft create']()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ roomCode: 'ABC123', draftId: 'abc123', draftUuid: 'd1', teamId: 't1' })
    expect(queries.some((q) => q.verb === 'insert')).toBe(false)
  })

  it('does not reuse a room whose host was never seated', async () => {
    answer = (q) => q.table === 'drafts' && q.verb === 'select' ? { data: [made([], 41_000)] } : ok(q)
    expect((await (await routes['draft create']()).json()).draftUuid).toBe('drafts-1')
  })

  it('tells two requests apart by any setting, the password included, without storing it', async () => {
    answer = ok
    const keyOf = async (extra: object) => {
      queries = []
      expect((await createDraft(req('/api/draft/create', 'POST', payload(extra)))).status).toBe(200)
      const row = queries.find((q) => q.table === 'drafts' && q.verb === 'insert')!.calls[0][1][0] as { settings: { createKey: string } }
      expect(JSON.stringify(row)).not.toContain('hunter2')
      return row.settings.createKey
    }
    const open = await keyOf({})
    expect(open).toMatch(/^[0-9a-f]{64}$/)
    expect(await keyOf({})).toBe(open)
    expect(await keyOf({ password: 'hunter2' })).not.toBe(open)
    // A reload keeps the token: the same password finds its room, a blank or another one never gets that room.
    const attempt = '11111111-1111-4111-8111-111111111111'
    const locked = await keyOf({ attempt, password: 'hunter2' })
    expect(await keyOf({ attempt, password: 'hunter2' })).toBe(locked)
    expect(new Set([locked, await keyOf({ attempt }), await keyOf({ attempt, password: 'hunter3' }), open]).size).toBe(4)
  })
})

describe('bodies and identities', () => {
  it('analyze team: 400 for a body that is not JSON', async () => {
    expect((await analyze(req('/api/ai/analyze-team', 'POST', '{nope'))).status).toBe(400)
  })

  it('tick: a guest cookie holding an account id is not that account', async () => {
    clerk.userId = null
    answer = (q) => q.table === 'participants' ? { data: { id: 'p1', team_id: 't1' } } : {}
    const request = req(`/api/draft/${UUID}/tick`, 'POST')
    request.cookies.set('guest-session-id', 'user_host')
    expect((await tickDraft(request, room(UUID))).status).toBe(401)
  })

  it('replay: stops reading a body that passes the size cap', async () => {
    let sent = 0
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      pull(c) { if (sent >= 20) return c.close(); sent++; c.enqueue(new Uint8Array(1_000_000)) },
    })))
    expect((await needClerk['replay parse']()).status).toBe(413)
    expect(sent).toBeLessThan(8)
  })
})

it('account deletion does not hang when Clerk never answers', async () => {
  vi.useFakeTimers()
  clerk.deleteUser = () => new Promise(() => {})
  const pending = deleteUser()
  await vi.advanceTimersByTimeAsync(20_000)
  expect((await pending).status).toBe(500)
}, 5000)
