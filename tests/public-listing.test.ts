import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }))
/** Applies the filters the service sends, so the test fails when one goes missing. */
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  let rows = [...(db.tables[table] ?? [])]
  const q: Record<string, unknown> = {
    select: () => q,
    order: () => q,
    is: (c: string, v: unknown) => { rows = rows.filter((r) => (r[c] ?? null) === v); return q },
    eq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return q },
    in: (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); return q },
    gte: (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) >= v); return q },
    range: (from: number, to: number) => { rows = rows.slice(from, to + 1); return q },
    then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
  }
  return q
} } }))

import { getPublicDrafts } from '@/lib/draft-history-service'
import { isTestRoom, listedName } from '@/lib/public-listing'

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
const room = (room_code: string, over: Row = {}): Row => ({
  room_code, name: `${room_code}'s Draft`, description: null, status: 'active', host_id: `user_${room_code}`, is_public: true,
  deleted_at: null, max_teams: 4, format: 'snake', created_at: hoursAgo(500), updated_at: hoursAgo(1), teams: [{ count: 2 }], ...over,
})
const codes = async (options?: Parameters<typeof getPublicDrafts>[0]) => (await getPublicDrafts(options)).map((d) => d.roomCode)

describe('getPublicDrafts', () => {
  beforeEach(() => {
    db.tables = {
      drafts: [
        room('live'), room('waiting', { status: 'setup' }), room('paused', { status: 'paused' }),
        room('stale', { updated_at: hoursAgo(25) }), room('oldwait', { status: 'setup', updated_at: hoursAgo(400) }), room('oldpause', { status: 'paused', updated_at: hoursAgo(48) }),
        room('qa', { description: 'QA test - Grok Bot - delete me (auction)' }),
        room('done', { status: 'completed', updated_at: hoursAgo(900) }), room('qadone', { status: 'completed', description: 'QA test - Grok Bot - delete me' }),
      ],
      user_profiles: [],
    }
  })

  it('lists rooms with activity in the last 24 hours and leaves out test rooms', async () => {
    expect(await codes()).toEqual(['live', 'waiting', 'paused'])
    expect(await codes({ status: 'active' })).toEqual(['live'])
    expect(await codes({ lobby: true })).toEqual(['live', 'waiting'])
  })

  it('keeps a turn that is still running after 24 hours, because the night pause stretched it', async () => {
    // 22 of 24 hours paused each day: a 24-hour turn from 25 hours ago has most of its time left.
    const clock = { updated_at: hoursAgo(25), turn_started_at: hoursAgo(25), time_limit: 86_400 }
    db.tables.drafts = [
      room('slow', { ...clock, quiet_hours: { start: '00:00', end: '22:00', timeZone: 'UTC' } }),
      room('expired', { ...clock, quiet_hours: null }),
      room('untimed', { ...clock, time_limit: 0, quiet_hours: null }),
    ]
    expect(await codes()).toEqual(['slow'])
  })

  it('applies the limit after dropping test rooms', async () => {
    db.tables.drafts = [...Array.from({ length: 60 }, (_, i) => room(`qa${i}`, { name: 'QA test' })), room('real'), room('next')]
    expect(await codes({ limit: 1 })).toEqual(['real'])
    expect(await codes({ limit: 1, offset: 1 })).toEqual(['next'])
  })

  it('leaves completed history alone', async () => {
    expect(await codes({ status: 'completed' })).toEqual(['done', 'qadone'])
  })

  it('shows the host username in a default title, or a shortened name without one', async () => {
    db.tables.drafts = [room('a', { name: "Ash Ketchum's Draft", host_id: 'user_ash' }), room('b', { name: "Misty Waterflower's Draft" }), room('c', { name: 'Friday Night League' })]
    db.tables.user_profiles = [{ user_id: 'user_ash', username: 'pikafan' }, { user_id: 'user_b', username: null }]
    expect((await getPublicDrafts()).map((d) => d.name)).toEqual(["pikafan's Draft", "Misty W.'s Draft", 'Friday Night League'])
  })
})

it.each([
  ['QA test - Grok Bot - delete me', true],
  ['QA test - Grok Bot - delete me (auction)', true],
  ['test room, please delete me', true],
  ['Test of Champions', false],
  ['The Greatest League', false],
  ["Don't delete me from the league", false],
  ['Aqua test drive', false],
  [null, false],
])('isTestRoom(%j) is %s', (text, expected) => {
  expect(isTestRoom({ name: 'Red', description: text })).toBe(expected)
  expect(isTestRoom({ name: text })).toBe(expected)
})

it.each([
  ["jaaxolotles's Draft", "jaaxolotles's Draft"],
  ["phillip smyth's Draft", "phillip S.'s Draft"],
  ["José Ángel Núñez's Draft", "José N.'s Draft"],
  ["Ash Ketchum's Draft Season 1", "Ash K.'s Draft Season 1"],
  ["Team 7 Rocket's Draft", "Team 7 Rocket's Draft"],
  ['Sinnoh Cup', 'Sinnoh Cup'],
])('listedName(%j) is %j', (name, expected) => expect(listedName(name)).toBe(expected))
