import { describe, it, expect } from 'vitest'
import {
  emptyBuild, exportTeamPaste, importTeamPaste, importTeamSets, natureLabel, pastedInvestment, readBuild, reconcileBuild, setWarnings,
  toggleBring4, toggleChosen, usableSet, validateSet,
  type BuildState,
} from '@/lib/prep/team-builder'
import { buildItems } from '@/lib/prep/build-items'
import { getPrepRules } from '@/lib/prep/format-rules'
import { evToSp, spToEv } from '@/lib/prep/stats'
import type { PrepData, PrepMon } from '@/lib/prep/types'

const RULES = getPrepRules('vgc-reg-md')
const EMPTY_BUILD = emptyBuild(RULES)

const mon = (pickId: string, name: string, abilities: string[]): PrepMon =>
  ({ pickId, pokemonId: pickId, name, types: [], stats: null, abilities })

const mons = [
  mon('p1', 'incineroar', ['Blaze', 'Intimidate']),
  mon('p2', 'garchomp', ['Sand Veil', 'Rough Skin']),
  mon('p3', 'charizard-mega-y', ['Drought']),
  mon('p4', 'toxapex', ['Regenerator']),
  mon('p5', 'dondozo', ['Unaware']),
  mon('p6', 'amoonguss', ['Regenerator']),
  mon('p7', 'tyranitar', ['Sand Stream']),
]

const move = (name: string) => ({ name, type: 'Normal', category: 'Physical' as const, basePower: 80, accuracy: 100, priority: 0, spread: false, contact: true, shortDesc: '' })
const data: PrepData = {
  version: 1,
  moves: { fakeout: move('Fake Out'), flareblitz: move('Flare Blitz'), knockoff: move('Knock Off'), uturn: move('U-turn'), earthquake: move('Earthquake') },
  learnsets: { incineroar: { from: 'champions', sdId: 'incineroar', moves: ['fakeout', 'flareblitz', 'knockoff', 'uturn'] } },
  unresolved: [],
  unknownMoves: [],
}

const SHOWDOWN = `Incineroar @ Sitrus Berry
Ability: Intimidate
Level: 50
EVs: 252 HP / 4 Atk / 252 Spe
Careful Nature
- Fake Out
- Flare Blitz
- Knock Off
- U-turn`

