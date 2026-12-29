/** Draft grades: letters, the reasons behind them, bargains, gaps, and drafts that cannot be fully judged. */
import { describe, expect, it } from 'vitest'
import { gradeDraft, gradeFor, tierAverage, type GradePick, type GradeOptions, type PoolEntry } from '@/lib/draft-grades'
import type { PrepData } from '@/lib/prep/types'

const learns = (sets: Record<string, string[]>) =>
  ({ moves: {}, learnsets: Object.fromEntries(Object.entries(sets).map(([name, moves]) => [name, { moves }])) }) as unknown as PrepData

const mon = (name: string, types: string[], extra: Partial<GradePick> = {}): GradePick =>
  ({ id: name, name, types, abilities: [], speed: 80, bst: 500, cost: 20, ...extra })

const POOL: PoolEntry[] = Array.from({ length: 10 }, (_, i) => ({ id: `pool-${i}`, bst: 500, cost: 20 }))
const DATA = learns({ cat: ['fakeout'], bird: ['tailwind'], friend: ['followme'], spinner: ['rapidspin'], rocky: ['stealthrock'], web: ['icywind'] })
const doubles: GradeOptions = { pool: POOL, prepData: DATA, doubles: true, draftType: 'points' }
const singles: GradeOptions = { ...doubles, doubles: false }
const grade = (picks: GradePick[], opts = doubles) => gradeDraft([{ id: 't', name: 'Team', picks }], opts).teams[0]

// Fakes Out, Tailwind, Follow Me, Intimidate and no type hole.
const COMPLETE = [
  mon('Cat', ['fire'], { abilities: ['Intimidate'] }), mon('Bird', ['flying']), mon('Friend', ['normal']), mon('Tank', ['steel']),
]

describe('letters', () => {
  it('has fixed boundaries', () => {
    expect([100, 75, 74, 60, 59, 45, 44, 0].map(gradeFor)).toEqual(['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D'])
  })

  it('gives every letter, from a complete team down to an overpaid one with nothing covered', () => {
    const at = (cost: number, picks = COMPLETE) => grade(picks.map(p => ({ ...p, cost }))).grade
    expect(at(20)).toBe('A')
    expect(at(20, COMPLETE.slice(1))).toBe('B') // no Intimidate
    expect(at(20, [mon('Bird', ['flying']), mon('Tank', ['steel'])])).toBe('C')
    expect(at(30, [mon('One', ['steel']), mon('Two', ['water'])])).toBe('D')
  })

  it('is the same every time, and a cheaper team never scores lower', () => {
    expect(grade(COMPLETE)).toEqual(grade(COMPLETE))
    const scores = [16, 18, 20, 21, 22, 40].map(cost => grade(COMPLETE.map(p => ({ ...p, cost }))).score)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
    expect(Math.max(...scores)).toBeLessThanOrEqual(100)
    expect(Math.min(...scores)).toBeGreaterThanOrEqual(0)
  })
})

describe('reasons', () => {
  it('say what is covered, what is missing and what was paid, and add up to the score', () => {
    const { reasons, score } = grade([mon('Cat', ['fire'], { cost: 25 }), mon('Bird', ['flying'], { cost: 25 })])
    const text = reasons.map(r => r.text)
    expect(text).toContain('Covers Speed control and Fake Out')
    expect(text).toContain('Missing Intimidate and Redirection')
    expect(text).toContain('Paid 10 points more than the going rate for similar Pokémon')
    const total = (key: 'points' | 'max') => reasons.reduce((n, r) => n + r[key], 0)
    expect(total('max')).toBe(100)
    expect(total('points')).toBe(score)
  })

  it('names a type hole, and drops it once the team resists that type as often', () => {
    const weak = [mon('A', ['dragon']), mon('B', ['grass']), mon('C', ['ground'])]
    const open = grade(weak)
    expect(open.gaps).toContainEqual({ kind: 'type', type: 'ice', weak: 3, resist: 0 })
    expect(open.reasons.find(r => r.part === 'types')).toMatchObject({ tone: 'bad', text: expect.stringContaining('Ice') })
    const answered = grade([...weak, mon('D', ['steel']), mon('E', ['water']), mon('F', ['fire'])])
    expect(answered.gaps).not.toContainEqual(expect.objectContaining({ type: 'ice' }))
  })
})

