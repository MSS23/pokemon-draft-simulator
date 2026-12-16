/**
 * Format-aware Matchup Prep: rules per format, stats and spreads per stat system,
 * Showdown paste per format family, saved builds, and the calc's generation, level and Tera.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { calculate, Field, Generations, Move, Pokemon } from '@smogon/calc'
import { readCalc } from '@/components/league/prep/PrepCalcTab'
import { POKEMON_FORMATS } from '@/lib/formats'
import { damageRange, type BaseStats } from '@/lib/matchup-calc'
import { getPrepRules } from '@/lib/prep/format-rules'
import { autoWeather } from '@/lib/prep/field'
import { speedTiers } from '@/lib/prep/speed-tiers'
import { computeStat, convertInvestment, spreadError, toEvs } from '@/lib/prep/stats'
import { buildToPokemonSet, emptyBuild, exportTeamPaste, importTeamPaste, itemNames, readBuild, setWarnings, usableSet, validateSet } from '@/lib/prep/team-builder'
import type { PrepData, PrepDataSource, PrepMon } from '@/lib/prep/types'

const champions = getPrepRules('vgc-reg-md')
const vgc = getPrepRules('vgc-reg-h')
const gen9ou = getPrepRules('gen9-ou')
const gen6ou = getPrepRules('gen6-ou')

const dir = join(process.cwd(), 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dir, 'format-manifest.json'), 'utf8')) as
  { prepDataHash: string; prepData: Record<PrepDataSource, string>; pokemonIndexHash: string }
const load = (source: PrepDataSource) => JSON.parse(readFileSync(join(dir, `prep_${manifest.prepData[source]}.json`), 'utf8')) as PrepData

describe('getPrepRules', () => {
  const CHAMPIONS = { dataSource: 'champions', gen: 9, level: 50, statSystem: 'sp', perStat: 32, total: 66, tera: false, megas: true, doubles: true }
  const VGC = { dataSource: 'gen9', gen: 9, level: 50, statSystem: 'ev', perStat: 252, total: 510, iv: 31, tera: true, megas: false, doubles: true }
  const GEN9_OU = { ...VGC, level: 100, doubles: false }
  const GEN6 = { ...GEN9_OU, dataSource: 'gen6', gen: 6, tera: false, megas: true }
  const expected: Record<string, object> = {
    'vgc-reg-ma': CHAMPIONS, 'vgc-reg-mb': CHAMPIONS, 'vgc-reg-mc': CHAMPIONS, 'vgc-reg-md': CHAMPIONS,
    'vgc-reg-a': VGC, 'vgc-reg-c': VGC, 'vgc-reg-e': VGC, 'vgc-reg-f': VGC, 'vgc-reg-g': VGC, 'vgc-reg-h': VGC, 'vgc-reg-i': VGC,
    'budget-balanced': VGC, unrestricted: VGC,
    'gen9-ou': GEN9_OU, 'gen6-ou': GEN6, 'gen6-ru': GEN6,
  }

  it('covers every format in the app', () => {
    expect(POKEMON_FORMATS.map(f => f.id).sort()).toEqual(Object.keys(expected).sort())
  })

  it.each(POKEMON_FORMATS.map(f => [f.id, f.name]))('%s', (id, name) => {
    expect(getPrepRules(id)).toMatchObject({ ...expected[id], formatId: id, label: name })
  })

  it('falls back to the default format when the id is missing, and labels an unknown one as custom', () => {
    for (const id of [null, undefined, '']) expect(getPrepRules(id)).toEqual(champions)
    for (const id of ['custom', 'regulation-h', 'constructor']) {
      expect(getPrepRules(id)).toMatchObject({ ...CHAMPIONS, formatId: id, label: 'Custom format (Champions rules)' })
    }
  })

  it('words its hints per format', () => {
    expect(champions.hints.summary).toBe('Level 50, Champions Stat Points, no Tera')
    expect(vgc.hints.summary).toBe('Level 50, EVs and IVs 31, Tera allowed')
    expect(gen6ou.hints.summary).toBe('Level 100, EVs and IVs 31, no Tera')
    expect(champions.hints.speed).toContain('Max+ (32 SP, +Spe nature)')
    expect(vgc.hints.speed).toContain('Max+ (252 EV, +Spe nature)')
    for (const r of [vgc, gen9ou, gen6ou]) expect(JSON.stringify(r.hints)).not.toMatch(/Stat Points|\bSP\b|Champions/)
  })
})

describe('computeStat', () => {
  it('matches known Garchomp values at level 50 and 100', () => {
    expect(computeStat(vgc, 'spe', 102, 252, 1.1)).toBe(169)
    expect(computeStat(gen9ou, 'spe', 102, 252, 1.1)).toBe(333)
    expect(computeStat(gen6ou, 'spe', 102, 252, 1.1)).toBe(333)
    expect(computeStat(champions, 'spe', 102, 32, 1.1)).toBe(169)
    expect(computeStat(gen9ou, 'hp', 108, 0)).toBe(357)
    expect(computeStat(gen9ou, 'hp', 108, 252)).toBe(420)
    expect(computeStat(vgc, 'hp', 108, 4)).toBe(184)
  })

  it('agrees with @smogon/calc for any EV, not only multiples of 4', () => {
    for (const rules of [vgc, gen9ou]) {
      for (const ev of [0, 1, 4, 7, 100, 252]) {
        const real = new Pokemon(Generations.get(9), 'Garchomp', { level: rules.level, nature: 'Jolly', evs: { spe: ev, hp: ev } })
        expect(computeStat(rules, 'spe', 102, ev, 1.1)).toBe(real.rawStats.spe)
        expect(computeStat(rules, 'hp', 108, ev)).toBe(real.rawStats.hp)
      }
    }
  })

  it('keeps Shedinja at 1 HP', () => expect(computeStat(gen6ou, 'hp', 1, 252)).toBe(1))
})

describe('spreads', () => {
  it('caps EVs at 252 and 510, Stat Points at 32 and 66', () => {
    expect(spreadError(vgc, { hp: 252, def: 252, spd: 6 })).toBeNull()
    expect(spreadError(vgc, { hp: 253 })).toMatch(/most per stat is 252/)
    expect(spreadError(vgc, { hp: 252, def: 252, spd: 8 })).toBe('512 EVs used; the most is 510')
    expect(spreadError(champions, { hp: 32, def: 32, spd: 3 })).toBe('67 SP used; the most is 66')
  })

  it.each([champions, vgc, gen9ou, gen6ou])('default spreads are legal: $formatId', rules => {
    for (const s of Object.values(rules.spreads)) expect(spreadError(rules, s)).toBeNull()
  })

  it('converts every full SP spread over four stats to legal EVs', () => {
    expect(convertInvestment({ hp: 32, atk: 1, spd: 32 }, 'sp', vgc)).toEqual({ hp: 252, atk: 4, spd: 252 })
    expect(convertInvestment({ hp: 32, atk: 2, spd: 32 }, 'sp', vgc)).toEqual({ hp: 252, atk: 4, spd: 252 })
    const illegal: object[] = []
    for (let hp = 0; hp <= 32; hp++) for (let atk = 0; atk <= 32; atk++) for (let def = 0; def <= 32; def++) {
      const sp = { hp, atk, def, spe: 66 - hp - atk - def }
      if (sp.spe < 0 || sp.spe > 32) continue
      if (spreadError(vgc, convertInvestment(sp, 'sp', vgc))) illegal.push(sp)
    }
    expect(illegal).toEqual([])
  })

  it('leaves an illegal SP spread illegal', () => {
    expect(spreadError(vgc, convertInvestment({ hp: 32, atk: 32, def: 32 }, 'sp', vgc))).not.toBeNull()
  })

  it('gives the calc EVs: as they are, or converted from Stat Points', () => {
    expect(toEvs(vgc, { hp: 7 })).toEqual({ hp: 7 })
    expect(toEvs(champions, { hp: 7 })).toEqual({ hp: 52 })
  })
})

const mon = (pickId: string, name: string, abilities: string[]): PrepMon => ({ pickId, pokemonId: pickId, name, types: [], stats: null, abilities })
const mons = [mon('p1', 'incineroar', ['Intimidate']), mon('p2', 'charizard-mega-x', ['Tough Claws'])]

describe('paste round trip per format family', () => {
  const trip = (text: string, rules = vgc) => {
    const data = load(rules.dataSource)
    const first = importTeamPaste(text, mons, emptyBuild(rules), rules)
    const out = exportTeamPaste(first.state, mons, data, rules)
    expect(importTeamPaste(out, mons, emptyBuild(rules), rules).state).toEqual(first.state)
    return { out, state: first.state, imported: first.imported, data }
  }
  const INCINEROAR = 'Incineroar @ Sitrus Berry\nAbility: Intimidate\nLevel: 50\nTera Type: Ghost\nEVs: 244 HP / 12 Atk / 76 Def / 92 SpD / 84 Spe\nCareful Nature\n- Fake Out\n- Knock Off'

  it('Gen 9 VGC keeps EVs and Tera Type at level 50', () => {
    const { out, state, imported } = trip(INCINEROAR)
    expect(state.sets.p1).toMatchObject({ invest: { hp: 244, atk: 12, def: 76, spd: 92, spe: 84 }, tera: 'Ghost' })
    expect(imported[0].note).toBeUndefined()
    expect(out).toContain('Level: 50')
    expect(out).toContain('Tera Type: Ghost')
    expect(out).toContain('EVs: 244 HP / 12 Atk / 76 Def / 92 SpD / 84 Spe')
  })

  it('small EVs stay EVs in an EV format', () => {
    expect(trip('Incineroar\nEVs: 4 Atk\n- Fake Out').state.sets.p1.invest).toEqual({ atk: 4 })
  })

  it('gen9-ou is level 100 (no Level line) with Tera Type', () => {
    const { out } = trip(INCINEROAR, gen9ou)
    expect(out).not.toContain('Level:')
    expect(out).toContain('Tera Type: Ghost')
  })

  it('gen6-ou keeps a Mega and its stone, and never writes Tera Type', () => {
    const { out, state, data } = trip('Charizard-Mega-X @ Charizardite X\nAbility: Tough Claws\nTera Type: Dragon\nEVs: 252 Atk / 4 SpD / 252 Spe\nJolly Nature\n- Dragon Dance\n- Hidden Power [Ice]', gen6ou)
    expect(out).toContain('Charizard-Mega-X @ Charizardite X')
    expect(out).not.toMatch(/Tera Type|Level:/)
    expect(validateSet(state.sets.p2, mons[1], data, gen6ou)).toEqual([])
    expect(setWarnings(state.sets.p2, mons[1], data)).toEqual([])
  })

  it('Champions turns EVs into Stat Points and drops Tera Type', () => {
    const { out, state } = trip(INCINEROAR, champions)
    expect(state.sets.p1.invest).toEqual({ hp: 31, atk: 2, def: 10, spd: 12, spe: 11 })
    expect(state.sets.p1.tera).toBeUndefined()
    expect(out).toContain('Level: 50')
    expect(out).not.toContain('Tera Type')
  })

  it('flags more than 510 EVs, and says when lowered IVs are dropped', () => {
    const r = importTeamPaste('Incineroar\nEVs: 252 HP / 252 Atk / 252 Def\nIVs: 0 Spe', mons, emptyBuild(vgc), vgc)
    expect(r.imported[0].note).toMatch(/756 EVs, over 510.*IVs are read as 31/)
    expect(validateSet(r.state.sets.p1, mons[0], null, vgc)[0]).toMatch(/^Over 510 EVs/)
    expect(usableSet(r.state.sets.p1, vgc)).toBe(false)
  })

  it('offers and accepts Mega Stones only where Megas are allowed', () => {
    expect(itemNames(gen6ou)).toContain('Charizardite X')
    expect(itemNames(champions)).toContain('Charizardite X')
    expect(itemNames(vgc)).not.toContain('Charizardite X')
    expect(itemNames(vgc)).toContain('Booster Energy')
    expect(itemNames(gen6ou)).not.toContain('Booster Energy')
    const set = { item: 'Charizardite X', ability: '', invest: {}, moves: [] }
    expect(validateSet(set, mons[0], null, vgc)[0]).toMatch(/no Mega Evolution/)
    expect(validateSet(set, mons[0], null, champions)).toEqual([])
  })
})

describe('saved state', () => {
  const v1 = { v: 1, chosen: ['p1'], bring4: ['p1'], sets: { p1: { item: 'Leftovers', ability: 'Intimidate', nature: 'Careful', sp: { hp: 32, atk: 2, spd: 32 }, moves: ['fakeout'] } } }

  it('a v1 build loads unchanged under Champions', () => {
    expect(readBuild(v1, champions)).toEqual({
      v: 2, statSystem: 'sp', chosen: ['p1'], bring4: ['p1'],
      sets: { p1: { item: 'Leftovers', ability: 'Intimidate', nature: 'Careful', invest: { hp: 32, atk: 2, spd: 32 }, moves: ['fakeout'] } },
    })
  })

  it('a v1 build becomes a legal EV build under an EV format', () => {
    const b = readBuild(v1, vgc)
    expect(b.statSystem).toBe('ev')
    expect(b.sets.p1.invest).toEqual({ hp: 252, atk: 4, spd: 252 })
    expect(usableSet(b.sets.p1, vgc)).toBe(true)
  })

  it('a v2 EV build round-trips, keeps Tera, and converts under Champions', () => {
    const b = readBuild({ ...v1, v: 2, statSystem: 'ev', sets: { p1: { invest: { hp: 252, spe: 84 }, tera: 'fire', moves: [] } } }, vgc)
    expect(b.sets.p1).toMatchObject({ invest: { hp: 252, spe: 84 }, tera: 'Fire' })
    expect(readBuild(JSON.parse(JSON.stringify(b)), vgc)).toEqual(b)
    const c = readBuild(b, champions)
    expect(c.sets.p1.invest).toEqual({ hp: 32, spe: 11 })
    expect(buildToPokemonSet(mons[0], c.sets.p1, null, champions).teraType).toBeUndefined()
    expect(readBuild(c, vgc)).toEqual(b)
  })

  // Saved, then read and written back under the other system twice, as an edit elsewhere in the build does.
  it.each([
    ['sp', { atk: 32, spe: 32, hp: 2 }], ['sp', { hp: 32, atk: 1, spd: 32, spe: 1 }], ['sp', { hp: 11, atk: 11, def: 11, spa: 11, spd: 11, spe: 11 }],
    ['ev', { hp: 252, atk: 252, spe: 6 }], ['ev', { hp: 248, def: 8, spd: 252 }], ['ev', { hp: 85, atk: 85, def: 85, spa: 85, spd: 85, spe: 85 }],
  ])('%s spread %j survives format switches', (system, invest) => {
    const [own, other] = system === 'sp' ? [champions, gen9ou] : [gen9ou, champions]
    const saved = { v: 2, statSystem: system, chosen: ['p1'], bring4: [], sets: { p1: { item: '', ability: '', nature: 'Jolly', invest, moves: [] } } }
    const before = JSON.stringify(saved)
    let state: unknown = saved
    for (let i = 0; i < 2; i++) {
      const away = readBuild(state, other)
      expect(spreadError(other, away.sets.p1.invest)).toBeNull()
      expect(readBuild(JSON.parse(JSON.stringify(away)), other)).toEqual(away)
      state = JSON.parse(JSON.stringify(readBuild(JSON.parse(JSON.stringify(away)), own)))
      expect(state).toEqual(saved)
    }
    expect(JSON.stringify(saved)).toBe(before)
  })

  it('every SP and every EV of 0 or 8n - 4 converts back exactly; other EVs need the kept original', () => {
    for (let sp = 0; sp <= 32; sp++) {
      const ev = convertInvestment({ hp: sp }, 'sp', vgc)
      expect(convertInvestment(ev, 'ev', champions)).toEqual({ hp: sp })
      expect(convertInvestment(convertInvestment(ev, 'ev', champions), 'sp', vgc)).toEqual(ev)
    }
    expect(convertInvestment(convertInvestment({ hp: 248 }, 'ev', champions), 'sp', vgc)).toEqual({ hp: 244 })
  })

  it('ignores a corrupt original', () => {
    for (const original of [null, 'x', {}, { statSystem: 'sp' }, { statSystem: 'zz', invest: { hp: 1 } }]) {
      const b = readBuild({ v: 2, statSystem: 'ev', chosen: ['p1'], bring4: [], sets: { p1: { invest: { hp: 100 }, original } } }, vgc)
      expect(b.sets.p1.invest).toEqual({ hp: 100 })
    }
  })

  it('calc state saved before formats (sp) is converted, and corrupt state is empty', () => {
    const old = { weather: 'Snow', attacker: { pickId: 'p1', sp: { atk: 32, spe: 32, hp: 1 }, nature: 'Jolly', ability: 'Blaze', boost: 1 } }
    expect(readCalc(old, champions).attacker).toMatchObject({ pickId: 'p1', invest: { atk: 32, spe: 32, hp: 1 }, boost: 1 })
    expect(readCalc(old, gen6ou)).toMatchObject({ statSystem: 'ev', weather: 'Hail', attacker: { invest: { atk: 252, spe: 252, hp: 4 } } })
    const full = { statSystem: 'sp', attacker: { pickId: 'p1', invest: { atk: 32, spe: 32, hp: 2 } } }
    expect(readCalc(readCalc(full, gen6ou), champions).attacker!.invest).toEqual({ atk: 32, spe: 32, hp: 2 })
    for (const junk of [null, 'x', 3, {}]) expect(readCalc(junk, vgc)).toEqual({ statSystem: 'ev', weather: 'auto', attacker: undefined, defender: undefined })
  })
})

describe('speed tiers and field per format', () => {
  const chomp = { name: 'garchomp', side: 'them' as const, baseSpe: 102 }
  it('benchmarks use the format level and investment', () => {
    const at = (rules: typeof vgc) => Object.fromEntries(speedTiers([chomp], rules, { showAll: true }).map(r => [r.label, r.speed]))
    expect(at(vgc)).toMatchObject({ 'Max+': 169, 'Max neutral': 154, '0 EV neutral': 122, 'Min-': 109 })
    expect(at(gen9ou)).toMatchObject({ 'Max+': 333, 'Max neutral': 303, '0 EV neutral': 240 })
    expect(at(champions)).toMatchObject({ 'Max+': 169, '0 SP neutral': 122 })
  })
  it('Commander needs doubles', () => {
    const pair = [{ name: 'dondozo', side: 'them' as const, baseSpe: 35 }, { name: 'tatsugiri', side: 'them' as const, baseSpe: 82 }]
    expect(speedTiers(pair, vgc).some(r => r.label === 'Commander +2')).toBe(true)
    expect(speedTiers(pair, gen9ou).some(r => r.label === 'Commander +2')).toBe(false)
  })
  it('Snow Warning sets Hail in Gen 6', () => {
    expect(autoWeather([{ ability: 'Snow Warning', speed: 1 }], gen6ou)).toBe('Hail')
    expect(autoWeather([{ ability: 'Snow Warning', speed: 1 }], vgc)).toBe('Snow')
  })
})

describe('damageRange per format', () => {
  const stats = (hp: number, atk: number, def: number, spa: number, spd: number, spe: number): BaseStats => ({ hp, atk, def, spa, spd, spe })
  const SYLVEON = stats(95, 65, 65, 110, 130, 60)
  const GARCHOMP = stats(108, 130, 95, 80, 85, 102)

  it.each([6, 9] as const)('gen %i at level 100 equals @smogon/calc on the real species', g => {
    const gen = Generations.get(g)
    const ours = damageRange({
      gen: g, level: 100,
      attacker: { types: ['fairy'], stats: SYLVEON, ability: 'Pixilate', evs: { spa: 252 }, nature: 'Modest' },
      defender: { types: ['dragon', 'ground'], stats: GARCHOMP, evs: { hp: 252, spd: 4 }, nature: 'Careful' },
      power: 90, category: 'Special', moveType: 'normal', maxOffence: false, maxBulk: false,
    })
    const real = calculate(
      gen,
      new Pokemon(gen, 'Sylveon', { level: 100, ability: 'Pixilate', nature: 'Modest', evs: { spa: 252 } }),
      new Pokemon(gen, 'Garchomp', { level: 100, nature: 'Careful', evs: { hp: 252, spd: 4 } }),
      new Move(gen, 'Hyper Voice'),
      new Field({ gameType: 'Singles' }),
    )
    expect([ours.min, ours.max]).toEqual(real.range())
    expect(ours.defenderHp).toBe(420)
  })

  it('Tera changes STAB and the defender\'s type like the real calc', () => {
    const gen = Generations.get(9)
    const hit = (atkTera?: string, defTera?: string) => {
      const r = damageRange({
        attacker: { types: ['dragon', 'ground'], stats: GARCHOMP, evs: { atk: 252 }, teraType: atkTera },
        defender: { types: ['fairy'], stats: SYLVEON, evs: {}, teraType: defTera },
        power: 100, category: 'Physical', moveType: 'ground', maxOffence: false, maxBulk: false,
      })
      return [r.min, r.max]
    }
    const real = (atkTera?: 'Ground', defTera?: 'Steel') => calculate(
      gen,
      new Pokemon(gen, 'Garchomp', { level: 50, evs: { atk: 252 }, teraType: atkTera }),
      new Pokemon(gen, 'Sylveon', { level: 50, teraType: defTera }),
      new Move(gen, 'Earthquake'), new Field({ gameType: 'Singles' }),
    ).range()
    expect(hit('Ground')).toEqual(real('Ground'))
    expect(hit('Ground')[1]).toBeGreaterThan(hit()[1])
    expect(hit(undefined, 'Steel')).toEqual(real(undefined, 'Steel'))
    expect(hit(undefined, 'Flying')).toEqual([0, 0])
  })
})

describe('generated movepool files', () => {
  const index = JSON.parse(readFileSync(join(dir, `pokemon_index_${manifest.pokemonIndexHash}.json`), 'utf8')) as Record<string, { name: string; nationalDex: number }>

  it('the manifest names one file per source, under 1.5 MB, with no stale ones left', () => {
    expect(manifest.prepData.champions).toBe(manifest.prepDataHash)
    const onDisk = readdirSync(dir).filter(f => f.startsWith('prep_')).sort()
    expect(onDisk).toEqual(Object.values(manifest.prepData).map(h => `prep_${h}.json`).sort())
    for (const f of onDisk) expect(statSync(join(dir, f)).size).toBeLessThan(1.5 * 1024 * 1024)
  })

  it('gen 9 covers every species and records where an older movepool came from', () => {
    const gen9 = load('gen9')
    expect(Object.values(index).filter(e => !gen9.learnsets[e.name]?.moves.length).map(e => e.name)).toEqual([])
    expect(gen9.learnsets.incineroar.from).toBe('gen9')
    expect(gen9.learnsets.incineroar.moves).toContain('knockoff')
    expect(gen9.learnsets.beedrill.from).toMatch(/^gen[78]$/)
  })

  it('gen 6 stops at species 721 and has gen 6 moves, stats and abilities', () => {
    const gen6 = load('gen6')
    const entries = Object.values(index)
    expect(entries.filter(e => e.nationalDex > 721 && gen6.learnsets[e.name]).map(e => e.name)).toEqual([])
    expect(entries.filter(e => e.nationalDex <= 721 && !gen6.learnsets[e.name]?.moves.length).map(e => e.name)).toEqual([])
    expect(gen6.learnsets['charizard-mega-x']).toBeDefined()
    expect(gen6.learnsets['vulpix-alola']).toBeUndefined()
    expect(gen6.learnsets.garchomp.moves).toContain('stealthrock')
    expect(gen6.moves.suckerpunch.basePower).toBe(80)
    expect(gen6.species?.gengar?.abilities).toEqual(['Levitate'])
  })

  it.each(['gen9', 'gen6'] as const)('%s: every learned move is in the move table', source => {
    const data = load(source)
    const missing = new Set(Object.values(data.learnsets).flatMap(l => l.moves.filter(m => !data.moves[m])))
    expect([...missing]).toEqual([])
  })
})
