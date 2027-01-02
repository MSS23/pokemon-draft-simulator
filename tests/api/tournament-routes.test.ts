import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createTournament, reportMatchResult, startTournament, type Tournament } from '@/lib/tournament-service'

/**
 * Knockout tournament API routes: dual confirmation (F-01), bracket CAS (F-02),
 * idempotent next-round sync (F-03), host-only create-from-draft with
 * reconcile (F-04), and start closing the lobby first (F-05).
 */

let currentUser = 'host'
let clerkDown = false
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => { if (clerkDown) throw new Error('clerk down'); return { userId: currentUser } },
}))
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

// ---- tiny in-memory PostgREST fake ----------------------------------------
type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let ops: string[]
let tick = 0
let beforeUpdate: ((table: string) => void) | null
let failUpsert: string | null
let noServiceKey = false
let failSelect: string | null = null
let failInsert: string | null = null
/** Fails the nth call (1 = first) of an operation on a table. `saved`: the write went through, only its answer was lost. */
let fault: ((table: string, op: string, nth: number) => { message: string; code?: string; saved?: boolean } | null | undefined) | null = null
let calls: Record<string, number> = {}

const conflictKeys: Record<string, string[]> = {
  league_teams: ['league_id', 'team_id'],
  matches: ['league_id', 'week_number', 'home_team_id', 'away_team_id'],
}

function query(table: string) {
  let op: 'select' | 'update' | 'insert' | 'upsert' | 'delete' = 'select'
  let payload: Row | Row[] | null = null
  let returning = false
  const filters: Array<(r: Row) => boolean> = []
  const b: Record<string, unknown> = {}
  const chain = (fn: () => void) => (...args: unknown[]) => { void args; fn(); return b }
  b.select = (...args: unknown[]) => { void args; if (op !== 'select') returning = true; return b }
  b.eq = (col: string, val: unknown) => {
    const [json, key] = col.split('->>')
    filters.push(r => (key ? (r[json] as Row | undefined)?.[key] : r[col]) === val)
    return b
  }
  b.gte = (col: string, val: string) => { filters.push(r => String(r[col]) >= val); return b }
  b.neq = (col: string, val: unknown) => { filters.push(r => r[col] !== val); return b }
  b.in = (col: string, vals: unknown[]) => { filters.push(r => vals.includes(r[col])); return b }
  b.is = (col: string, val: unknown) => { filters.push(r => (r[col] ?? null) === val); return b }
  let newestFirst = false
  b.order = (_col: string, opts?: { ascending?: boolean }) => { newestFirst = opts?.ascending === false; return b }
  b.limit = chain(() => {})
  b.update = (p: Row) => { op = 'update'; payload = p; return b }
  b.insert = (p: Row | Row[]) => { op = 'insert'; payload = p; return b }
  b.upsert = (p: Row[]) => { op = 'upsert'; payload = p; return b }
  b.delete = () => { op = 'delete'; return b }

  const run = (): { data: Row[] | null; error: { message: string; code?: string } | null } => {
    const nth = calls[`${table}.${op}`] = (calls[`${table}.${op}`] ?? 0) + 1
    const failure = fault?.(table, op, nth)
    if (!failure) return apply()
    if (failure.saved) apply()
    return { data: null, error: { message: failure.message, code: failure.code } }
  }
  const apply = (): { data: Row[] | null; error: { message: string; code?: string } | null } => {
    const rows = (tables[table] ??= [])
    const match = (r: Row) => filters.every(f => f(r))
    ops.push(`${table}.${op}`)
    if (op === 'select' && failSelect === table) return { data: null, error: { message: 'lookup failed' } }
    if (op === 'select') {
      const found = rows.filter(match).map(r => structuredClone(r))
      if (table === 'drafts') for (const d of found) d.leagues = (tables.leagues ?? []).filter(l => l.draft_id === d.id)
      if (newestFirst) found.reverse()
      return { data: found, error: null }
    }
    if (op === 'update') {
      beforeUpdate?.(table)
      const hit = rows.filter(match)
      for (const r of hit) {
        Object.assign(r, structuredClone(payload))
        if (table === 'leagues') r.updated_at = `t${++tick}` // update trigger
      }
      ops.push(`${table}.update:${hit.length}:${JSON.stringify(payload)}`)
      return { data: returning ? hit.map(r => ({ ...r })) : null, error: null }
    }
    if (op === 'insert') {
      if (failInsert === table) return { data: null, error: { message: 'violates foreign key constraint', code: '23503' } }
      const list = (Array.isArray(payload) ? payload : [payload!]).map(p => ({ id: `${table}-${rows.length + 1}`, created_at: new Date(Date.now() + ++tick).toISOString(), updated_at: `t${tick}`, ...p }))
      const taken = (row: Row) => rows.some(r => table === 'drafts' ? r.room_code === row.room_code || r.id === row.id
        : table === 'leagues' && row.league_type === 'knockout' && r.league_type === 'knockout' && r.draft_id === row.draft_id)
      if (list.some(taken)) return { data: null, error: { code: '23505', message: 'duplicate key value' } }
      rows.push(...list)
      return { data: list, error: null }
    }
    if (op === 'upsert') {
      if (failUpsert === table) return { data: null, error: { message: 'boom' } }
      const keys = conflictKeys[table]
      for (const p of payload as Row[]) {
        if (!rows.some(r => keys.every(k => r[k] === p[k]))) rows.push({ id: `${table}-${rows.length + 1}`, ...p })
      }
      return { data: null, error: null }
    }
    tables[table] = rows.filter(r => !match(r))
    return { data: null, error: null }
  }
  b.maybeSingle = async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error } }
  b.single = b.maybeSingle
  b.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
    try { resolve(run()) } catch (e) { reject(e) }
  }
  return b
}

