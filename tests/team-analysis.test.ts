import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FLAG_CATEGORIES } from '@/lib/prep/flags'
import type { Pokemon, PokemonStats } from '@/types'
import type { PrepData } from '@/lib/prep/types'
import {
  STAT_KEYS,
  averageStats,
  defenceMatrix,
  evaluatePick,
  learnsetKey,
  roleCoverage,
  roleView,
  ROLE_COPY,
  ROLE_GROUPS,
  sortRoster,
  spendSummary,
  stabTypeCount,
} from '@/lib/team-analysis'

const mon = (name: string, types: string[], stats: Partial<PokemonStats> = {}, abilities: string[] = ['Pressure'], cost = 10): Pokemon => {
  const base = { hp: 80, attack: 80, defense: 80, specialAttack: 80, specialDefense: 80, speed: 80, ...stats }
  const total = stats.total ?? base.hp + base.attack + base.defense + base.specialAttack + base.specialDefense + base.speed
  return {
    id: name, name, sprite: '', cost, isLegal: true, abilities,
    types: types.map(t => ({ name: t, color: '#000' })),
    stats: { ...base, total },
  }
}

const row = (roster: Pokemon[], type: string, overrides?: Record<string, string>) =>
  defenceMatrix(roster, overrides).find(r => r.type === type)!

describe('sortRoster', () => {
  const roster = [
    mon('A', ['normal'], { hp: 50, attack: 90, defense: 70, specialAttack: 40, specialDefense: 60, speed: 100 }),
    mon('B', ['normal'], { hp: 100, attack: 30, defense: 120, specialAttack: 110, specialDefense: 20, speed: 50 }),
    mon('C', ['normal'], { hp: 70, attack: 60, defense: 50, specialAttack: 70, specialDefense: 90, speed: 75 }),
  ]

  it.each(STAT_KEYS)('sorts by %s, descending by default and ascending on request', key => {
    const desc = sortRoster(roster, key).map(p => p.stats[key])
    expect(desc).toEqual([...desc].sort((a, b) => b - a))
    const asc = sortRoster(roster, key, 'asc').map(p => p.stats[key])
    expect(asc).toEqual([...asc].sort((a, b) => a - b))
  })

  it('keeps pick order for ties and does not mutate the roster', () => {
    const tied = [mon('X', ['fire'], { speed: 90 }), mon('Y', ['fire'], { speed: 90 }), mon('Z', ['fire'], { speed: 100 })]
    expect(sortRoster(tied, 'speed').map(p => p.name)).toEqual(['Z', 'X', 'Y'])
    expect(sortRoster(tied, 'speed', 'asc').map(p => p.name)).toEqual(['X', 'Y', 'Z'])
    expect(tied.map(p => p.name)).toEqual(['X', 'Y', 'Z'])
  })
})

describe('averageStats', () => {
  it('is null for an empty roster', () => {
    expect(averageStats([])).toBeNull()
  })

  it('rounds each mean', () => {
    const avg = averageStats([mon('A', ['normal'], { speed: 100 }), mon('B', ['normal'], { speed: 51 })])!
    expect(avg.speed).toBe(76) // 75.5
    expect(avg.hp).toBe(80)
    expect(avg.total).toBe(Math.round((500 + 451) / 2)) // 475.5
  })
})

describe('spendSummary', () => {
  it('reserves 1 point per later slot', () => {
    expect(spendSummary({ budgetTotal: 100, costs: [20, 15], maxPicks: 6 }))
      .toEqual({ spent: 35, left: 65, slotsLeft: 4, maxPerSlot: 62 })
  })

  it('gives null budget fields for tiered drafts', () => {
    expect(spendSummary({ budgetTotal: null, costs: [3, 4], maxPicks: 6 }))
      .toEqual({ spent: 7, left: null, slotsLeft: 4, maxPerSlot: null })
  })

  it('is 0 per slot on a full roster and never negative', () => {
    expect(spendSummary({ budgetTotal: 50, costs: [10, 10, 10], maxPicks: 3 }))
      .toEqual({ spent: 30, left: 20, slotsLeft: 0, maxPerSlot: 0 })
    expect(spendSummary({ budgetTotal: 10, costs: [9], maxPicks: 6 }).maxPerSlot).toBe(0)
    expect(spendSummary({ budgetTotal: 100, costs: [], maxPicks: 1 }).maxPerSlot).toBe(100)
  })
})