describe('importTeamPaste', () => {
  it('replaces a full lineup from parsed sets and keeps benched builds', () => {
    const team = mons.map(({ name }) => ({ name, moves: ['Protect'], evs: {}, ivs: {} }))
    const first = importTeamSets(team.slice(0,6), mons, EMPTY_BUILD, RULES).state
    const next = importTeamSets(team.slice(1), mons, { ...first, bring4: ['p1','p2'] }, RULES).state
    expect(next.chosen).toEqual(['p2','p3','p4','p5','p6','p7'])
    expect(next.bring4).toEqual(['p2'])
    expect(next.sets.p1).toEqual(first.sets.p1)
    expect(next.sets.p7.moves).toEqual(['protect'])
  })

  it('reads Showdown EVs as SP = floor((EV + 4) / 8) and keeps ability, item, nature and moves', () => {
    const r = importTeamPaste(SHOWDOWN, mons, EMPTY_BUILD, RULES)
    expect(r.state.chosen).toEqual(['p1'])
    const s = r.state.sets.p1
    expect(s.invest).toEqual({ hp: 32, atk: 1, spe: 32 })
    expect(s.ability).toBe('Intimidate')
    expect(s.item).toBe('Sitrus Berry')
    expect(s.nature).toBe('Careful')
    expect(s.moves).toEqual(['fakeout', 'flareblitz', 'knockoff', 'uturn'])
    expect(r.imported[0].note).toMatch(/\(EV \+ 4\) \/ 8/)
  })

  it('reads a Champions-style SP line as Stat Points unchanged', () => {
    const r = importTeamPaste('Garchomp @ Choice Scarf\nAbility: Rough Skin\nEVs: 2 HP / 32 Atk / 32 Spe\nJolly Nature\n- Earthquake', mons, EMPTY_BUILD, RULES)
    expect(r.state.sets.p2.invest).toEqual({ hp: 2, atk: 32, spe: 32 })
    expect(r.imported[0].note).toBeUndefined()
  })

  it('imports an over-66 EV spread untrimmed and flags it', () => {
    const { invest, note } = pastedInvestment({ evs: { hp: 252, atk: 252, def: 252 }, ivs: {} }, RULES)
    expect(invest).toEqual({ hp: 32, atk: 32, def: 32 })
    expect(note).toMatch(/96 SP, over 66/)
    const r = importTeamPaste('Incineroar\nEVs: 252 HP / 252 Atk / 252 Def', mons, EMPTY_BUILD, RULES)
    const set = r.state.sets.p1
    expect(validateSet(set, mons[0], data, RULES)[0]).toMatch(/^Over 66 SP/)
    expect(usableSet(set, RULES)).toBe(false)
  })

  it('the standard Incineroar paste is legal (65 SP is fine) and an off-data move is only a warning', () => {
    const r = importTeamPaste('Incineroar\nAbility: Intimidate\nEVs: 252 HP / 4 Atk / 252 SpD\nCareful Nature\n- Fake Out\n- Flare Blitz\n- Earthquake', mons, EMPTY_BUILD, RULES)
    const set = r.state.sets.p1
    expect(set.invest).toEqual({ hp: 32, atk: 1, spd: 32 })
    expect(validateSet(set, mons[0], data, RULES)).toEqual([])
    expect(setWarnings(set, mons[0], data)).toEqual(["Earthquake isn't in its known movepool; check it's legal"])
  })

  it('skips Pokemon not on the roster and ignores a 7th', () => {
    const names = ['Incineroar', 'Garchomp', 'Charizard-Mega-Y', 'Toxapex', 'Dondozo', 'Amoonguss', 'Tyranitar', 'Pikachu']
    const r = importTeamPaste(names.map(n => `${n}\n- Protect`).join('\n\n'), mons, EMPTY_BUILD, RULES)
    expect(r.state.chosen).toHaveLength(6)
    expect(r.skipped).toEqual([
      { name: 'Tyranitar', reason: 'only 6 can be brought' },
      { name: 'Pikachu', reason: 'not on your roster' },
    ])
  })

  it('leaves the build alone when nothing matches', () => {
    const r = importTeamPaste('Pikachu\n- Thunderbolt', mons, EMPTY_BUILD, RULES)
    expect(r.state).toBe(EMPTY_BUILD)
    expect(r.skipped[0].reason).toBe('not on your roster')
  })
})

describe('EV <-> SP conversion', () => {
  it('maps 252 / 4 / 0 exactly', () => {
    expect([252, 4, 0].map(evToSp)).toEqual([32, 1, 0])
    expect([32, 1, 0].map(spToEv)).toEqual([252, 4, 0])
  })
  it('round-trips every SP 0-32', () => {
    for (let sp = 0; sp <= 32; sp++) expect(evToSp(spToEv(sp))).toBe(sp)
  })
})

describe('exportTeamPaste', () => {
  it('shares a full 66 SP spread without forcing it into 510 EVs', () => {
    const paste = 'Incineroar\nSPs: 32 HP / 2 Atk / 32 SpD'
    const first = importTeamPaste(paste, mons, EMPTY_BUILD, RULES).state
    const text = exportTeamPaste(first, mons, data, RULES, 'sp')
    expect(text).toContain('SPs: 32 HP / 2 Atk / 32 SpD')
    expect(text).not.toContain('EVs:')
    expect(importTeamPaste(text, mons, EMPTY_BUILD, RULES).state).toEqual(first)
  })

  it('writes Level 50 and EVs = SP x 8 - 4, and round-trips through import', () => {
    const first = importTeamPaste(`${SHOWDOWN}\n\nCharizard-Mega-Y @ Charizardite Y\nAbility: Drought\nEVs: 32 SpA / 32 Spe / 2 HP\nTimid Nature\n- Heat Wave`, mons, EMPTY_BUILD, RULES)
    const text = exportTeamPaste(first.state, mons, data, RULES)
    expect(text).toContain('Level: 50')
    expect(text).toContain('Incineroar @ Sitrus Berry')
    expect(text).toContain('EVs: 252 HP / 4 Atk / 252 Spe')
    expect(text).toContain('- Fake Out')
    const again = importTeamPaste(text, mons, EMPTY_BUILD, RULES)
    expect(again.state.chosen).toEqual(first.state.chosen)
    expect(again.state.sets).toEqual(first.state.sets)
  })
})