vi.mock('@/lib/supabase-server', () => ({
  createServiceRoleClient: () => {
    if (noServiceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY missing')
    // merge_draft_settings is "not installed", so the route takes the compare-and-set path on the tables.
    return { from: (t: string) => query(t), rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'no function' } }) }
  },
}))

import { POST as report } from '@/app/api/tournament/report/route'
import { POST as start } from '@/app/api/tournament/start/route'
import { POST as createFromDraft } from '@/app/api/tournament/create-from-draft/route'
import { POST as createLobby, maxDuration } from '@/app/api/tournament/create/route'

const LEAGUE = '11111111-1111-4111-8111-111111111111'
const DRAFT = '22222222-2222-4222-8222-222222222222'
const M1 = '33333333-3333-4333-8333-333333333331'
const M2 = '33333333-3333-4333-8333-333333333332'

const post = (handler: (r: NextRequest) => Promise<Response>, body: unknown) =>
  handler(new NextRequest('http://localhost/api/tournament/x', { method: 'POST', body: JSON.stringify(body) }))

function fourPlayerBracket(): Tournament {
  const participants = ['A', 'B', 'C', 'D'].map((id, i) => ({ id, teamId: id, name: `Team ${id}`, seed: i + 1 }))
  return startTournament(createTournament('Cup', 'single-elimination', participants))
}

function seedReportFixture() {
  const tournament = fourPlayerBracket()
  const [semi1, semi2] = tournament.rounds[0].matches
  const matchRow = (id: string, m: typeof semi1) => ({
    id, league_id: LEAGUE, week_number: 1,
    home_team_id: m.participant1!.teamId, away_team_id: m.participant2!.teamId,
    status: 'scheduled', winner_team_id: null, home_score: 0, away_score: 0,
  })
  tables = {
    leagues: [{ id: LEAGUE, draft_id: DRAFT, status: 'active', updated_at: 't0',
      settings: { commissionerId: 'host', matchFormat: 'best_of_3', tournament: JSON.parse(JSON.stringify(tournament)) } }],
    matches: [matchRow(M1, semi1), matchRow(M2, semi2)],
    teams: ['A', 'B', 'C', 'D'].map(id => ({ id, owner_id: `owner-${id}`, draft_id: DRAFT })),
    drafts: [{ id: DRAFT, host_id: 'host', status: 'completed' }],
    league_teams: [],
  }
  return { tournament, semi1, semi2 }
}

const storedBracket = () => (tables.leagues[0].settings as { tournament: Tournament }).tournament
const row = (id: string) => tables.matches.find(m => m.id === id)!

beforeEach(() => {
  failInsert = null
  fault = null
  calls = {}
  clerkDown = false
  ops = []
  beforeUpdate = null
  failUpsert = null
  noServiceKey = false
  failSelect = null
  currentUser = 'host'
})