describe('defenceMatrix', () => {
  it('has 18 rows with one cell per roster member', () => {
    const rows = defenceMatrix([mon('A', ['fire']), mon('B', ['water'])])
    expect(rows).toHaveLength(18)
    expect(rows.every(r => r.cells.length === 2)).toBe(true)
  })

  it('applies the OVR. WEAK rule: more resists, equal, fewer', () => {
    const resist = row([mon('W', ['water']), mon('F', ['fire']), mon('G', ['grass'])], 'fire')
    expect([resist.resist, resist.weak, resist.verdict]).toEqual([2, 1, 'resist'])
    const ntrl = row([mon('W', ['water']), mon('G', ['grass'])], 'fire')
    expect(ntrl.verdict).toBe('ntrl')
    const weak = row([mon('W', ['water']), mon('G', ['grass']), mon('B', ['bug'])], 'fire')
    expect([weak.verdict, weak.hole]).toEqual(['weak', false])
  })

  it('counts immunities as resists and flags holes', () => {
    const ghost = row([mon('N', ['normal']), mon('P', ['psychic'])], 'ghost')
    expect([ghost.immune, ghost.resist, ghost.weak, ghost.verdict]).toEqual([1, 1, 1, 'ntrl'])
    const hole = row([mon('G', ['grass']), mon('B', ['bug']), mon('I', ['ice']), mon('N', ['normal'])], 'fire')
    expect([hole.weak, hole.hole]).toEqual([3, true])
  })

  it('Levitate removes a Ground weakness when it is the only ability', () => {
    const cell = row([mon('Rotom-Heat', ['electric', 'fire'], {}, ['Levitate'])], 'ground').cells[0]
    expect(cell).toEqual({ mult: 0 })
  })

  it('shows Levitate as maybe when it is one of several abilities, and an override makes it certain', () => {
    const p = mon('Zapper', ['electric'], {}, ['Static', 'Levitate'])
    const maybe = row([p], 'ground')
    expect(maybe.cells[0]).toEqual({ mult: 2, maybe: { ability: 'Levitate', mult: 0 }, maybes: [{ ability: 'Levitate', mult: 0 }] })
    expect(maybe.verdict).toBe('weak')
    const certain = row([p], 'ground', { Zapper: 'Levitate' })
    expect(certain.cells[0]).toEqual({ mult: 0 })
    expect(certain.verdict).toBe('resist')
    expect(row([p], 'ground', { Zapper: 'Static' }).cells[0]).toEqual({ mult: 2 })
  })

  it('Thick Fat halves Fire and Ice', () => {
    const p = mon('Fatty', ['normal'], {}, ['Thick Fat'])
    expect(row([p], 'fire').cells[0].mult).toBe(0.5)
    expect(row([p], 'ice').cells[0].mult).toBe(0.5)
    expect(row([mon('Mamo', ['ice', 'ground'], {}, ['Thick Fat'])], 'fire').cells[0].mult).toBe(1)
  })
})

describe('stabTypeCount', () => {
  it('counts both types of dual-type Pokemon and lists every type', () => {
    const counts = stabTypeCount([mon('A', ['fire', 'flying']), mon('B', ['fire']), mon('C', ['Water', 'flying'])])
    expect(counts.fire).toBe(2)
    expect(counts.flying).toBe(2)
    expect(counts.water).toBe(1)
    expect(counts.dragon).toBe(0)
    expect(Object.keys(counts)).toHaveLength(18)
  })
})

describe('learnsetKey', () => {
  it('maps pool names to learnset keys for Megas and forms', () => {
    expect(learnsetKey('Charizard-Mega-Y')).toBe('charizard-mega-y')
    expect(learnsetKey('Rotom-Wash')).toBe('rotom-wash')
    expect(learnsetKey('Incineroar')).toBe('incineroar')
  })
})