describe('validateSet', () => {
  const inc = mons[0]
  const ok = { item: '', ability: 'Intimidate', nature: 'Careful', invest: { hp: 32, spe: 32 }, moves: ['fakeout'] }
  it('passes a legal set', () => expect(validateSet(ok, inc, data, RULES)).toEqual([]))
  it('flags more than 32 in a stat', () => expect(validateSet({ ...ok, invest: { hp: 33 } }, inc, data, RULES)[0]).toMatch(/most per stat is 32/))
  it('flags more than 66 in total', () => expect(validateSet({ ...ok, invest: { hp: 32, atk: 32, spe: 3 } }, inc, data, RULES)[0]).toMatch(/67 SP used/))
  it('flags an illegal ability', () => expect(validateSet({ ...ok, ability: 'Levitate' }, inc, data, RULES)[0]).toMatch(/not one of its abilities/))
  it('flags duplicate and over-4 moves', () => {
    const errs = validateSet({ ...ok, moves: ['fakeout', 'fakeout', 'uturn', 'knockoff', 'flareblitz'] }, inc, data, RULES)
    expect(errs).toContain('5 moves; the most is 4')
    expect(errs).toContain('Fake Out is listed twice')
  })
  it('flags unknown moves; a move outside the movepool data is a warning only', () => {
    const set = { ...ok, moves: ['notamove', 'earthquake'] }
    expect(validateSet(set, inc, data, RULES)).toEqual(['Unknown move notamove'])
    expect(setWarnings(set, inc, data)).toEqual(["Earthquake isn't in its known movepool; check it's legal"])
  })
  it('does not flag a spread under 66', () => expect(validateSet({ ...ok, invest: { hp: 1 } }, inc, data, RULES)).toEqual([]))
})

describe('build state', () => {
  it('falls back to empty for corrupt or old storage', () => {
    expect(readBuild(null, RULES)).toEqual(EMPTY_BUILD)
    expect(readBuild('junk', RULES)).toEqual(EMPTY_BUILD)
    expect(readBuild({ v: 0, chosen: ['p1'] }, RULES)).toEqual(EMPTY_BUILD)
    const r = readBuild({ v: 1, chosen: ['p1', 'p1', 2, 'p2'], bring4: ['p9', 'p2'], sets: { p1: { sp: { hp: 'x', atk: 4 }, moves: 'no' }, p2: null } }, RULES)
    expect(r).toEqual({ v: 2, statSystem: 'sp', chosen: ['p1', 'p2'], bring4: ['p2'], sets: { p1: { item: '', ability: '', nature: undefined, invest: { atk: 4 }, moves: [] } } })
  })

  it('clamps stored Stat Points and sanitises moves and nature', () => {
    const r = readBuild({ v: 1, chosen: ['p1'], bring4: [], sets: { p1: {
      sp: { hp: 99, atk: -3, def: 7.8, spa: Infinity, spd: '10', spe: 32 },
      moves: ['a', 'a', 'b', 3, 'c', 'd', 'e'], nature: 'Grumpy', ability: 5, item: 'Leftovers',
    } } }, RULES)
    const s = r.sets.p1
    expect(s.invest).toEqual({ hp: 32, atk: 0, def: 7, spe: 32 })
    expect(s.moves).toEqual(['a', 'b', 'c', 'd'])
    expect(s.nature).toBeUndefined()
    expect(s.ability).toBe('')
    expect(s.item).toBe('Leftovers')
    // 71 SP after clamping: kept, flagged, never fed to the other tabs.
    expect(usableSet(s, RULES)).toBe(false)
  })

  it('reconcileBuild drops ids no longer on the roster', () => {
    const state: BuildState = { v: 2, statSystem: 'sp', chosen: ['p1', 'gone'], bring4: ['gone'], sets: { gone: { item: '', ability: '', invest: {}, moves: [] } } }
    expect(reconcileBuild(state, ['p1', 'p2'])).toEqual({ v: 2, statSystem: 'sp', chosen: ['p1'], bring4: [], sets: {} })
    const clean: BuildState = { v: 2, statSystem: 'sp', chosen: ['p1'], bring4: [], sets: {} }
    expect(reconcileBuild(clean, ['p1'])).toBe(clean)
    expect(exportTeamPaste(reconcileBuild(state, ['p1']), mons, data, RULES)).not.toContain('gone')
  })

  it('caps chosen at 6 and bring-4 at 4', () => {
    let s: BuildState = EMPTY_BUILD
    for (const m of mons.slice(0, 6)) s = toggleChosen(s, m.pickId).state
    const seventh = toggleChosen(s, 'p7')
    expect(seventh.error).toMatch(/bring 6/)
    expect(seventh.state.chosen).toHaveLength(6)
    for (const m of mons.slice(0, 4)) s = toggleBring4(s, m.pickId).state
    expect(toggleBring4(s, 'p5').error).toMatch(/Only 4/)
    expect(toggleChosen(s, 'p1').state.bring4).toEqual(['p2', 'p3', 'p4'])
  })

  it('labels natures with their stat changes', () => {
    expect(natureLabel('Adamant')).toBe('Adamant (+Atk, -SpA)')
    expect(natureLabel('Serious')).toBe('Serious (neutral)')
  })
})