const LOST = { message: 'TimeoutError', saved: true }
const DOWN = { message: 'db-internal-host: connection refused' }

describe.each([
  ['create', createLobby, { name: 'Cup', formatId: 'reg_h', tournamentType: 'single-elimination', matchFormat: 'best_of_3', hostName: 'Host' }],
  ['create-from-draft', createFromDraft, { draftId: DRAFT, name: 'Cup' }],
  ['start', start, { leagueId: LEAGUE }],
  ['report', report, { leagueId: LEAGUE, matchId: M1, winnerId: 'A', score: { home: 2, away: 0 } }],
] as const)('%s, when something is down', (_name, handler, body) => {
  const expectClean = async (res: Response) => {
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.text()).not.toMatch(/internal-host|SUPABASE|Vercel|service[_ ]role/i)
  }
  beforeEach(() => { tables = {} })

  it('answers cleanly when Clerk is down', async () => {
    clerkDown = true
    await expectClean(await post(handler, body))
  })
  it('answers cleanly when the service key is missing', async () => {
    noServiceKey = true
    await expectClean(await post(handler, body))
  })
  it('answers cleanly when the database is down', async () => {
    fault = () => DOWN
    await expectClean(await post(handler, body))
  })
  it('refuses a body that is null', async () => {
    expect((await post(handler, null)).status).toBe(400)
  })
})

describe('insertRoom after a lost answer', () => {
  it('removes only the row it made itself, never another room of the host', async () => {
    tables = { drafts: [{ id: 'other', host_id: 'host', room_code: 'abc123', status: 'active' }], teams: [], leagues: [] }
    fault = (t, op) => t === 'drafts' && op === 'insert' ? LOST : null
    await post(createLobby, { name: 'Cup', formatId: 'reg_h', tournamentType: 'single-elimination', matchFormat: 'best_of_3', hostName: 'Host' })
    expect(tables.drafts.map(d => d.id)).toEqual(['other'])
  })
})

