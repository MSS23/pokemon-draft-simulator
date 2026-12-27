import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { draftResultsPayloads, MAX_EMBEDS_PER_MESSAGE } from '@/lib/discord-webhook'

vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => {} }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))

let userId: string | null = 'user_host'
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId }) }))

const DRAFT = '11111111-1111-4111-8111-111111111111'
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz'

type Rows = Record<string, Record<string, unknown>[]>
let db: Rows

function fakeClient() {
  return {
    from(table: string) {
      let rows = db[table] ?? []
      let patch: Record<string, unknown> | null = null
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.order = () => q
      q.update = (value: Record<string, unknown>) => { patch = value; return q }
      q.upsert = () => q
      q.eq = (col: string, val: unknown) => {
        rows = rows.filter(r => r[col] === val)
        if (patch) { for (const r of rows) Object.assign(r, patch) }
        return q
      }
      q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null })
      q.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null })
      return q
    },
    // Same contract as the SQL: claim only when the key is absent.
    rpc: async (fn: string, args: { p_key: string }) => {
      if (fn !== 'discord_claim_post_key') return { data: null, error: { code: 'PGRST202' } }
      const row = db.discord_settings[0]
      const keys = row.posted_keys as string[]
      if (keys.includes(args.p_key)) return { data: false, error: null }
      row.posted_keys = [...keys, args.p_key]
      return { data: true, error: null }
    },
  }
}
vi.mock('@/lib/supabase-server', () => ({ createServiceRoleClient: () => fakeClient() }))

import { postDraftResults } from '@/lib/discord-dispatch'
import { GET, POST } from '@/app/api/draft/[id]/discord/route'

const fetchMock = vi.fn()

