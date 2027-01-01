/** Head-to-head and form: a recap reads only the weeks before its own, and a failed read is never "no results". */
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, fail: '' }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  let rows = db.tables[table] ?? []
  let single = false
  const q: Record<string, unknown> = {
    select: () => q, or: () => q,
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q },
    in: (c: string, v: unknown[]) => { rows = rows.filter(r => v.includes(r[c])); return q },
    lt: (c: string, v: number) => { rows = rows.filter(r => Number(r[c]) < v); return q },
    order: (c: string, { ascending }: { ascending: boolean }) => { rows = [...rows].sort((a, b) => (Number(a[c]) - Number(b[c])) * (ascending ? 1 : -1)); return q },
    limit: (n: number) => { rows = rows.slice(0, n); return q },
    maybeSingle: () => { single = true; return q },
    then: (done: (v: unknown) => unknown) => Promise.resolve(db.fail === table
      ? { data: null, error: { message: 'network' } }
      : { data: single ? rows[0] ?? null : rows, error: null }).then(done),
  }
  return q
} } }))

import { LeagueStatsService } from '@/lib/league-stats-service'

// Team a wins weeks 1 to 6, then loses weeks 7 and 8.
const played = Array.from({ length: 8 }, (_, i) => ({
  id: `m${i + 1}`, week_number: i + 1, status: 'completed', home_team_id: 'a', away_team_id: 'b',
  home_score: i < 6 ? 4 : 0, away_score: i < 6 ? 1 : 4, winner_team_id: i < 6 ? 'a' : 'b', notes: null,
}))
const signIn = (id: string | null) => { (window as unknown as { Clerk?: object }).Clerk = { loaded: true, user: id ? { id } : null } }
beforeEach(() => {
  signIn('viewer')
  db.fail = ''
  db.tables = { teams: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], matches: played, match_games: [] }
})

it('counts head-to-head up to the week before the recap', async () => {
  const recap = await LeagueStatsService.getHeadToHeadRecord('a', 'b', 4)
  expect(recap).toMatchObject({ wins: 3, losses: 0, totalMatches: 3, avgPointsFor: 4, avgPointsAgainst: 1 })
  expect(recap!.matches.map(m => m.weekNumber)).toEqual([1, 2, 3])
  expect(await LeagueStatsService.getHeadToHeadRecord('a', 'b')).toMatchObject({ wins: 6, losses: 2, totalMatches: 8 })
})

it('takes the last five from the weeks before the recap, and keeps the two answers apart in the cache', async () => {
  expect((await LeagueStatsService.getTeamForm('a'))!.form).toEqual(['W', 'W', 'W', 'L', 'L'])
  expect((await LeagueStatsService.getTeamForm('a', 7))!.form).toEqual(['W', 'W', 'W', 'W', 'W'])
  expect((await LeagueStatsService.getTeamForm('a', 1))!.form).toEqual([])
  expect((await LeagueStatsService.getTeamForm('a'))!.form).toEqual(['W', 'W', 'W', 'L', 'L'])
})

it('never serves one viewer the form another viewer was allowed to read', async () => {
  signIn('member')
  const form = async () => (await LeagueStatsService.getTeamForm('a', 6))!.form
  expect(await form()).toHaveLength(5)
  db.tables.matches = []
  expect(await form()).toHaveLength(5) // cached for the same viewer
  signIn('someone-else')
  expect(await form()).toEqual([])
  signIn(null)
  expect(await form()).toEqual([])
})

it('does not keep an answer whose viewer signed out while it was read', async () => {
  signIn('leaving')
  const all = db.tables.matches
  db.tables.matches = all.slice(0, 1) // what the later reads answer once the session is gone
  const reading = LeagueStatsService.getTeamForm('a', 5)
  signIn(null)
  expect((await reading)!.form).toHaveLength(1)
  db.tables.matches = all
  signIn('leaving')
  expect((await LeagueStatsService.getTeamForm('a', 5))!.form).toHaveLength(4)
})

it.each(['matches', 'teams'])('rejects when %s cannot be read, and answers once it can', async table => {
  const team = table === 'matches' ? 'b' : 'c'
  db.tables.teams = [{ id: team, name: 'T' }]
  db.fail = table
  await expect(LeagueStatsService.getTeamForm(team)).rejects.toMatchObject({ message: 'network' })
  db.fail = ''
  expect((await LeagueStatsService.getTeamForm(team))!.form).toHaveLength(5)
})
