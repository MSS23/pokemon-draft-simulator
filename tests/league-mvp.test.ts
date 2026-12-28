/** MVP table: totals from completed match reports, and the Mega and Tera Captain filters. */
import { describe, expect, it } from 'vitest'
import { mvpRows, rankMvp, type MvpSource } from '@/lib/league-mvp'
import type { ScoutMatchRow } from '@/lib/scouting'

const teams = [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Bravo' }]
const picks: MvpSource['picks'] = new Map([
  ['a1', { name: 'Garchomp', pokemonId: '445' }],
  ['a2', { name: 'Charizard-Mega-Y', pokemonId: '10035' }],
  ['a3', { name: 'Incineroar', pokemonId: '727' }],
  ['b1', { name: 'Tyranitar', pokemonId: '248' }],
  ['b2', { name: 'Rillaboom', pokemonId: '812' }],
])
const faint = (victimTeam: 'home' | 'away', victim: string, killer?: string, credit = 'direct') => ({ victimTeam, victim, killer, credit })
const report = (id: string, week: number, games: object[], over: Partial<ScoutMatchRow> = {}): ScoutMatchRow => ({
  id, week_number: week, status: 'completed', home_team_id: 'A', away_team_id: 'B',
  notes: JSON.stringify({ submissions: { home: { report: { games } } } }), ...over,
})
const g = (n: number, home: string[], events: object[], extra = {}) => ({ gameNumber: n, brought: { home, away: ['b1'] }, events, winner: 'home', ...extra })
const matches = [
  report('m1', 1, [
    g(1, ['a1', 'a2'], [faint('away', 'b1', 'a1'), faint('away', 'b1', 'a1', 'passive'), faint('home', 'a2', 'b1')]),
    g(2, ['a1', 'a3'], [faint('away', 'b1', 'a3'), faint('home', 'a1', undefined, 'none')]),
  ]),
  report('m2', 2, [g(1, ['a1'], [faint('away', 'b1', 'a1')])], { status: 'scheduled' }),
]
const rows = (over: Partial<MvpSource> = {}, captains?: Parameters<typeof mvpRows>[2]) => mvpRows({ matches, legacy: new Map(), picks, ...over }, teams, captains)
const row = (id: string, list = rows()) => list.find(r => r.pickId === id)

describe('mvpRows', () => {
  it('adds direct and passive KOs, deaths, difference, games and Bring %', () => {
    expect(row('a1')).toMatchObject({ kos: 2, passive: 1, deaths: 1, diff: 1, games: 2, bringPct: 100, teamName: 'Alpha' })
    expect(row('a2')).toMatchObject({ kos: 0, passive: 0, deaths: 1, diff: -1, games: 1, bringPct: 50 })
    expect(row('b1')).toMatchObject({ kos: 1, deaths: 3, diff: -2, games: 2, bringPct: 100 })
  })
  it('leaves out Pokemon that never appeared, unfinished matches and off-roster names', () => {
    expect(row('b2')).toBeUndefined()
    const off = [report('m3', 1, [g(1, ['species:Ditto'], [faint('away', 'b1', 'species:Ditto')])])]
    expect(rows({ matches: off }).map(r => r.pickId)).toEqual(['b1'])
  })
  it('counts older results as one game with no Bring %, for the right team only', () => {
    const old = [report('m4', 3, [], { notes: null })]
    const legacy = new Map([['m4', { A: { a1: { k: 5, d: 2 } }, B: { b1: { k: 1, d: 4 } } }]])
    const list = rows({ matches: old, legacy })
    expect(list).toHaveLength(2)
    expect(row('a1', list)).toMatchObject({ kos: 5, passive: 0, deaths: 2, diff: 3, games: 1, bringPct: null, teamId: 'A' })
  })
  it('keeps a traded Pokemon\'s older results with the team it played for, one row per team', () => {
    // a1 played for Alpha in week 1, was traded to Bravo, then faced Alpha in week 2.
    const old = [report('w1', 1, [], { notes: null }), report('w2', 2, [], { notes: null })]
    const legacy: MvpSource['legacy'] = new Map<string, Record<string, Record<string, { k: number; d: number }>>>([['w1', { A: { a1: { k: 5, d: 2 } } }], ['w2', { B: { a1: { k: 1, d: 3 } } }]])
    const list = rows({ matches: old, legacy })
    expect(list.map(r => [r.key, r.kos, r.deaths, r.games])).toEqual([['A|a1', 5, 2, 1], ['B|a1', 1, 3, 1]])
  })
  it('is empty without completed reports', () => expect(rows({ matches: [] })).toEqual([]))
})

describe('rankMvp', () => {
  it('sorts by the chosen number, best first', () => {
    const order = (sort: Parameters<typeof rankMvp>[1]) => rankMvp(rows(), sort).map(r => r.pickId)
    expect(order('kos')).toEqual(['a1', 'a3', 'b1', 'a2'])
    expect(order('diff')).toEqual(['a1', 'a3', 'a2', 'b1'])
    expect(order('bring')).toEqual(['a1', 'b1', 'a3', 'a2'])
    expect(order('games')).toEqual(['a1', 'b1', 'a3', 'a2'])
  })
  it('Megas: drafted as one, or showed its stone in a replay', () => {
    expect(rankMvp(rows(), 'kos', 'mega').map(r => r.pickId)).toEqual(['a2'])
    const stone = (item: string) => [report('m5', 1, [g(1, ['a1'], [], { revealed: { home: { a1: { moves: [], item } }, away: {} } })])]
    expect(rankMvp(rows({ matches: stone('Garchompite') }), 'kos', 'mega').map(r => r.pickId)).toEqual(['a1'])
    expect(rankMvp(rows({ matches: stone('Eviolite') }), 'kos', 'mega')).toEqual([])
  })
  it('Tera Captains: declared picks only', () => {
    expect(rankMvp(rows({}, { A: { pickIds: ['a3'] }, B: { pickIds: ['b2'] } }), 'kos', 'captain').map(r => r.pickId)).toEqual(['a3'])
    expect(rankMvp(rows(), 'kos', 'captain')).toEqual([])
  })
  it('Tera Captains: a traded captain is one only on the team that declared it', () => {
    const swapped = report('m6', 2, [g(1, ['a3'], [faint('home', 'a3', 'a1')], { brought: { home: ['a3'], away: ['a1'] } })])
    const list = rows({ matches: [...matches, swapped] }, { B: { pickIds: ['a1'] } })
    expect(list.filter(r => r.pickId === 'a1').map(r => [r.teamId, r.captain])).toEqual([['A', false], ['B', true]])
  })
})