describe('with real prep data', () => {
  const dir = join(process.cwd(), 'public', 'data')
  const { prepDataHash } = JSON.parse(readFileSync(join(dir, 'format-manifest.json'), 'utf8'))
  const data = JSON.parse(readFileSync(join(dir, `prep_${prepDataHash}.json`), 'utf8')) as PrepData

  it('has movepools under the keys learnsetKey produces', () => {
    for (const name of ['Charizard-Mega-Y', 'Rotom-Wash', 'Incineroar']) expect(data.learnsets[learnsetKey(name)]).toBeDefined()
  })

  it('Incineroar covers Fake Out; a team without it lists Fake Out as missing', () => {
    const inc = mon('Incineroar', ['fire', 'dark'], {}, ['Blaze', 'Intimidate'])
    const zard = mon('Charizard-Mega-Y', ['fire', 'flying'], {}, ['Drought'])
    const withInc = roleCoverage([inc, zard], data)
    expect(withInc.rows.find(r => r.flag === 'fakeout')!.learners).toEqual(['Incineroar'])
    expect(withInc.rows.find(r => r.flag === 'fakeout')!.categoryLabel).toBe('Fake Out')
    expect(withInc.missing.map(m => m.category)).not.toContain('fakeout')

    const without = roleCoverage([zard, mon('Rotom-Wash', ['electric', 'water'], {}, ['Levitate'])], data)
    expect(without.missing).toContainEqual({ category: 'fakeout', label: 'Fake Out' })
    // Drought is a flagged ability, so the field category is covered
    expect(without.missing.map(m => m.category)).not.toContain('field')
  })

  it('roleView: covered / missing counts, plain copy, groups and missing-first order', () => {
    const inc = mon('Incineroar', ['fire', 'dark'], {}, ['Blaze', 'Intimidate'])
    const zard = mon('Charizard-Mega-Y', ['fire', 'flying'], {}, ['Drought'])
    const view = roleView([inc, zard], data)
    expect(view.total).toBe(12)
    expect(view.covered).toBe(view.total - view.missing.length)
    expect(view.groups.map(g => g.title)).toEqual(['Core', 'Support', 'Damage and setup'])
    for (const g of view.groups) {
      const firstCovered = g.cards.findIndex(c => c.learners.length > 0)
      if (firstCovered >= 0) expect(g.cards.slice(firstCovered).every(c => c.learners.length > 0)).toBe(true)
    }
    const fake = view.groups[0].cards.find(c => c.id === 'fakeout')!
    expect(fake).toMatchObject({ title: 'Fake Out', learners: ['Incineroar'] })
    expect(fake.moves).toEqual([{ label: 'Fake Out', learners: ['Incineroar'] }])
    const field = view.groups[1].cards.find(c => c.id === 'field')!
    expect(field.learners).toContain('Charizard-Mega-Y')
    // a missing fixed-list role names the moves nobody learns; a missing open-ended one has none
    for (const c of view.missing) {
      expect(c.none).toBe(ROLE_COPY[c.id].none)
      if (FLAG_CATEGORIES.find(f => f.id === c.id)!.flags) expect(c.options.length).toBeGreaterThan(0)
    }
  })

  it('roleView on an empty roster: every role missing, in group order', () => {
    const view = roleView([], data)
    expect(view.covered).toBe(0)
    expect(view.missing.map(c => c.id)).toEqual(ROLE_GROUPS.flatMap(g => g.roles))
    expect(view.missing.find(c => c.id === 'fakeout')!.none).toBe('Nobody can Fake Out')
  })

  it('every flag category has copy and a group', () => {
    const grouped = ROLE_GROUPS.flatMap(g => g.roles)
    for (const c of FLAG_CATEGORIES) {
      expect(ROLE_COPY[c.id]).toBeDefined()
      expect(grouped).toContain(c.id)
    }
  })

  it('evaluatePick: a second Fake Out user deepens the role instead of filling it', () => {
    const zard = mon('Charizard-Mega-Y', ['fire', 'flying'], {}, ['Drought'])
    const inc = mon('Incineroar', ['fire', 'dark'], {}, ['Blaze', 'Intimidate'])
    const kanga = mon('Kangaskhan', ['normal'], {}, ['Scrappy'])
    const ev = evaluatePick([zard, inc], kanga, { budgetLeft: null, prep: data })
    expect(ev.rolesGained).not.toContain('Fake Out')
    expect(ev.rolesDeepened).toContainEqual({ title: 'Fake Out', count: 2 })
    expect(ev.rolesDeepened.map(r => r.title)).not.toContain('Protect moves')
  })

  it('evaluatePick reports roles gained', () => {
    const zard = mon('Charizard-Mega-Y', ['fire', 'flying'], {}, ['Drought'])
    const inc = mon('Incineroar', ['fire', 'dark'], {}, ['Blaze', 'Intimidate'])
    expect(evaluatePick([zard], inc, { budgetLeft: null, prep: data }).rolesGained).toContain('Fake Out')
  })
})

describe('evaluatePick', () => {
  const grass = mon('Leafy', ['grass'], { speed: 100 })
  const slow = mon('Slow', ['normal'], { speed: 50 })
  const water = mon('Splash', ['water'], { speed: 80 }, ['Pressure'], 12)

  it('lists weaknesses fixed and added', () => {
    const ev = evaluatePick([grass], water, { budgetLeft: 40 })
    expect(ev.fixesWeak).toContain('fire') // weak -> ntrl
    expect(ev.addsWeak).toEqual(expect.arrayContaining(['electric', 'grass'])) // resist -> ntrl
    expect(ev.addsWeak).not.toContain('fire')
    expect(ev.rolesGained).toEqual([])
    expect(ev.rolesDeepened).toEqual([])
    expect(ev.pointsLeftAfter).toBe(28)
  })

  it('reports new holes', () => {
    const roster = [mon('G', ['grass']), mon('B', ['bug'])]
    expect(evaluatePick(roster, mon('I', ['ice']), { budgetLeft: null }).newHoles).toContain('fire')
  })

  it('ranks speed among the team after the pick', () => {
    expect(evaluatePick([grass, slow], water, { budgetLeft: null }).speedRank).toEqual({ rank: 2, of: 3 })
    expect(evaluatePick([], water, { budgetLeft: null }).speedRank).toEqual({ rank: 1, of: 1 })
    expect(evaluatePick([grass], mon('Tie', ['fire'], { speed: 100 }), { budgetLeft: null }).speedRank).toEqual({ rank: 1, of: 2 })
  })
})
