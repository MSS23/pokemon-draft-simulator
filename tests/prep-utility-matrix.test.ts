/**
 * Utility matrix (Matchup doc "Utility: you vs them"): who on each side fills each role,
 * Intimidate by ability, hazards by move, and the order per format.
 */
import { describe, expect, it } from 'vitest'
import { getPrepRules } from '@/lib/prep/format-rules'
import { utilityMatrix, utilityRoles } from '@/lib/prep/utility-matrix'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'

const mv = (name: string, category: PrepMove['category'] = 'Status', priority = 0): PrepMove => ({
  name, type: 'Normal', category, basePower: category === 'Status' ? 0 : 40, accuracy: 100, priority, spread: false, contact: false, shortDesc: '',
})
const data: PrepData = {
  version: 1,
  moves: {
    fakeout: mv('Fake Out', 'Physical', 3), stealthrock: mv('Stealth Rock'), spikes: mv('Spikes'), defog: mv('Defog'),
    tailwind: mv('Tailwind'), stoneaxe: mv('Stone Axe', 'Physical'), rapidspin: mv('Rapid Spin', 'Physical'),
  },
  learnsets: {
    incineroar: { from: 'champions', sdId: 'incineroar', moves: ['fakeout'] },
    garchomp: { from: 'champions', sdId: 'garchomp', moves: ['stealthrock', 'spikes'] },
    kleavor: { from: 'champions', sdId: 'kleavor', moves: ['stoneaxe', 'defog'] },
    talonflame: { from: 'champions', sdId: 'talonflame', moves: ['tailwind', 'defog'] },
  },
  unresolved: [],
  unknownMoves: [],
}
const mon = (name: string, abilities: string[], set?: PrepMon['set']): PrepMon => ({
  pickId: `p-${name}`, pokemonId: name, name, types: [], abilities, stats: null, ...(set && { set }),
})
const incineroar = mon('incineroar', ['Blaze', 'Intimidate'])
const garchomp = mon('garchomp', ['Rough Skin'])
const kleavor = mon('kleavor', ['Swarm'])
const talonflame = mon('talonflame', ['Gale Wings'])

const names = (ms: PrepMon[]) => ms.map(m => m.name)
const row = (rows: ReturnType<typeof utilityMatrix>, id: string) => rows.find(r => r.role.id === id)!

describe('utilityMatrix', () => {
  const rows = utilityMatrix([incineroar, garchomp], [kleavor, talonflame], data, getPrepRules('vgc-reg-md'))

  it('counts Intimidate from abilities and Fake Out from the movepool, per side', () => {
    expect(names(row(rows, 'intimidate').you)).toEqual(['incineroar'])
    expect(row(rows, 'intimidate').them).toEqual([])
    expect(names(row(rows, 'fakeout').you)).toEqual(['incineroar'])
  })

  it('lists hazards by the hazard they set, and removal', () => {
    expect(names(row(rows, 'stealthrock').you)).toEqual(['garchomp'])
    expect(names(row(rows, 'stealthrock').them)).toEqual(['kleavor']) // Stone Axe sets Stealth Rock
    expect(names(row(rows, 'spikes').you)).toEqual(['garchomp'])
    expect(names(row(rows, 'removal').them)).toEqual(['kleavor', 'talonflame'])
    expect(names(row(rows, 'tailwind').them)).toEqual(['talonflame'])
  })

  it('a set with moves counts only that set', () => {
    const built = mon('incineroar', ['Blaze', 'Intimidate'], { name: 'Incineroar', ability: 'Blaze', moves: ['Flare Blitz'], evs: {}, ivs: {} })
    const r = utilityMatrix([built], [], data, getPrepRules('vgc-reg-md'))
    expect(row(r, 'intimidate').you).toEqual([])
    expect(row(r, 'fakeout').you).toEqual([])
  })

  it('without movepools it still reads abilities', () => {
    const r = utilityMatrix([incineroar, garchomp], [], null, getPrepRules('vgc-reg-md'))
    expect(names(row(r, 'intimidate').you)).toEqual(['incineroar'])
    expect(row(r, 'stealthrock').you).toEqual([])
  })
})

describe('utilityRoles order', () => {
  it('doubles puts VGC utility first', () => {
    const ids = utilityRoles(getPrepRules('vgc-reg-md')).map(r => r.id)
    expect(ids.slice(0, 3)).toEqual(['fakeout', 'intimidate', 'redirect'])
    expect(ids).toContain('wideguard')
  })

  it('singles puts hazards first and drops doubles-only roles', () => {
    const ids = utilityRoles(getPrepRules('gen9-ou')).map(r => r.id)
    expect(ids.slice(0, 5)).toEqual(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'removal'])
    expect(ids).not.toContain('redirect')
    expect(ids).not.toContain('wideguard')
    expect(ids).toContain('intimidate')
  })
})

describe('weather and terrain rows', () => {
  const weatherData: PrepData = {
    ...data,
    moves: { ...data.moves, raindance: mv('Rain Dance') },
    learnsets: {
      ...data.learnsets,
      politoed: { from: 'champions', sdId: 'politoed', moves: ['raindance'] },
      garchomp: { from: 'champions', sdId: 'garchomp', moves: ['raindance'] },
    },
  }
  const politoed = mon('politoed', ['Drizzle'])
  const tmOnly = mon('garchomp', ['Rough Skin'])
  const withSet = mon('garchomp', ['Rough Skin'], { name: 'Garchomp', moves: ['Rain Dance'], evs: {}, ivs: {} } as PrepMon['set'])

  it('counts a setter ability, not a TM in the movepool', () => {
    const rows = utilityMatrix([politoed, tmOnly], [], weatherData, getPrepRules('vgc-reg-md'))
    expect(names(row(rows, 'weather').you)).toEqual(['politoed'])
  })

  it('counts the setting move when it is in the coach’s set', () => {
    const rows = utilityMatrix([withSet], [], weatherData, getPrepRules('vgc-reg-md'))
    expect(names(row(rows, 'weather').you)).toEqual(['garchomp'])
  })
})

describe('roles seen in past games', () => {
  const rules = getPrepRules('vgc-reg-md')
  const seen = { 'p-talonflame': { moves: ['Tailwind'], abilities: [] }, 'p-kleavor': { moves: ['Fake Out'], abilities: [] } }
  const rows = utilityMatrix([garchomp], [kleavor, talonflame], data, rules, seen)

  it('marks the Pokemon seen using it, apart from those that only learn it', () => {
    expect(row(rows, 'tailwind').seen).toEqual(['p-talonflame'])
    const plain = utilityMatrix([garchomp], [kleavor, talonflame], data, rules)
    expect(names(row(plain, 'tailwind').them)).toEqual(['talonflame'])
    expect(plain.flatMap(r => r.seen)).toEqual([])
  })

  it('a seen move counts even when our movepool data lacks it', () => {
    expect(names(row(rows, 'fakeout').them)).toEqual(['kleavor'])
  })
})