describe('/api/tournament/report', () => {
  const win = (score: unknown = { home: 2, away: 0 }) => {
    const winnerId = storedBracket().rounds[0].matches[0].participant1!.teamId
    return post(report, { leagueId: LEAGUE, matchId: M1, winnerId, score })
  }

  it.each(['leagues', 'matches', 'drafts'])('does not call a failed %s read "not found" or "not allowed"', async table => {
    seedReportFixture()
    ;(tables.leagues[0].settings as Row).commissionerId = null
    fault = (t, op) => t === table && op === 'select' ? DOWN : null
    expect((await win()).status).toBe(500)
    expect(row(M1).status).toBe('scheduled')
  })

  it('does not call the tournament missing when the re-read after a lost race fails', async () => {
    seedReportFixture()
    beforeUpdate = table => { if (table === 'leagues') tables.leagues[0].updated_at = 'raced' }
    fault = (t, op, nth) => t === 'leagues' && op === 'select' && nth === 2 ? DOWN : null
    expect((await win()).status).toBe(500)
  })

  it.each([{ home: -1, away: 0 }, { home: 1.5, away: 0 }])('refuses the score %j', async score => {
    seedReportFixture()
    expect((await win(score)).status).toBe(400)
  })

  it('a double click advances the winner once', async () => {
    seedReportFixture()
    const answers = await Promise.all([win(), win()])
    expect(answers.map(a => a.status)).toEqual([200, 200])
    const { rounds } = storedBracket()
    expect(rounds[1].matches[0].participant2).toBeFalsy()
    expect(rounds[0].matches[0].winner!.wins).toBe(1)
  })

  it('refuses another score for a match the bracket already holds, so both keep showing the same', async () => {
    seedReportFixture()
    expect((await win()).status).toBe(200)
    const res = await win({ home: 2, away: 1 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('2-0')
    expect(row(M1)).toMatchObject({ home_score: 2, away_score: 0 })
  })

  it('fails closed when match ownership cannot be checked', async () => {
    const { semi1 } = seedReportFixture()
    failSelect = 'teams'
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    expect(res.status).toBe(500)
    expect(row(M1).status).toBe('scheduled')
  })

  it.each([null, [], 'invalid'])('rejects invalid body %j', async body => {
    expect((await post(report, body)).status).toBe(400)
  })
  it('requires confirmation when the commissioner plays in the match', async () => {
    const { semi1 } = seedReportFixture()
    tables.teams.find(t => t.id === semi1.participant1!.teamId)!.owner_id = 'host'
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    expect(res.status).toBe(403)
    expect(row(M1).status).toBe('scheduled')
  })

  it('uses the confirmed score when the commissioner is also a player', async () => {
    const { semi1 } = seedReportFixture()
    const winner = semi1.participant1!.teamId!
    tables.teams.find(t => t.id === winner)!.owner_id = 'host'
    Object.assign(row(M1), { status: 'completed', winner_team_id: winner, home_score: 2, away_score: 1 })
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: winner, score: { home: 9, away: 0 } })
    expect(res.status).toBe(200)
    expect(storedBracket().rounds[0].matches[0].score).toEqual({ participant1: 2, participant2: 1 })
  })

  it('F-01: a player cannot self-report an unconfirmed match', async () => {
    const { semi1 } = seedReportFixture()
    currentUser = `owner-${semi1.participant1!.teamId}`
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    expect(res.status).toBe(403)
    expect(row(M1).status).toBe('scheduled')
    expect(storedBracket().rounds[0].matches[0].status).not.toBe('completed')
  })

  it('F-01: a player advances a confirmed match using the confirmed score', async () => {
    const { semi1 } = seedReportFixture()
    const winner = semi1.participant2!.teamId!
    Object.assign(row(M1), { status: 'completed', winner_team_id: winner, home_score: 1, away_score: 2 })
    currentUser = `owner-${winner}`
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: winner, score: { home: 0, away: 9 } })
    expect(res.status).toBe(200)
    const bm = storedBracket().rounds[0].matches[0]
    expect(bm.status).toBe('completed')
    expect(bm.winner?.teamId).toBe(winner)
    expect(bm.score).toEqual({ participant1: 1, participant2: 2 })
  })

  it('F-01: a player cannot advance a winner other than the confirmed one', async () => {
    const { semi1 } = seedReportFixture()
    Object.assign(row(M1), { status: 'completed', winner_team_id: semi1.participant2!.teamId })
    currentUser = `owner-${semi1.participant1!.teamId}`
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    expect(res.status).toBe(403)
  })

  it('F-01: the host can record an unconfirmed match', async () => {
    const { semi1 } = seedReportFixture()
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 1 } })
    expect(res.status).toBe(200)
    expect(row(M1)).toMatchObject({ status: 'completed', winner_team_id: semi1.participant1!.teamId, home_score: 2, away_score: 1 })
  })

  it('F-02: a concurrent report is not overwritten; the bracket keeps both semis and the final row is created', async () => {
    const { semi1, semi2 } = seedReportFixture()
    let raced = false
    beforeUpdate = table => {
      if (table !== 'leagues' || raced) return
      raced = true
      // Another request commits semi2 between our read and our write.
      const league = tables.leagues[0]
      const settings = league.settings as { tournament: Tournament }
      settings.tournament = JSON.parse(JSON.stringify(
        reportMatchResult(settings.tournament, semi2.id, semi2.participant1!.id, { participant1: 2, participant2: 0 })))
      league.updated_at = `t${++tick}`
      Object.assign(row(M2), { status: 'completed', winner_team_id: semi2.participant1!.teamId })
    }
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    expect(res.status).toBe(200)
    const [r1, r2] = storedBracket().rounds
    expect(r1.matches.every(m => m.status === 'completed')).toBe(true)
    const final = r2.matches[0]
    expect([final.participant1?.teamId, final.participant2?.teamId].sort())
      .toEqual([semi1.participant1!.teamId, semi2.participant1!.teamId].sort())
    expect(tables.matches.some(m => m.week_number === 2)).toBe(true)
  })

  it('F-02: the bracket is saved before the match row', async () => {
    const { semi1 } = seedReportFixture()
    await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    const leagueWrite = ops.findIndex(o => o.startsWith('leagues.update:1'))
    const matchWrite = ops.findIndex(o => o.startsWith('matches.update:1'))
    expect(leagueWrite).toBeGreaterThanOrEqual(0)
    expect(leagueWrite).toBeLessThan(matchWrite)
  })

  it('puts the match back when an override lands between its read and the bracket', async () => {
    const { semi1 } = seedReportFixture()
    const [a, b] = [semi1.participant1!.teamId, semi1.participant2!.teamId]
    Object.assign(row(M1), { status: 'completed', winner_team_id: a, home_score: 2, away_score: 0, completed_at: 'then' })
    beforeUpdate = table => { if (table === 'leagues') { beforeUpdate = null; Object.assign(row(M1), { winner_team_id: b, home_score: 0, away_score: 2 }) } }
    expect((await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: a, score: { home: 2, away: 0 } })).status).toBe(200)
    expect(row(M1)).toMatchObject({ winner_team_id: a, home_score: 2, away_score: 0, completed_at: 'then' })
  })

  it('F-03: a failed next-round sync returns 500 and a retry heals it', async () => {
    const { semi1, semi2 } = seedReportFixture()
    // Semi 2 already done, so reporting semi 1 unlocks the final.
    const league = tables.leagues[0]
    const settings = league.settings as { tournament: Tournament }
    settings.tournament = reportMatchResult(settings.tournament, semi2.id, semi2.participant1!.id, { participant1: 2, participant2: 0 })
    Object.assign(row(M2), { status: 'completed', winner_team_id: semi2.participant1!.teamId })

    const body = { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } }
    failUpsert = 'matches'
    expect((await post(report, body)).status).toBe(500)
    expect(tables.matches.some(m => m.week_number === 2)).toBe(false)

    failUpsert = null
    expect((await post(report, body)).status).toBe(200)
    expect(tables.matches.filter(m => m.week_number === 2)).toHaveLength(1)
  })

  it('F-03: a retry after the bracket saved but the row did not completes the row instead of 409', async () => {
    const { semi1 } = seedReportFixture()
    const settings = tables.leagues[0].settings as { tournament: Tournament }
    settings.tournament = reportMatchResult(settings.tournament, semi1.id, semi1.participant1!.id, { participant1: 2, participant2: 0 })
    const res = await post(report, { leagueId: LEAGUE, matchId: M1, winnerId: semi1.participant1!.teamId, score: { home: 2, away: 0 } })
    expect(res.status).toBe(200)
    expect(row(M1).status).toBe('completed')
  })
})

