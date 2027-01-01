import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))

import { announceLobbyJoin, announceMatchResult, postStandings, postWeeklyMatchups } from '@/lib/discord-dispatch'

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz'
const HOST_DISCORD = '123456789012345678'
let tables: Record<string, Record<string, unknown>[]>
let failing: string | null

const db = {
  from(table: string) {
    let rows = tables[table] ?? []
    let patch: object | null = null
    const q: Record<string, unknown> = {}
    q.select = () => q
    q.update = (v: object) => { patch = v; return q }
    q.eq = (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); if (patch) rows.forEach(r => Object.assign(r, patch)); return q }
    q.in = (c: string, v: unknown[]) => { rows = rows.filter(r => v.includes(r[c])); return q }
    q.like = (c: string, v: string) => { rows = rows.filter(r => String(r[c] ?? '').includes(v.replace(/%/g, ''))); return q }
    q.order = (c: string) => { rows = [...rows].sort((a, b) => Number(a[c]) - Number(b[c])); return q }
    q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null })
    q.then = (resolve: (v: unknown) => void) => resolve(table === failing ? { data: null, error: { message: 'down' } } : { data: rows, error: null })
    return q
  },
  rpc: async (_fn: string, a: { p_key: string }) => {
    const keys = tables.discord_settings[0].posted_keys as string[]
    if (keys.includes(a.p_key)) return { data: false, error: null }
    tables.discord_settings[0].posted_keys = [...keys, a.p_key]
    return { data: true, error: null }
  },
} as never

const fetchMock = vi.fn()
const sent = () => fetchMock.mock.calls.map(c => JSON.parse((c[1] as RequestInit).body as string))
const match = (id: string, home: string, away: string, over: object = {}) => ({
  id, league_id: 'A', week_number: 1, match_number: 1, status: 'completed', home_team_id: home, away_team_id: away,
  home_score: 0, away_score: 0, winner_team_id: home, notes: null, scheduled_date: null, ...over,
})

