import { describe, it, expect } from 'vitest'
import {
  coverageMoves, groupMoves, matchupNotesKey, parseNotes, sanitizeNotes, superEffectiveHitters,
  superEffectiveVia, threatMap, threats, weakSummary, EMPTY_NOTES,
} from '@/lib/prep/matchup-doc'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'

const mv = (name: string, type: string, category: PrepMove['category'], basePower: number, extra: Partial<PrepMove> = {}): PrepMove => ({
  name, type, category, basePower, accuracy: 100, priority: 0, spread: false, contact: false, shortDesc: `${name} desc`, ...extra,
})

const data: PrepData = {
  version: 1,
  moves: {
    icebeam: mv('Ice Beam', 'Ice', 'Special', 90),
    blizzard: mv('Blizzard', 'Ice', 'Special', 110, { accuracy: 70 }),
    icywind: mv('Icy Wind', 'Ice', 'Special', 55, { spread: true }),
    flamethrower: mv('Flamethrower', 'Fire', 'Special', 90),
    earthquake: mv('Earthquake', 'Ground', 'Physical', 100, { spread: true }),
    stoneedge: mv('Stone Edge', 'Rock', 'Physical', 100, { accuracy: 80 }),
    rockslide: mv('Rock Slide', 'Rock', 'Physical', 75, { accuracy: 90, spread: true }),
    extremespeed: mv('Extreme Speed', 'Normal', 'Physical', 80, { priority: 2 }),
    quickattack: mv('Quick Attack', 'Normal', 'Physical', 40, { priority: 1 }),
    swordsdance: mv('Swords Dance', 'Normal', 'Status', 0),
    tailwind: mv('Tailwind', 'Flying', 'Status', 0),
    stealthrock: mv('Stealth Rock', 'Rock', 'Status', 0),
    helpinghand: mv('Helping Hand', 'Normal', 'Status', 0),
    fakeout: mv('Fake Out', 'Normal', 'Physical', 40, { priority: 3 }),
    protect: mv('Protect', 'Normal', 'Status', 0),
    moonblast: mv('Moonblast', 'Fairy', 'Special', 95),
    thunderbolt: mv('Thunderbolt', 'Electric', 'Special', 90),
    ember: mv('Ember', 'Fire', 'Special', 40),
    mudshot: mv('Mud Shot', 'Ground', 'Special', 65),
  },
  learnsets: {
    garchomp: { from: 'champions', sdId: 'garchomp', moves: ['earthquake', 'stoneedge', 'rockslide', 'swordsdance', 'flamethrower', 'protect', 'stealthrock'] },
    weavile: { from: 'champions', sdId: 'weavile', moves: ['icebeam', 'blizzard', 'icywind', 'fakeout', 'protect', 'swordsdance', 'quickattack', 'mudshot'] },
    arcanine: { from: 'champions', sdId: 'arcanine', moves: ['flamethrower', 'extremespeed', 'tailwind', 'helpinghand', 'protect', 'thunderbolt'] },
    sylveon: { from: 'champions', sdId: 'sylveon', moves: ['moonblast', 'protect', 'ember'] },
  },
  unresolved: [],
  unknownMoves: [],
}

const mon = (name: string, types: string[], abilities: string[] = [], extra: Partial<PrepMon> = {}): PrepMon => ({
  pickId: `p-${name}`, pokemonId: name, name, types, abilities, stats: { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe: 80 }, ...extra,
})

const garchomp = mon('garchomp', ['dragon', 'ground'], ['Sand Veil', 'Rough Skin'])
const weavile = mon('weavile', ['dark', 'ice'], ['Pressure'])
const arcanine = mon('arcanine', ['fire'], ['Intimidate', 'Flash Fire'])
const sylveon = mon('sylveon', ['fairy'], ['Pixilate'])
const rotom = mon('rotom', ['electric', 'ghost'], ['Levitate'])
const bronzong = mon('bronzong', ['steel', 'psychic'], ['Levitate', 'Heatproof', 'Heavy Metal'])