describe('/api/tournament/start', () => {
  function seedLobby(teamIds: string[]) {
    tables = {
      leagues: [{ id: LEAGUE, draft_id: DRAFT, name: 'Cup', status: 'scheduled', updated_at: 't0',
        settings: { commissionerId: 'host', matchFormat: 'best_of_1' } }],
      drafts: [{ id: DRAFT, host_id: 'host', status: 'setup' }],
      teams: teamIds.map((id, i) => ({ id, name: `Team ${id}`, draft_order: i + 1, draft_id: DRAFT })),
      league_teams: [],
      matches: [],
    }
  }

  it.each([['names nobody', undefined], ['is empty', '']])('lets the draft host start when the commissioner id %s', async (_case, commissionerId) => {
    seedLobby(['A', 'B'])
    tables.leagues[0].settings = { commissionerId, matchFormat: 'best_of_1' }
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(200)
  })

  it('refuses everyone but the commissioner, the draft host included when someone else is named', async () => {
    seedLobby(['A', 'B'])
    currentUser = 'stranger'
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(403)
    tables.leagues[0].settings = { commissionerId: 'deputy' }
    currentUser = 'host'
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(403)
  })

  it('a double click makes one bracket', async () => {
    seedLobby(['A', 'B', 'C', 'D'])
    const answers = await Promise.all([post(start, { leagueId: LEAGUE }), post(start, { leagueId: LEAGUE })])
    expect(answers.map(a => a.status)).toEqual([200, 200])
    const ids = storedBracket().rounds[0].matches.map(m => m.id)
    expect(tables.matches.map(m => JSON.parse(m.notes as string).bracketMatchId)).toEqual(ids)
    expect(tables.drafts[0].status).toBe('completed')
  })

  it('goes on when the start was saved and only its answer was lost', async () => {
    seedLobby(['A', 'B'])
    fault = (t, op) => t === 'leagues' && op === 'update' ? LOST : null
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(200)
    expect(tables.matches).toHaveLength(1)
    expect(tables.drafts[0].status).toBe('completed')
  })

  it('reopens the lobby when closing it was saved and only the answer was lost', async () => {
    seedLobby(['A', 'B'])
    fault = (t, op, nth) => t === 'drafts' && op === 'update' && nth === 1 ? LOST : null
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(500)
    expect(tables.drafts[0].status).toBe('setup')
  })

  it.each(['its player read fails', 'its re-read fails'])('never reopens the lobby of a tournament a parallel click started, when %s', async failing => {
    seedLobby(['A', 'B'])
    const startedElsewhere = () => Object.assign(tables.leagues[0], {
      status: 'active', settings: { commissionerId: 'host', tournament: JSON.parse(JSON.stringify(fourPlayerBracket())) } })
    if (failing === 'its player read fails') {
      fault = (t, op) => { if (t !== 'teams' || op !== 'select') return null; startedElsewhere(); return DOWN }
    } else {
      beforeUpdate = t => { if (t === 'leagues') startedElsewhere() }
      fault = (t, op, nth) => t === 'leagues' && op === 'select' && nth > 1 ? DOWN : null
    }
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(500)
    expect(tables.drafts[0].status).toBe('completed')
  })

  it('closes the lobby again when a parallel click starts the tournament while it is being reopened', async () => {
    seedLobby(['A'])
    beforeUpdate = t => { if (t === 'drafts' && tables.drafts[0].status === 'completed') tables.leagues[0].status = 'active' }
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(400)
    expect(tables.drafts[0].status).toBe('completed')
  })

  it('F-05: closes the lobby before reading teams', async () => {
    seedLobby(['A', 'B', 'C', 'D'])
    const res = await post(start, { leagueId: LEAGUE })
    expect(res.status).toBe(200)
    expect(ops.indexOf('drafts.update')).toBeLessThan(ops.indexOf('teams.select'))
    expect(tables.drafts[0].status).toBe('completed')
  })

  it('F-05: reopens the lobby when there are too few players', async () => {
    seedLobby(['A'])
    const res = await post(start, { leagueId: LEAGUE })
    expect(res.status).toBe(400)
    expect(tables.drafts[0].status).toBe('setup')
  })

  it('F-05: a retry builds league_teams from the bracket, not from a late joiner', async () => {
    seedLobby(['A', 'B', 'C', 'D'])
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(200)
    tables.league_teams = []
    tables.teams.push({ id: 'LATE', name: 'Late', draft_order: 5, draft_id: DRAFT })
    expect((await post(start, { leagueId: LEAGUE })).status).toBe(200)
    expect(tables.league_teams.map(t => t.team_id).sort()).toEqual(['A', 'B', 'C', 'D'])
  })
})