beforeEach(() => {
  failing = null
  tables = {
    discord_settings: [{ draft_id: 'd1', draft_webhook_url: HOOK, league_webhook_url: null, events: {}, posted_keys: [], failure_count: 0, coach_discord_ids: {}, quiet_hours: null }],
    drafts: [{ id: 'd1', room_code: 'abc123', status: 'setup', host_id: 'host', max_teams: 8, settings: {} }],
    leagues: [
      { id: 'A', name: 'League A', draft_id: 'd1', league_type: 'split_conference_a', settings: {} },
      { id: 'B', name: 'League B', draft_id: 'd1', league_type: 'split_conference_b', settings: {} },
    ],
    teams: ['One', 'Two', 'Three'].map((name, i) => ({ id: `t${i + 1}`, draft_id: 'd1', name, owner_id: i === 0 ? 'host' : `u${i}` })),
    matches: [], match_games: [], standings: [],
  }
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('announceLobbyJoin', () => {
  it('posts once, even for two simultaneous calls, with no mention', async () => {
    await Promise.all([announceLobbyJoin(db, 'd1', 't3'), announceLobbyJoin(db, 'd1', 't3')])
    await announceLobbyJoin(db, 'd1', 't3')
    expect(sent()).toHaveLength(1)
    expect(sent()[0].content).toContain('**Three** joined, 3/8. You can start now.')
    expect(sent()[0].allowed_mentions).toEqual({ parse: [] })
    expect(tables.discord_settings[0].posted_keys).toEqual(['join:t3'])
  })

  it('mentions only the host, and nobody in quiet hours', async () => {
    tables.discord_settings[0].coach_discord_ids = { t1: HOST_DISCORD }
    await announceLobbyJoin(db, 'd1', 't2')
    expect(sent()[0].content).toContain(`<@${HOST_DISCORD}>`)
    expect(sent()[0].allowed_mentions).toEqual({ parse: [], users: [HOST_DISCORD] })
    tables.discord_settings[0].quiet_hours = { start: '00:00', end: '23:59', timeZone: 'UTC' }
    vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z'), toFake: ['Date'] })
    await announceLobbyJoin(db, 'd1', 't3')
    vi.useRealTimers()
    expect(sent()[1].content).not.toContain('<@')
    expect(sent()[1].allowed_mentions).toEqual({ parse: [] })
  })

  it('makes a hostile team name inert and does not say "start" with one team', async () => {
    tables.teams = [{ id: 't1', draft_id: 'd1', name: '@everyone **x**', owner_id: 'u' }]
    await announceLobbyJoin(db, 'd1', 't1')
    expect(sent()[0].content).not.toContain('@everyone')
    expect(sent()[0].content).not.toContain('start now')
  })

  it.each([
    ['the draft has started', () => { tables.drafts[0].status = 'active' }],
    ['the event is off', () => { tables.discord_settings[0].events = { lobbyJoin: false } }],
    ['there is no draft webhook', () => { tables.discord_settings[0].draft_webhook_url = null }],
  ])('posts nothing when %s', async (_name, change) => {
    change()
    await announceLobbyJoin(db, 'd1', 't2')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never throws when Discord is down', async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 400 }))
    await expect(announceLobbyJoin(db, 'd1', 't2')).resolves.not.toThrow()
  })
})

describe('announceMatchResult', () => {
  it('posts games won and the winner for a series entered with winners only', async () => {
    tables.matches = [match('m1', 't1', 't2')]
    tables.match_games = ['t1', 't2', 't1'].map(w => ({ match_id: 'm1', winner_team_id: w }))
    await announceMatchResult(db, 'm1')
    const embed = sent()[0].embeds[0]
    expect(embed.title).toBe('Week 1 result: One 2–1 Two')
    expect(embed.fields[0]).toEqual({ name: 'Winner', value: 'One', inline: false })
  })

  it('names the winner when the KO total favours the loser', async () => {
    tables.matches = [match('m1', 't1', 't2', { home_score: 7, away_score: 8 })]
    await announceMatchResult(db, 'm1')
    expect(sent()[0].embeds[0].fields[0].value).toBe('One')
  })
})

describe('postStandings', () => {
  beforeEach(() => {
    // Stored order (points, then KOs) puts Two first; Two and One are both 1-0, One won 2-0 and Two 2-1.
    tables.standings = [
      { league_id: 'B', team_id: 't2', wins: 1, losses: 0, points_for: 9, points_against: 1, rank: 1 },
      { league_id: 'B', team_id: 't1', wins: 1, losses: 0, points_for: 4, points_against: 2, rank: 2 },
    ]
    tables.matches = [
      match('m1', 't1', 'x', { league_id: 'B', notes: '{"reportedSeries":[2,0]}', home_score: 4, away_score: 2 }),
      // Conference B's cross-conference result lives under Conference A.
      match('m2', 't2', 'y', { notes: '{"reportedSeries":[2,1],"note":"Cross-conference"}', home_score: 9, away_score: 1 }),
    ]
  })
  const order = () => (sent()[0].embeds[0].description as string).match(/One|Two/g)

  it('keeps the stored order by default', async () => {
    expect(await postStandings(db, 'B')).toEqual({ ok: true })
    expect(order()).toEqual(['Two', 'One'])
  })

  it('uses the record tiebreak and game difference when the league chose it', async () => {
    tables.leagues[1].settings = { standingsTiebreak: 'record_game_diff_h2h' }
    await postStandings(db, 'B')
    expect(order()).toEqual(['One', 'Two'])
    expect(sent()[0].embeds[0].description).toMatch(/1 {2}One +1-0 +\+2\n +2 {2}Two +1-0 +\+1/)
  })

  it('posts nothing when the team names cannot be read', async () => {
    failing = 'teams'
    expect((await postStandings(db, 'B')).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts nothing rather than a wrong order when results cannot be read', async () => {
    tables.leagues[1].settings = { standingsTiebreak: 'record_game_diff_h2h' }
    failing = 'match_games'
    expect((await postStandings(db, 'B')).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

it("adds Conference A's cross-conference matches to Conference B's week, and no others", async () => {
  tables.matches = [
    match('b1', 't1', 't2', { league_id: 'B' }),
    match('x1', 't3', 't1', { notes: 'Cross-conference' }),
    match('a1', 't3', 't3', { notes: null }),
    match('x2', 't3', 't1', { notes: 'Cross-conference', week_number: 2 }),
  ]
  expect(await postWeeklyMatchups(db, 'B', 1)).toEqual({ ok: true })
  const body = JSON.stringify(sent())
  expect(body).toContain('/league/B/matchup/b1')
  expect(body).toContain('/league/B/matchup/x1')
  expect(body).not.toMatch(/matchup\/(a1|x2)/)
})