describe('groupMoves', () => {
  it('sorts learnable moves into the doc groups, skipping ability flags', () => {
    const groups = groupMoves(arcanine, data)!
    const byId = Object.fromEntries(groups.map(g => [g.id, g.moves]))
    expect(groups.map(g => g.label)).toEqual(['Priority', 'Setup', 'Speed control', 'Hazards and utility', 'Fake Out and Protect', 'Coverage'])
    expect(byId.priority).toEqual(['extremespeed'])
    expect(byId.speed).toEqual(['tailwind'])
    expect(byId.utility).toEqual(['helpinghand'])
    expect(byId.protect).toEqual(['protect'])
    expect(byId.coverage).toEqual(['thunderbolt', 'extremespeed'])
  })

  it('priority is highest priority first; hazards come from the extra list', () => {
    const w = Object.fromEntries(groupMoves(weavile, data)!.map(g => [g.id, g.moves]))
    expect(w.priority).toEqual(['fakeout', 'quickattack'])
    expect(w.protect).toEqual(['fakeout', 'protect'])
    const g = Object.fromEntries(groupMoves(garchomp, data)!.map(g => [g.id, g.moves]))
    expect(g.utility).toEqual(['stealthrock'])
    expect(g.setup).toEqual(['swordsdance'])
  })

  it('coverage keeps the best off-type move per type, BP >= 60, by power x accuracy', () => {
    // Stone Edge 100x0.8 = 80 beats Rock Slide 75x0.9 = 67.5; Earthquake is STAB so left out.
    expect(coverageMoves(garchomp, data)).toEqual(['flamethrower', 'stoneedge'])
    // Weavile's ice moves are STAB, so only Mud Shot (65) is coverage. Sylveon's Ember is under 60 BP.
    expect(coverageMoves(weavile, data)).toEqual(['mudshot'])
    expect(coverageMoves(sylveon, data)).toEqual([])
  })

  it('returns null without a movepool', () => {
    expect(groupMoves(rotom, data)).toBeNull()
  })
})

describe('superEffectiveHitters', () => {
  it('counts STAB types and learned moves, STAB first', () => {
    const hits = superEffectiveHitters([weavile, sylveon, arcanine], garchomp, data)
    expect(hits.map(h => h.mon.name)).toEqual(['weavile', 'sylveon'])
    expect(hits[0].via[0]).toMatchObject({ type: 'ice', stab: true, label: 'STAB Ice' })
    expect(hits[1].via[0].label).toBe('STAB Fairy')
    // Into Arcanine: STAB Ground, plus Stone Edge from the learnset.
    const intoArcanine = superEffectiveVia(garchomp, arcanine, data)
    expect(intoArcanine.map(v => v.label)).toEqual(['STAB Ground', 'Stone Edge'])
  })

  it('a learned off-type move counts only when it is super-effective', () => {
    expect(superEffectiveVia(arcanine, garchomp, data)).toEqual([])
    const intoSteel = superEffectiveVia(garchomp, mon('steelmon', ['steel']), data)
    expect(intoSteel.map(v => v.label)).toEqual(['STAB Ground', 'Flamethrower'])
  })

  it('a certain ability immunity removes the hit; a possible one sets unless', () => {
    // Rotom's only ability is Levitate: Ground does nothing.
    expect(superEffectiveVia(garchomp, rotom, data).map(v => v.type)).not.toContain('ground')
    // Bronzong may have Levitate: Ground stays SE by type but is flagged.
    const ground = superEffectiveVia(garchomp, bronzong, data).find(v => v.type === 'ground')!
    expect(ground.unless).toBe('Levitate')
    expect(superEffectiveVia(garchomp, bronzong, data).find(v => v.type === 'fire')!.unless).toBe('Heatproof')
  })

  it('a pasted set overrides the learnset and STAB', () => {
    const setChomp = { ...garchomp, set: { name: 'Garchomp', evs: {}, ivs: {}, moves: ['Flamethrower', 'Protect'] } }
    // Without the set Garchomp hits Weavile with Stone Edge and Flamethrower (by base power); with it only Flamethrower.
    expect(superEffectiveVia(garchomp, weavile, data).map(v => v.label)).toEqual(['Stone Edge', 'Flamethrower'])
    expect(superEffectiveVia(setChomp, weavile, data).map(v => v.label)).toEqual(['Flamethrower'])
    // A set with no damaging move falls back to STAB and the learnset.
    const statusOnly = { ...garchomp, set: { name: 'Garchomp', evs: {}, ivs: {}, moves: ['Protect'] } }
    expect(superEffectiveVia(statusOnly, weavile, data).length).toBe(2)
  })

  it('without movepool data only STAB types count; no types means no hits', () => {
    expect(superEffectiveVia(garchomp, weavile, null)).toEqual([])
    expect(superEffectiveVia(garchomp, arcanine, null).map(v => v.label)).toEqual(['STAB Ground'])
    expect(superEffectiveVia(weavile, garchomp, null).map(v => v.label)).toEqual(['STAB Ice'])
    expect(superEffectiveVia(weavile, mon('unknown', []), data)).toEqual([])
  })
})