describe('roles by format', () => {
  it('asks doubles teams for Intimidate, speed control, Fake Out and redirection', () => {
    const t = grade([mon('Tank', ['steel'])])
    expect(t.roles.map(r => r.id)).toEqual(['intimidate', 'speed', 'fakeout', 'redirect'])
    expect(t.gaps.filter(g => g.kind === 'role')).toHaveLength(4)
  })
  it('asks singles teams for hazards and hazard removal, and never for Fake Out', () => {
    const t = grade([mon('Rocky', ['rock']), mon('Spinner', ['water'])], singles)
    expect(t.roles.find(r => r.id === 'hazards')?.have).toEqual(['Rocky'])
    expect(t.roles.find(r => r.id === 'removal')?.have).toEqual(['Spinner'])
    expect(t.roles.map(r => r.id)).not.toContain('fakeout')
    expect(t.gaps.flatMap(g => (g.kind === 'role' ? [g.id] : []))).toEqual(['speed', 'intimidate'])
  })
})

describe('value', () => {
  it('averages the pool within 25 base stats of the Pokemon', () => {
    const pool = [{ id: 'a', bst: 500, cost: 20 }, { id: 'b', bst: 525, cost: 22 }, { id: 'c', bst: 526, cost: 90 }]
    expect(tierAverage({ id: 'x', bst: 500 }, pool)).toBe(21)
    expect(tierAverage({ id: 'x', bst: 300 }, pool)).toBeNull()
    expect(tierAverage({ id: 'x', bst: 0 }, pool)).toBeNull()
  })

  it('does not call a Pokemon the format prices down a steal', () => {
    const slow = { id: 'slow', bst: 500, cost: 5 }
    const pool = [...POOL, slow]
    expect(tierAverage(slow, pool)).toBe(5)
    expect(gradeDraft([{ id: 't', name: 'T', picks: [mon('slow', ['normal'], { cost: 5 })] }], { ...doubles, pool }).steals).toEqual([])
  })

  it('lists steals best first across teams, without fair or overpaid picks', () => {
    const { steals } = gradeDraft([
      { id: 'a', name: 'A', picks: [mon('Small', ['fire'], { cost: 18 }), mon('Fair', ['fire'])] },
      { id: 'b', name: 'B', picks: [mon('Big', ['fire'], { cost: 9 }), mon('Over', ['fire'], { cost: 33 })] },
    ], doubles)
    expect(steals.map(s => [s.pick.name, s.teamId, s.delta])).toEqual([['Big', 'b', 11], ['Small', 'a', 2]])
  })

  it('judges auction prices against what this draft paid, not the list', () => {
    const teams = [
      { id: 'a', name: 'A', picks: [mon('Won cheap', ['fire'], { cost: 40 })] },
      { id: 'b', name: 'B', picks: [mon('Won dear', ['fire'], { cost: 60 })] },
    ]
    const { steals, teams: graded } = gradeDraft(teams, { ...doubles, draftType: 'auction' })
    expect(steals.map(s => [s.pick.name, s.expected, s.delta])).toEqual([['Won cheap', 50, 10]])
    expect(graded[0].score).toBeGreaterThan(graded[1].score)
  })
})

describe('what cannot be judged', () => {
  it('leaves an empty team ungraded', () => {
    const t = grade([])
    expect(t.grade).toBeNull()
    expect(t.gaps).toEqual([])
    expect(t.reasons[0].text).toContain('No Pokémon drafted')
  })
  it('leaves value out of a tier draft and still grades out of 100', () => {
    const { teams: [t], steals } = gradeDraft([{ id: 't', name: 'T', picks: COMPLETE }], { ...doubles, draftType: 'tiered' })
    expect(steals).toEqual([])
    expect(t.reasons.map(r => r.part)).not.toContain('value')
    expect([t.score, t.grade]).toEqual([100, 'A'])
    expect(t.keyPicks.map(p => p.name)).toEqual(['Cat', 'Bird', 'Friend'])
  })
  it('reports no missing moves while movepools are not loaded, but still judges abilities', () => {
    const t = grade([mon('Tank', ['steel'])], { ...doubles, prepData: null })
    expect(t.gaps).toEqual([{ kind: 'role', id: 'intimidate', label: 'Intimidate' }])
  })
  it('grades picks with unknown stats on coverage only', () => {
    expect(grade([mon('Mystery', ['steel'], { bst: 0 })]).reasons.map(r => r.part)).not.toContain('value')
  })
})

it('groups base Speed and picks the three dearest as key picks', () => {
  const t = grade([
    mon('Slow', ['steel'], { speed: 30, cost: 1 }), mon('Quick', ['fire'], { speed: 100, cost: 9 }), mon('Mid', ['fire'], { speed: 99, cost: 5 }),
    mon('Edge', ['fire'], { speed: 60, cost: 7 }),
  ])
  expect([t.speed.fast, t.speed.mid, t.speed.slow].map(g => g.map(p => p.name))).toEqual([['Quick'], ['Mid', 'Edge'], ['Slow']])
  expect(t.keyPicks.map(p => p.name)).toEqual(['Quick', 'Edge', 'Mid'])
  expect(t.spent).toBe(22)
})
