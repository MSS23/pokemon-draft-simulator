import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Creating, advancing and deleting a league when a read or write fails, or somebody else got there first. */

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  /** '<table>.<op>' -> what to do instead of running it. */
  fail: new Set<string>(),
  before: null as ((key: string) => void) | null,
}))

vi.mock('@/lib/supabase', () => {
  const from = (table: string) => {
    let op = 'select'
    let payload: Row | Row[] = []
    const filters: ((r: Row) => boolean)[] = []
    const run = () => {
      const key = `${table}.${op}`
      db.before?.(key)
      if (db.fail.has(key)) return { data: null, error: { message: `${key} refused by relation` } }
      const rows = (db.tables[table] ??= [])
      const hit = rows.filter(r => filters.every(f => f(r)))
      if (op === 'insert') {
        const added = [payload].flat().map((p, i) => ({ id: `${table}-${rows.length + i + 1}`, ...p }))
        rows.push(...added)
        return { data: added, error: null }
      }
      if (op === 'update') hit.forEach(r => Object.assign(r, payload))
      if (op === 'delete') db.tables[table] = rows.filter(r => !hit.includes(r))
      return { data: hit, error: null }
    }
    const one = async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error } }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q, like: () => q,
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q },
      neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return q },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q },
      insert: (p: Row) => { op = 'insert'; payload = p; return q },
      update: (p: Row) => { op = 'update'; payload = p; return q },
      delete: () => { op = 'delete'; return q },
      single: one, maybeSingle: one,
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
    }
    return q
  }
  return { supabase: { from, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/weekly-highlights-service', () => ({ WeeklyHighlightsService: { generateWeeklySummary: vi.fn() } }))

import { LeagueService } from '@/lib/league-service'

const league = (id: string, extra: Row = {}) => ({ id, draft_id: 'D', league_type: 'single', status: 'active', current_week: 1, total_weeks: 2, settings: {}, ...extra })
const team = (id: string, i: number) => ({ id, draft_id: 'D', name: id, owner_id: id, draft_order: i + 1 })
const played = { id: 'm1', league_id: 'A', week_number: 1, status: 'completed', home_team: team('t1', 0), away_team: team('t2', 1) }

beforeEach(() => {
  db.fail.clear()
  db.before = null
})

describe('deleteLeague', () => {
  beforeEach(() => { db.tables = { drafts: [{ id: 'D', host_id: 'host' }], leagues: [league('A'), league('B')] } })

  it('keeps the draft while a sister conference still uses it, then removes it with the last league', async () => {
    await LeagueService.deleteLeague('A', 'host')
    expect(db.tables.leagues.map(l => l.id)).toEqual(['B'])
    expect(db.tables.drafts).toHaveLength(1)
    await LeagueService.deleteLeague('B', 'host')
    expect(db.tables.leagues).toEqual([])
    expect(db.tables.drafts).toEqual([])
  })

  it('keeps a conference that holds shared fixtures until the other one is gone', async () => {
    db.tables.league_teams = [{ league_id: 'A', team_id: 't1' }, { league_id: 'B', team_id: 't3' }]
    db.tables.matches = [{ id: 'x', league_id: 'A', home_team_id: 't1', away_team_id: 't3' }]
    await expect(LeagueService.deleteLeague('A', 'host')).rejects.toThrow('Delete the other conference first')
    db.fail.add('matches.select')
    await expect(LeagueService.deleteLeague('A', 'host')).rejects.toThrow('nothing was deleted')
    db.fail.clear()
    expect(db.tables.leagues).toHaveLength(2)
    await LeagueService.deleteLeague('B', 'host')
    await LeagueService.deleteLeague('A', 'host')
    expect(db.tables.leagues).toEqual([])
  })

  it('deletes nothing when the other leagues cannot be read', async () => {
    let reads = 0
    db.before = key => { if (key === 'leagues.select' && ++reads === 2) db.fail.add(key) }
    await expect(LeagueService.deleteLeague('A', 'host')).rejects.toThrow('nothing was deleted')
    expect(db.tables.leagues).toHaveLength(2)
    expect(db.tables.drafts).toHaveLength(1)
  })
})

describe('createLeagueFromDraft', () => {
  const config = { splitIntoConferences: true, totalWeeks: 2 }
  beforeEach(() => {
    db.tables = { leagues: [league('other', { draft_id: 'X' })], drafts: [{ id: 'D', name: 'Cup', host_id: 'host', status: 'completed', teams: ['t1', 't2', 't3', 't4'].map(team) }] }
  })

  it.each([
    ['league_teams.insert', 'Failed to add teams to league'],
    ['matches.insert', 'Failed to create schedule'],
    ['leagues.update', 'Failed to set the season length'],
  ])('a failed %s removes both new conferences, keeps the draft and other leagues, and a retry works', async (step, message) => {
    db.fail.add(step)
    await expect(LeagueService.createLeagueFromDraft('D', config)).rejects.toThrow(message)
    expect(db.tables.leagues.map(l => l.id)).toEqual(['other'])
    expect(db.tables.drafts).toHaveLength(1)
    db.fail.clear()
    expect((await LeagueService.createLeagueFromDraft('D', config)).leagues).toHaveLength(2)
  })

  it('an odd split leaves out a team that had no extra bye, and not the same one every time', async () => {
    const leftOut = new Set<unknown>()
    for (let run = 0; run < 40; run++) {
      db.tables.leagues = []
      db.tables.matches = []
      // Conference B has three teams over four weeks, so their season match counts differ: 3, 3 and 2.
      db.tables.drafts[0].teams = ['t1', 't2', 't3', 't4', 't5'].map(team)
      await LeagueService.createLeagueFromDraft('D', { ...config, totalWeeks: 4 })
      const cross = (m: Row) => String(m.notes).includes('Cross-conference')
      const count = (id: string, wanted: boolean) => db.tables.matches.filter(m => cross(m) === wanted && (m.home_team_id === id || m.away_team_id === id)).length
      const b = ['t3', 't4', 't5']
      const [out, ...others] = b.filter(id => count(id, true) === 0)
      expect(others).toEqual([])
      expect(count(out, false)).toBe(Math.max(...b.map(id => count(id, false))))
      expect(['t1', 't2'].map(id => count(id, true))).toEqual([1, 1])
      leftOut.add(out)
    }
    expect(leftOut.size).toBeGreaterThan(1)
  })

  it('reports the first error when the clean-up fails too', async () => {
    db.fail.add('matches.insert').add('leagues.delete')
    await expect(LeagueService.createLeagueFromDraft('D', config)).rejects.toThrow('Failed to create schedule')
  })
})

describe('advanceToNextWeek', () => {
  beforeEach(() => { db.tables = { leagues: [league('A')], matches: [played], match_games: [] } })

  it('moves one week, then ends the season', async () => {
    await LeagueService.advanceToNextWeek('A')
    expect(db.tables.leagues[0]).toMatchObject({ current_week: 2, status: 'active' })
    db.tables.matches[0].week_number = 2
    await LeagueService.advanceToNextWeek('A')
    expect(db.tables.leagues[0]).toMatchObject({ current_week: 2, status: 'completed' })
  })

  it('a failed fixtures read is an error, never "all played"', async () => {
    db.fail.add('matches.select')
    await expect(LeagueService.getWeekFixtures('A', 1)).rejects.toThrow("Could not load this week's matches. Try again.")
    await expect(LeagueService.advanceToNextWeek('A')).rejects.toThrow("Could not load this week's matches. Try again.")
    expect(db.tables.leagues[0].current_week).toBe(1)
  })

  it('surfaces a failed write', async () => {
    db.fail.add('leagues.update')
    await expect(LeagueService.advanceToNextWeek('A')).rejects.toThrow('Could not advance the week. Try again.')
  })

  it('does not skip a week when somebody else advanced it first', async () => {
    db.before = key => { if (key === 'leagues.update') db.tables.leagues[0].current_week = 2 }
    await expect(LeagueService.advanceToNextWeek('A')).rejects.toThrow('The week was not advanced')
    expect(db.tables.leagues[0].current_week).toBe(2)
  })
})