beforeEach(() => {
  userId = 'user_host'
  db = {
    discord_settings: [{ draft_id: DRAFT, draft_webhook_url: HOOK, league_webhook_url: null, events: {}, posted_keys: [], failure_count: 0, coach_discord_ids: {}, quiet_hours: null }],
    drafts: [{ id: DRAFT, name: 'Winter League', room_code: 'ABC123', status: 'completed', host_id: 'user_host' }],
    leagues: [{ id: 'l1', draft_id: DRAFT, settings: { commissionerId: 'user_commish' }, current_week: 1 }],
    teams: [
      { id: 't2', draft_id: DRAFT, name: 'Second', budget_remaining: 5, draft_order: 2 },
      { id: 't1', draft_id: DRAFT, name: 'First @everyone', budget_remaining: 10, draft_order: 1 },
    ],
    picks: [
      { draft_id: DRAFT, team_id: 't1', pokemon_name: 'Charizard-Mega-Y', cost: 20, pick_order: 1 },
      { draft_id: DRAFT, team_id: 't2', pokemon_name: 'Garchomp', cost: 18, pick_order: 2 },
    ],
    participants: [{ draft_id: DRAFT, team_id: 't1', display_name: 'Ash' }],
  }
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const sentBodies = () => fetchMock.mock.calls.map(c => JSON.parse((c[1] as RequestInit).body as string))

describe('draftResultsPayloads', () => {
  const team = (i: number, mons = 10) => ({ name: `Team ${i}`, coach: `Coach ${i}`, spent: 90, budgetLeft: 10, picks: Array.from({ length: mons }, (_, j) => ({ name: `Pokemon Number ${j}`, cost: j })) })

  it('puts one embed per team, at most 10 embeds and 6000 characters per message, in order', () => {
    const payloads = draftResultsPayloads({ draftName: 'Big', resultsUrl: 'https://draftpokemon.com/draft/X/results', teams: Array.from({ length: 23 }, (_, i) => team(i)) })
    expect(payloads.length).toBe(3)
    const titles = payloads.flatMap(p => p.embeds.map(e => e.title))
    expect(titles).toEqual(Array.from({ length: 23 }, (_, i) => `Team ${i}`))
    for (const p of payloads) {
      expect(p.embeds.length).toBeLessThanOrEqual(MAX_EMBEDS_PER_MESSAGE)
      const chars = p.embeds.reduce((n, e) => n + (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0), 0)
      expect(chars).toBeLessThanOrEqual(6000)
      expect(p.allowed_mentions).toEqual({ parse: [] })
      expect(p.embeds.every(e => !e.url)).toBe(true)
    }
    expect(payloads[0].content).toContain('https://draftpokemon.com/draft/X/results')
    expect(payloads[1].content).toBeUndefined()
  })

  it('splits by characters when long rosters would pass 6000 before 10 embeds', () => {
    const long = Array.from({ length: 6 }, (_, i) => ({ ...team(i, 15), picks: Array.from({ length: 15 }, (_, j) => ({ name: 'A'.repeat(90) + j, cost: 1 })) }))
    const payloads = draftResultsPayloads({ draftName: 'Long', resultsUrl: 'https://x.test/r', teams: long })
    expect(payloads.length).toBeGreaterThan(1)
    expect(payloads.flatMap(p => p.embeds)).toHaveLength(6)
  })

  it('escapes names and lists picks with points', () => {
    const [p] = draftResultsPayloads({ draftName: 'D', resultsUrl: 'https://x.test/r', teams: [{ name: '**Bold** @here', picks: [{ name: 'Mr. Mime', cost: 3 }] }] })
    expect(p.embeds[0].title).toBe('\\*\\*Bold\\*\\* @\u200Bhere')
    expect(p.embeds[0].description).toBe('1. Mr. Mime (3)')
  })
})

describe('postDraftResults', () => {
  it('posts once even when two requests race, with rosters in draft order', async () => {
    const client = fakeClient() as never
    const [a, b] = await Promise.all([postDraftResults(client, DRAFT), postDraftResults(client, DRAFT)])
    expect([a, b].filter(r => r.alreadyPosted)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = sentBodies()[0]
    expect(body.embeds.map((e: { title: string }) => e.title)).toEqual(['First @\u200Beveryone', 'Second'])
    expect(body.embeds[0].description).toBe('1. Mega Charizard Y (20)')
    expect(body.embeds[0].footer.text).toContain('Coach: Ash')
    expect(db.discord_settings[0].posted_keys).toEqual(['draftResults'])
    // A third press later is a no-op.
    expect(await postDraftResults(client, DRAFT)).toEqual({ ok: true, alreadyPosted: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives the claim back when Discord refuses, so the host can retry', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }))
    const res = await postDraftResults(fakeClient() as never, DRAFT)
    expect(res.ok).toBe(false)
    expect(db.discord_settings[0].posted_keys).toEqual([])
  })

  it('refuses an unfinished draft and a turned-off event without posting', async () => {
    db.drafts[0].status = 'active'
    expect((await postDraftResults(fakeClient() as never, DRAFT)).error).toMatch(/not finished/)
    db.drafts[0].status = 'completed'
    db.discord_settings[0].events = { draftResults: false }
    expect((await postDraftResults(fakeClient() as never, DRAFT)).error).toMatch(/turned off/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(db.discord_settings[0].posted_keys).toEqual([])
  })
})

describe('POST /api/draft/[id]/discord { action: draftResults }', () => {
  const call = async (handler: typeof POST, method: string, body?: unknown): Promise<Response> =>
    (await handler(new NextRequest(`http://localhost/api/draft/${DRAFT}/discord`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id: DRAFT }) }))!

  it('refuses a coach who is neither host nor commissioner', async () => {
    userId = 'user_coach'
    const res = await call(POST, 'POST', { action: 'draftResults' })
    expect(res.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets the commissioner post, then reports it as posted from the stored key', async () => {
    userId = 'user_commish'
    const res = await call(POST, 'POST', { action: 'draftResults' })
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const view = await (await call(GET as typeof POST, 'GET')).json()
    expect(view.settings.draftResultsPosted).toBe(true)
  })
})