describe('/api/tournament/create-from-draft', () => {
  function seedDraft() {
    tables = {
      drafts: [{ id: DRAFT, host_id: 'host', status: 'completed' }],
      teams: ['A', 'B', 'C'].map((id, i) => ({ id, name: `Team ${id}`, draft_order: i + 1, draft_id: DRAFT })),
      leagues: [],
      league_teams: [],
      matches: [],
    }
  }
  const body = { draftId: DRAFT, name: 'Cup', matchFormat: 'best_of_3' }

  it('a double click answers both with the one tournament', async () => {
    seedDraft()
    const answers = await Promise.all([post(createFromDraft, body), post(createFromDraft, body)])
    expect(answers.map(a => a.status)).toEqual([200, 200])
    const [a, b] = await Promise.all(answers.map(x => x.json()))
    expect(a.league.id).toBe(b.league.id)
    expect(tables.leagues).toHaveLength(1)
    expect(tables.matches.every(m => m.league_id === a.league.id)).toBe(true)
  })

  it('goes on when the insert was saved and only its answer was lost', async () => {
    seedDraft()
    fault = (t, op) => t === 'leagues' && op === 'insert' ? LOST : null
    expect((await post(createFromDraft, body)).status).toBe(200)
    expect(tables.leagues).toHaveLength(1)
    expect(tables.matches).not.toHaveLength(0)
  })

  it('F-04: rejects a caller who is not the draft host', async () => {
    seedDraft()
    currentUser = 'someone'
    expect((await post(createFromDraft, body)).status).toBe(403)
    expect(tables.leagues).toHaveLength(0)
  })

  it('F-04: creates the league with its roster and matches', async () => {
    seedDraft()
    const res = await post(createFromDraft, body)
    expect(res.status).toBe(200)
    expect(tables.leagues).toHaveLength(1)
    expect(tables.league_teams).toHaveLength(3)
    expect(tables.matches.length).toBeGreaterThan(0)
  })

  it('F-04: a retry after a partial failure reconciles instead of throwing', async () => {
    seedDraft()
    await post(createFromDraft, body)
    tables.league_teams = []
    tables.matches = []
    const res = await post(createFromDraft, body)
    expect(res.status).toBe(200)
    expect(tables.leagues).toHaveLength(1)
    expect(tables.league_teams).toHaveLength(3)
    expect(tables.matches.length).toBeGreaterThan(0)
  })

  it('prepares team sheets without touching the other draft settings or sheets already sent', async () => {
    seedDraft()
    tables.drafts[0].settings = { formatId: 'reg_h' }
    await post(createFromDraft, body)
    expect(tables.drafts[0].settings).toEqual({ formatId: 'reg_h', teamSheets: {} })
    tables.drafts[0].settings = { formatId: 'reg_h', teamSheets: { A: { paste: 'x' } } }
    expect((await post(createFromDraft, body)).status).toBe(200)
    expect(tables.drafts[0].settings).toEqual({ formatId: 'reg_h', teamSheets: { A: { paste: 'x' } } })
  })

  it('F-04: still refuses when a regular league exists for the draft', async () => {
    seedDraft()
    tables.leagues.push({ id: 'reg', draft_id: DRAFT, league_type: 'standard', settings: {} })
    expect((await post(createFromDraft, body)).status).toBe(409)
  })
})