describe('explicit Stat Points in team imports', () => {
  const old = getPrepRules('vgc-reg-h')
  it('preserves SP in Champions and converts once for an EV format', () => {
    const paste = 'Incineroar\nSPs: 32 HP / 1 Atk / 32 SpD'
    expect(importTeamPaste(paste, mons, EMPTY_BUILD, RULES).state.sets.p1.invest).toEqual({ hp: 32, atk: 1, spd: 32 })
    expect(importTeamPaste(paste, mons, emptyBuild(old), old).state.sets.p1.invest).toEqual({ hp: 252, atk: 4, spd: 252 })
  })

  it('leaves the existing set alone if a conversion exceeds the EV limit', () => {
    const before = importTeamPaste(SHOWDOWN, mons, emptyBuild(old), old).state
    const after = importTeamPaste('Incineroar\nSP: 32 HP / 2 Atk / 32 SpD', mons, before, old)
    expect(after.skipped[0].reason).toContain('516 EVs')
    expect(after.state).toEqual(before)
  })

  it('does not reinterpret illegal explicit SP as EVs', () => {
    const after = importTeamPaste('Incineroar\nSPs: 33 HP', mons, EMPTY_BUILD, RULES)
    expect(after.skipped[0].reason).toContain('most per stat is 32')
    expect(after.state).toEqual(EMPTY_BUILD)
  })
})

it('avoids prefix collisions and ambiguous forms when applying a shared team', () => {
  const roster = [mon('a', 'mewtwo', []), mon('b', 'rotom-wash', []), mon('c', 'rotom-heat', [])]
  const paste = importTeamPaste('Mew @ Leftovers\n\nRotom @ Choice Scarf\n\nRotom-Wash @ Sitrus Berry', roster, EMPTY_BUILD, RULES)
  expect(paste.state.chosen).toEqual(['b'])
  expect(paste.skipped).toHaveLength(2)
})

describe('buildItems', () => {
  it.each([
    null, 'junk', { v: 0, sets: { p1: { item: 'Leftovers' } } }, { v: 2, sets: 'no' },
    { v: 1, sets: { p1: { item: 'Leftovers' }, p2: { item: 5 }, p3: { item: 'x'.repeat(80) } } },
    { v: 2, statSystem: 'ev', sets: { p1: { item: 'Choice Scarf', invest: { hp: 252 } } } },
  ])('gives the items readBuild gives: %j', raw => {
    const full = Object.entries(readBuild(raw, RULES).sets).map(([id, set]) => [id, set.item])
    expect([...buildItems(raw)]).toEqual(full)
  })
})