describe('threats and ranking', () => {
  const setMon = (name: string, moves: string[]) => mon(name, ['normal'], [], { set: { name, evs: {}, ivs: {}, moves } })

  it('a learned move needs BP >= 70; STAB types always count', () => {
    const steel = mon('steelmon', ['steel'])
    // Sylveon's Ember (40) and Weavile's Mud Shot (65) are super-effective but too weak to list.
    expect(threats(sylveon, [steel], data)).toEqual([])
    expect(superEffectiveVia(sylveon, steel, data).map(v => v.label)).toEqual(['Ember'])
    expect(threats(weavile, [arcanine], data)).toEqual([])
    expect(superEffectiveVia(weavile, arcanine, data).map(v => v.label)).toEqual(['Mud Shot'])
    expect(threats(weavile, [garchomp, arcanine], data).map(h => h.mon.name)).toEqual(['garchomp'])
  })

  it('one entry per attacker, STAB first, then by base power', () => {
    const scarf = setMon('scarfmon', ['Flamethrower'])
    const hits = superEffectiveHitters([scarf, garchomp, arcanine], weavile, data)
    expect(hits.map(h => h.mon.name)).toEqual(['arcanine', 'garchomp', 'scarfmon'])
    expect(hits.map(h => h.stab)).toEqual([true, false, false])
    expect(hits.map(h => h.best.label)).toEqual(['STAB Fire', 'Stone Edge', 'Flamethrower'])
    for (const h of hits) expect(h.best).toBe(h.via[0])
  })

  it('a pasted set still wins, whatever its base power, and ability immunities still apply', () => {
    const steel = mon('steelmon', ['steel'])
    expect(superEffectiveHitters([setMon('emberer', ['Ember'])], steel, data).map(h => h.best.label)).toEqual(['Ember'])
    expect(superEffectiveHitters([garchomp], rotom, data).every(h => h.best.type !== 'ground')).toBe(true)
  })

  it('threatMap: who threatens whom, STAB first; worries count STAB threats only', () => {
    const icy = (n: string) => mon(n, ['ice'], [], { pickId: n })
    const map = threatMap([garchomp, arcanine], [weavile, icy('a'), icy('b')], data)
    expect(map.threatenedBy.get(garchomp.pickId)!.map(h => h.mon.name)).toEqual(['weavile', 'a', 'b'])
    expect(map.threatenedBy.get(arcanine.pickId)).toEqual([])
    expect(map.worries).toEqual([{ mon: garchomp, count: 3 }])
    expect(map.hitBy.get(weavile.pickId)!.map(h => h.mon.name)).toEqual(['arcanine', 'garchomp'])
  })

  it('move-only threats do not make a worry', () => {
    const icebeamers = ['x', 'y', 'z'].map(n => ({ ...setMon(n, ['Ice Beam']), pickId: n }))
    const map = threatMap([garchomp], icebeamers, data)
    expect(map.threatenedBy.get(garchomp.pickId)!.length).toBe(3)
    expect(map.worries).toEqual([])
  })

  it('worries are sorted by count and capped at 4', () => {
    const dragons = ['d1', 'd2', 'd3', 'd4', 'd5'].map(n => mon(n, ['dragon'], [], { pickId: n }))
    const icy = ['a', 'b', 'c'].map(n => mon(n, ['ice'], [], { pickId: n }))
    const fairy = mon('f', ['fairy'], [], { pickId: 'f' })
    const map = threatMap(dragons, [...icy, fairy], data)
    expect(map.worries.length).toBe(4)
    expect(map.worries.every(w => w.count === 4)).toBe(true)
  })
})

describe('weakSummary', () => {
  it('names types two or more are weak to', () => {
    expect(weakSummary([garchomp, mon('dragon2', ['dragon'])])).toContain('Ice (2 Pokémon)')
    expect(weakSummary([sylveon])).toBe('no type hits more than one of them')
  })
})

describe('matchup notes', () => {
  it('keys each matchup separately and keeps them in memory without a store', () => {
    expect(matchupNotesKey('prep:l1:u1', 't1', 't2')).toBe('prep:l1:u1:doc-notes:t1:t2')
    expect(matchupNotesKey('prep:l1:u1', 't1', 't3')).not.toBe(matchupNotesKey('prep:l1:u1', 't1', 't2'))
    expect(matchupNotesKey(null, 't1', 't2')).toBeNull()
  })

  it('corrupt or wrong-shaped JSON becomes empty notes', () => {
    expect(parseNotes('{not json')).toEqual(EMPTY_NOTES)
    expect(parseNotes('null')).toEqual(EMPTY_NOTES)
    expect(parseNotes('[1,2]')).toEqual(EMPTY_NOTES)
    expect(parseNotes(null)).toEqual(EMPTY_NOTES)
    expect(sanitizeNotes({ plan: 5, leads: 'Lead A+B', mons: { x: 'ok', y: 3 } })).toEqual({ plan: '', leads: 'Lead A+B', mons: { x: 'ok' } })
  })
})