describe('/api/tournament/create', () => {
  const body = { name: 'Cup', formatId: 'reg_h', tournamentType: 'single-elimination', matchFormat: 'best_of_3', hostName: 'Host' }

  it('answers a repeated request with the tournament the first one made', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    const first = await (await post(createLobby, body)).json()
    expect(await (await post(createLobby, body)).json()).toEqual(first)
    expect(tables.drafts).toHaveLength(1)
    await post(createLobby, { ...body, name: 'Other Cup' })
    expect(tables.drafts).toHaveLength(2)
  })

  it('makes one tournament out of identical requests at the same instant', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    const answers = await Promise.all([post(createLobby, body), post(createLobby, body), post(createLobby, body)])
    expect(answers.map(r => r.status)).toEqual([200, 200, 200])
    const [first, ...copies] = await Promise.all(answers.map(r => r.json()))
    for (const copy of copies) expect(copy).toEqual(first)
    for (const table of ['drafts', 'teams', 'leagues']) expect(tables[table]).toHaveLength(1)
    expect(tables.drafts[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

  it('keeps a finished tournament when only the last answer was lost, and answers with it', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op) => t === 'leagues' && op === 'insert' ? LOST : null
    const res = await post(createLobby, { ...body, attempt: A })
    expect(res.status).toBe(200)
    expect((await res.json()).leagueId).toBe(tables.leagues[0].id)
    expect(tables.drafts).toHaveLength(1)
  })

  it('removes nothing while it cannot tell whether the tournament is finished; the retry finds it', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op, nth) => (t === 'leagues' && op === 'insert') ? LOST : t === 'drafts' && op === 'select' && nth === 2 ? DOWN : null
    const res = await post(createLobby, { ...body, attempt: A })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ pending: true })
    fault = null
    expect((await (await post(createLobby, { ...body, attempt: A })).json()).leagueId).toBe(tables.leagues[0].id)
    expect(tables.drafts).toHaveLength(1)
  })

  it('never removes a tournament whose league is saved only after the connection was lost', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op) => t === 'leagues' && op === 'insert' ? DOWN : null // not there yet when the route looks
    const res = await post(createLobby, { ...body, attempt: A })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ pending: true })
    fault = null
    tables.leagues.push({ id: 'late', draft_id: tables.drafts[0].id, league_type: 'knockout' })
    expect((await (await post(createLobby, { ...body, attempt: A })).json()).leagueId).toBe('late')
  })

  it('never makes a second room while the first request can still run; it says so after 20 s', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    await post(createLobby, { ...body, attempt: A })
    const [league] = tables.leagues.splice(0)
    vi.useFakeTimers()
    try {
      tables.drafts[0].created_at = new Date(Date.now() - 15_000).toISOString()
      const copy = post(createLobby, { ...body, attempt: A })
      await vi.advanceTimersByTimeAsync(21_000)
      expect(await (await copy).json()).toMatchObject({ pending: true })
      expect(tables.drafts).toHaveLength(1)
      tables.leagues.push(league)
      expect((await (await post(createLobby, { ...body, attempt: A })).json()).leagueId).toBe(league.id)
      expect(maxDuration).toBe(30)
    } finally { vi.useRealTimers() }
  })

  it('tells attempts apart by their token, however alike and however late', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    const first = await (await post(createLobby, { ...body, attempt: A })).json()
    expect(await (await post(createLobby, { ...body, attempt: B })).json()).not.toEqual(first)
    expect(tables.drafts).toHaveLength(2)
    Object.assign(tables.drafts[0], { created_at: new Date(Date.now() - 3_600_000).toISOString(), status: 'active' })
    expect(await (await post(createLobby, { ...body, attempt: A })).json()).toEqual(first)
    for (const attempt of ['x', 7, {}]) expect((await post(createLobby, { ...body, attempt })).status).toBe(400)
  })

  it('a copy that fails never removes the tournament the other one made', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op, nth) => t === 'drafts' && op === 'insert' && nth === 2 ? DOWN : null
    const statuses = (await Promise.all([post(createLobby, body), post(createLobby, body)])).map(r => r.status)
    expect(statuses.sort()).toEqual([200, 500])
    expect(tables.drafts).toHaveLength(1)
  })

  it('makes a new tournament when the host deleted the one this request made', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    await post(createLobby, body)
    tables.drafts[0].deleted_at = new Date().toISOString()
    expect((await post(createLobby, body)).status).toBe(200)
    expect(tables.drafts).toHaveLength(2)
  })

  it('does not answer with a tournament that never finished', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op) => t === 'leagues' && op === 'insert' ? { ...DOWN, code: '23514' } : t === 'drafts' && op === 'delete' ? DOWN : null
    expect((await post(createLobby, body)).status).toBe(500)
    expect(tables.drafts).toHaveLength(1)
    fault = null
    tables.drafts[0].created_at = new Date(Date.now() - 41_000).toISOString() // younger: it may still be in the making
    const res = await post(createLobby, body)
    expect(res.status).toBe(200)
    expect((await res.json()).leagueId).toBe(tables.leagues[0].id)
    expect(tables.leagues[0].draft_id).toBe(tables.drafts[1].id)
  })

  it('takes another code when the room code is taken', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op, nth) => t === 'drafts' && op === 'insert' && nth === 1 ? { code: '23505', message: 'duplicate key value' } : null
    const res = await post(createLobby, body)
    expect(res.status).toBe(200)
    // Draft rooms store theirs in lower case, so the unique constraint covers both kinds only when these do too.
    expect(tables.drafts[0].room_code).toBe((await res.json()).roomCode.toLowerCase())
  })

  it('removes a room whose insert was saved but whose answer was lost', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    fault = (t, op) => t === 'drafts' && op === 'insert' ? LOST : null
    expect((await post(createLobby, body)).status).toBe(500)
    expect(tables.drafts).toHaveLength(0)
  })

  it('D-06: creates draft, host team and league through the service-role client', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    const res = await post(createLobby, body)
    expect(res.status).toBe(200)
    expect(tables.drafts).toHaveLength(1)
    expect(tables.teams).toHaveLength(1)
    expect(tables.leagues[0]).toMatchObject({ league_type: 'knockout', draft_id: tables.drafts[0].id })
  })

  it.each(['drafts', 'teams', 'leagues'])('a failed %s insert answers in plain words, without the database text', async table => {
    tables = { drafts: [], teams: [], leagues: [] }
    failInsert = table
    const res = await post(createLobby, body)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/^Could not .* Try again\.$/)
    expect(tables.drafts).toHaveLength(0)
  })

  it('D-06: returns 503 when the service role key is missing', async () => {
    tables = { drafts: [], teams: [], leagues: [] }
    noServiceKey = true
    expect((await post(createLobby, body)).status).toBe(503)
    expect(tables.drafts).toHaveLength(0)
  })
})
