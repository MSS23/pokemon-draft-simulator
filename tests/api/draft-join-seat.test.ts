import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

/** The route never touches the caller's participant row (wishlists hang on it): join_draft_atomic seats a spectator. A name clash gets a number. */

const h = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  participants: [] as Record<string, unknown>[],
  profileName: 'Ash',
  takenNames: [] as string[],
  teamNameTaken: false,
  rpcError: null as null | { message: string },
  names: [] as string[],
  writes: [] as string[],
  announced: vi.fn(async () => null),
}))

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'user_1' }), currentUser: async () => null }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/discord-dispatch', () => ({ afterResponse: (task: () => unknown) => { void task() }, announceLobbyJoin: h.announced }))
vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      const filters: [string, unknown][] = []
      const matches = (r: Record<string, unknown>) => filters.every(([k, v]) => r[k] === v)
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.ilike = () => q
      q.delete = () => { h.writes.push(`${table}.delete`); return q }
      q.eq = q.is = (k: string, v: unknown) => { filters.push([k, v]); return q }
      q.upsert = async () => ({ error: null })
      q.insert = async () => { h.writes.push(`${table}.insert`); return { error: null } }
      q.update = (patch: object) => {
        if (table === 'participants' && !('last_seen' in patch)) h.writes.push('participants.update')
        q.then = (resolve: (v: unknown) => void) => { h.participants.filter(matches).forEach(r => Object.assign(r, patch)); resolve({ error: null }) }
        return q
      }
      q.maybeSingle = async () => {
        if (table === 'drafts') return { data: h.draft, error: null }
        if (table === 'user_profiles') return { data: { display_name: h.profileName }, error: null }
        return { data: null, error: null }
      }
      return q
    },
    // Same rules as join_draft_atomic, in its order.
    rpc: async (_fn: string, a: { p_user_id: string; p_display_name: string; p_team_name: string; p_as_spectator: boolean }) => {
      h.names.push(a.p_display_name)
      if (h.rpcError) return { data: null, error: h.rpcError }
      const mine = h.participants.find(p => p.user_id === a.p_user_id)
      const teams = h.draft.teams as { owner_id: string }[]
      const maySit = mine && !mine.team_id && !mine.is_host && !a.p_as_spectator && h.draft.status === 'setup'
        && teams.length < (h.draft.max_teams as number) && !teams.some(t => t.owner_id === a.p_user_id)
      if (mine && !maySit) return { data: { success: true, teamId: mine.team_id, asSpectator: mine.team_id === null, rejoined: true }, error: null }
      if (h.takenNames.includes(a.p_display_name)) return { data: { success: false, error: `Username "${a.p_display_name}" is already in this draft` }, error: null }
      if (h.teamNameTaken && !a.p_as_spectator) return { data: { success: false, error: `Team name "${a.p_team_name}" is already taken` }, error: null }
      const teamId = a.p_as_spectator ? null : 'team-new'
      if (mine) { mine.team_id = teamId; return { data: { success: true, teamId, asSpectator: false, rejoined: false }, error: null } }
      h.participants.push({ draft_id: 'draft-1', user_id: a.p_user_id, team_id: teamId, is_host: false, is_admin: false })
      return { data: { success: true, teamId, asSpectator: a.p_as_spectator, rejoined: false }, error: null }
    },
  }),
}))

import { POST } from '@/app/api/draft/join/route'

const join = async (extra: object = {}) => {
  const res = await POST(new NextRequest('http://localhost/api/draft/join', {
    method: 'POST', body: JSON.stringify({ roomCode: 'abc123', teamName: 'Team Rocket', ...extra }),
  }))
  return { status: res.status, body: await res.json() }
}
const spectator = (over: object = {}) => ({ id: 'p1', draft_id: 'draft-1', user_id: 'user_1', team_id: null, is_host: false, is_admin: false, ...over })

beforeEach(() => {
  h.draft = { id: 'draft-1', has_password: false, settings: {}, status: 'setup', max_teams: 4, teams: [{ id: 't1', owner_id: 'host' }] }
  h.participants = []
  h.profileName = 'Ash'
  h.takenNames = []
  h.teamNameTaken = false
  h.rpcError = null
  h.names = []
  h.writes = []
  h.announced.mockClear()
})

describe('/api/draft/join: a spectator takes a seat', () => {
  it('gives the spectator a team and tells the host', async () => {
    h.participants = [spectator()]
    const { body } = await join()
    expect(body).toMatchObject({ teamId: 'team-new', asSpectator: false, rejoined: false })
    expect(h.participants).toEqual([spectator({ team_id: 'team-new' })])
    expect(h.writes).toEqual([])
    expect(h.announced).toHaveBeenCalledWith(expect.anything(), 'draft-1', 'team-new')
  })

  it('keeps the spectator when the team name is taken', async () => {
    h.participants = [spectator()]
    h.teamNameTaken = true
    expect((await join()).status).toBe(409)
    expect(h.participants).toEqual([spectator()])
    expect(h.announced).not.toHaveBeenCalled()
  })

  it('keeps the spectator when the database call fails', async () => {
    h.participants = [spectator()]
    h.rpcError = { message: 'timeout' }
    expect((await join()).status).toBe(500)
    expect(h.participants).toEqual([spectator()])
  })

  it.each([
    ['a started draft', { status: 'active' }, {}, {}],
    ['a full draft', { max_teams: 1 }, {}, {}],
    ['a legacy team owner without a team_id', { teams: [{ id: 't9', owner_id: 'user_1' }] }, {}, {}],
    ['the host', {}, { is_host: true }, {}],
    ['a spectator join', {}, {}, { asSpectator: true }],
  ])('leaves the row alone for %s', async (_name, draft, row, body) => {
    Object.assign(h.draft, draft)
    h.participants = [spectator(row)]
    expect((await join(body)).body).toMatchObject({ asSpectator: true, rejoined: true })
    expect(h.participants).toEqual([spectator(row)])
    expect(h.announced).not.toHaveBeenCalled()
  })

  it('checks the password before touching the row', async () => {
    h.draft.has_password = true
    h.participants = [spectator()]
    expect((await join()).status).toBe(401)
    expect(h.participants).toEqual([spectator()])
  })
})

describe('/api/draft/join: duplicate display name', () => {
  it('retries with a number', async () => {
    h.takenNames = ['Ash', 'Ash (2)']
    const { status, body } = await join()
    expect([status, body.displayName]).toEqual([200, 'Ash (3)'])
  })

  it('stays within 50 characters and stops after nine names', async () => {
    h.profileName = 'x'.repeat(50)
    h.takenNames = [h.profileName, ...Array.from({ length: 20 }, (_, i) => `${'x'.repeat(46)} (${i + 2})`)]
    expect((await join()).status).toBe(400)
    expect(h.names).toHaveLength(9)
    expect(Math.max(...h.names.map(n => n.length))).toBe(50)
  })

  it('does not retry a taken team name', async () => {
    h.teamNameTaken = true
    await join()
    expect(h.names).toEqual(['Ash'])
  })
})

it('does not announce a rejoin or a new spectator', async () => {
  await join({ asSpectator: true })
  h.participants = [spectator({ team_id: 't2' })]
  expect((await join()).body).toMatchObject({ teamId: 't2', rejoined: true })
  expect(h.announced).not.toHaveBeenCalled()
})
