/**
 * Matchup Prep logic (src/lib/prep/) and the spec tests 1-8 from the Notion task
 * "Matchup Prep feature for draftpokemon.com". The calc tests go through
 * damageRange in src/lib/matchup-calc.ts, the one damage calc in the app.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { calculate, Field, Generations, Move, Pokemon } from '@smogon/calc'
import { damageRange, level50Stat, type BaseStats, type DamageInput } from '@/lib/matchup-calc'
import { getPrepRules } from '@/lib/prep/format-rules'
import { computeStat, natureMod, spreadError, toEvs } from '@/lib/prep/stats'
import { autoWeather, commanderBoosts } from '@/lib/prep/field'
import { speedTiers } from '@/lib/prep/speed-tiers'
import { maybeText, teamTypeChart, typeCell } from '@/lib/prep/type-matchups'
import { FLAG_CATEGORIES, flagMatrix, resolveMoves, whoLearns } from '@/lib/prep/flags'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import type { PrepData } from '@/lib/prep/types'

const dataDir = join(__dirname, '..', 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))
const prep: PrepData = JSON.parse(readFileSync(join(dataDir, `prep_${manifest.prepDataHash}.json`), 'utf8'))

const GEN = Generations.get(9)
const CHAMPIONS = getPrepRules('vgc-reg-md')
const championsStat = (stat: keyof BaseStats, base: number, sp = 0, nature: 0.9 | 1 | 1.1 = 1) => computeStat(CHAMPIONS, stat, base, sp, nature)
const stats = (hp: number, atk: number, def: number, spa: number, spd: number, spe: number): BaseStats =>
  ({ hp, atk, def, spa, spd, spe })
const SYLVEON = stats(95, 65, 65, 110, 130, 60)
const GARCHOMP = stats(108, 130, 95, 80, 85, 102)
const DONDOZO = stats(150, 100, 115, 65, 65, 35)

describe('Champions stats', () => {
  it('follows the spec formulas at level 50', () => {
    // Base 100: core floor(231 * 0.5) = 115.
    expect(championsStat('hp', 100, 0)).toBe(175)
    expect(championsStat('hp', 100, 32)).toBe(207)
    expect(championsStat('spe', 100, 32, 1.1)).toBe(167)
    expect(championsStat('spe', 100, 32)).toBe(152)
    expect(championsStat('spe', 100, 0, 0.9)).toBe(108)
  })

  it('n SP gives the same stat as 8n EVs for every base and SP', () => {
    for (const base of [5, 45, 60, 61, 100, 130, 150, 255]) {
      for (let sp = 0; sp <= 32; sp++) {
        expect(championsStat('hp', base, sp)).toBe(level50Stat('hp', base, sp * 8))
        expect(championsStat('spe', base, sp, 1.1)).toBe(level50Stat('spe', base, sp * 8, true))
      }
    }
  })

  it('reads nature modifiers', () => {
    expect(natureMod('Timid', 'spe')).toBe(1.1)
    expect(natureMod('Brave', 'spe')).toBe(0.9)
    expect(natureMod('Hardy', 'spe')).toBe(1)
    expect(natureMod(undefined, 'atk')).toBe(1)
  })

  // Spec test 5.
  it('rejects more than 32 in one stat or 66 in total', () => {
    expect(spreadError(CHAMPIONS, { hp: 32, spe: 32, atk: 2 })).toBeNull()
    expect(spreadError(CHAMPIONS, { spe: 33 })).toMatch(/most per stat is 32/)
    expect(spreadError(CHAMPIONS, { hp: 32, spe: 32, atk: 3 })).toMatch(/67 SP used/)
    expect(spreadError(CHAMPIONS, { atk: -1 })).not.toBeNull()
    expect(spreadError(CHAMPIONS, { atk: 1.5 })).not.toBeNull()
    expect(toEvs(CHAMPIONS, { spa: 32, hp: 2 })).toEqual({ spa: 252, hp: 12 })
  })
})

describe('damage calc (matchup-calc)', () => {
  // Spec test 2: same numbers as Showdown's calculator on the real species.
  it('Pixilate Sylveon Hyper Voice (spread) into Garchomp matches @smogon/calc', () => {
    const atkSp = { hp: 32, spa: 32, spd: 2 }
    const defSp = { hp: 32, def: 2, spd: 32 }
    const ours = damageRange({
      attacker: { types: ['fairy'], stats: SYLVEON, ability: 'Pixilate', evs: toEvs(CHAMPIONS, atkSp), nature: 'Modest' },
      defender: { types: ['dragon', 'ground'], stats: GARCHOMP, evs: toEvs(CHAMPIONS, defSp), nature: 'Careful' },
      power: 90, category: 'Special', moveType: 'normal', spread: true, maxOffence: false, maxBulk: false,
    })
    const real = calculate(
      GEN,
      new Pokemon(GEN, 'Sylveon', { level: 50, ability: 'Pixilate', nature: 'Modest', evs: toEvs(CHAMPIONS, atkSp) }),
      new Pokemon(GEN, 'Garchomp', { level: 50, ability: 'Rough Skin', nature: 'Careful', evs: toEvs(CHAMPIONS, defSp) }),
      new Move(GEN, 'Hyper Voice'),
      new Field({ gameType: 'Doubles' }),
    ).range()
    expect([ours.min, ours.max]).toEqual(real)
    expect(ours.max).toBeGreaterThan(0)

    const single = damageRange({
      attacker: { types: ['fairy'], stats: SYLVEON, ability: 'Pixilate', evs: toEvs(CHAMPIONS, atkSp), nature: 'Modest' },
      defender: { types: ['dragon', 'ground'], stats: GARCHOMP, evs: toEvs(CHAMPIONS, defSp), nature: 'Careful' },
      power: 90, category: 'Special', moveType: 'normal', maxOffence: false, maxBulk: false,
    })
    expect(single.max).toBeGreaterThan(ours.max)
  })

  // Spec test 6: the regression for Special folded into Status.
  it('a Special move returns damage', () => {
    const r = damageRange({
      attacker: { types: ['fairy'], stats: SYLVEON }, defender: { types: ['dragon', 'ground'], stats: GARCHOMP },
      power: 95, category: 'Special', moveType: 'fairy', maxOffence: true, maxBulk: false,
    })
    expect(r.min).toBeGreaterThan(0)
  })

  it('applies weather', () => {
    const base: DamageInput = {
      attacker: { types: ['normal'], stats: SYLVEON }, defender: { types: ['normal'], stats: SYLVEON },
      power: 90, category: 'Special', moveType: 'fire', maxOffence: false, maxBulk: false,
    }
    const none = damageRange(base).max
    expect(damageRange({ ...base, weather: 'Sun' }).max).toBeGreaterThan(none)
    expect(damageRange({ ...base, weather: 'Rain' }).max).toBeLessThan(none)
  })
})

describe('field', () => {
  // Spec test 3.
  it('the slower weather setter wins; one setter sets its weather', () => {
    const zardY = { ability: 'Drought', speed: championsStat('spe', 100, 32, 1.1) }
    const ttar = { ability: 'Sand Stream', speed: championsStat('spe', 61, 0) }
    const excadrill = { ability: 'Sand Rush', speed: championsStat('spe', 88, 32) }
    expect(autoWeather([zardY, ttar], CHAMPIONS)).toBe('Sand')
    expect(autoWeather([ttar, zardY], CHAMPIONS)).toBe('Sand')
    expect(autoWeather([zardY, excadrill], CHAMPIONS)).toBe('Sun')
    expect(autoWeather([excadrill], CHAMPIONS)).toBeUndefined()
    expect(autoWeather([{ ability: 'sand-stream', speed: 1 }], CHAMPIONS)).toBe('Sand')
  })

  // Spec test 4.
  it('Commander gives Dondozo +2 attacking and defending only with a Tatsugiri', () => {
    const boosts = commanderBoosts('dondozo', ['dondozo', 'tatsugiri-curly'])
    expect(boosts).toEqual({ atk: 2, def: 2, spa: 2, spd: 2, spe: 2 })
    expect(commanderBoosts('dondozo', ['dondozo', 'garchomp'])).toBeUndefined()
    expect(commanderBoosts('garchomp', ['garchomp', 'tatsugiri'])).toBeUndefined()

    const wave = (b?: Partial<BaseStats>) => damageRange({
      attacker: { types: ['water'], stats: DONDOZO, boosts: b }, defender: { types: ['dragon', 'ground'], stats: GARCHOMP },
      power: 120, category: 'Physical', moveType: 'water', maxOffence: true, maxBulk: false,
    }).max
    expect(wave(boosts)).toBeGreaterThan(wave())

    const quake = (b?: Partial<BaseStats>) => damageRange({
      attacker: { types: ['dragon', 'ground'], stats: GARCHOMP }, defender: { types: ['water'], stats: DONDOZO, boosts: b },
      power: 100, category: 'Physical', moveType: 'ground', maxOffence: true, maxBulk: false,
    }).max
    expect(quake(boosts)).toBeLessThan(quake())
  })
})

describe('speed tiers', () => {
  const mons = [
    { name: 'garchomp', side: 'you' as const, baseSpe: 102, invest: 32, nature: 'Jolly' },
    { name: 'dondozo', side: 'them' as const, baseSpe: 35 },
    { name: 'tatsugiri-curly', side: 'them' as const, baseSpe: 82 },
    { name: 'excadrill', side: 'them' as const, baseSpe: 88, abilities: ['Sand Rush', 'Sand Force', 'Mold Breaker'] },
  ]

  it('lists your set and opponent benchmarks, fastest first, with ability and Commander rows', () => {
    const rows = speedTiers(mons, CHAMPIONS)
    const find = (name: string, label: string) => rows.find(r => r.name === name && r.label === label)?.speed
    expect(find('garchomp', 'Your set')).toBe(169)
    expect(find('excadrill', 'Max+')).toBe(154)
    expect(find('excadrill', 'Max neutral')).toBe(140)
    expect(find('excadrill', 'Sand Rush in sand')).toBe(308)
    expect(find('dondozo', 'Commander +2')).toBe(2 * championsStat('spe', 35, 32, 1.1))
    expect(rows.some(r => r.label === 'Min-')).toBe(false)
    expect(rows.map(r => r.speed)).toEqual([...rows.map(r => r.speed)].sort((a, b) => b - a))
  })

  it('show all, Tailwind and Trick Room', () => {
    expect(speedTiers(mons, CHAMPIONS, { showAll: true }).find(r => r.name === 'dondozo' && r.label === 'Min-')?.speed)
      .toBe(championsStat('spe', 35, 0, 0.9))
    const tw = speedTiers(mons, CHAMPIONS, { myTailwind: true })
    expect(tw.find(r => r.name === 'garchomp')?.speed).toBe(338)
    expect(tw.find(r => r.name === 'excadrill' && r.label === 'Max+')?.speed).toBe(154)
    const tr = speedTiers(mons, CHAMPIONS, { trickRoom: true })
    expect(tr[0].speed).toBeLessThanOrEqual(tr[tr.length - 1].speed)
  })
})

describe('type matchups', () => {
  // Spec test 8.
  it('Mega Tyranitar is 4x weak to Fighting; a Levitate-only mon is certainly Ground immune', () => {
    expect(typeCell({ name: 'tyranitar-mega', types: ['rock', 'dark'], abilities: ['sand-stream'] }, 'fighting')).toEqual({ mult: 4 })
    expect(typeCell({ name: 'hydreigon', types: ['dark', 'dragon'], abilities: ['levitate'] }, 'ground')).toEqual({ mult: 0 })
  })

  it('lists every ability that changes a type, the most extreme as maybe', () => {
    // Steel/Bug, so Fire is 4x by type; Heatproof halves it, Flash Fire makes it immune.
    const mon = { name: 'test', types: ['steel', 'bug'], abilities: ['Heatproof', 'Flash Fire', 'Swarm'] }
    const cell = typeCell(mon, 'fire')
    expect(cell).toEqual({
      mult: 4,
      maybe: { ability: 'Flash Fire', mult: 0 },
      maybes: [{ ability: 'Heatproof', mult: 2 }, { ability: 'Flash Fire', mult: 0 }],
    })
    expect(maybeText(cell, m => `${m}x`)).toBe('2x with Heatproof; 0x with Flash Fire')
  })

  it('marks an ability that is only one option, and counts holes', () => {
    const gengar = { name: 'gengar', types: ['ghost', 'poison'], abilities: ['Cursed Body', 'Levitate'] }
    expect(typeCell(gengar, 'ground')).toEqual({ mult: 2, maybe: { ability: 'Levitate', mult: 0 }, maybes: [{ ability: 'Levitate', mult: 0 }] })

    const ice = (name: string) => ({ name, types: ['dragon'], abilities: ['x'] })
    const { rows, holes } = teamTypeChart([ice('a'), ice('b'), ice('c'), { name: 'd', types: ['steel'], abilities: ['x'] }])
    const iceRow = rows.find(r => r.type === 'ice')!
    expect(iceRow).toMatchObject({ weak: 3, resist: 1, hole: true })
    expect(holes.map(h => h.type)).toContain('ice')
    expect(rows.find(r => r.type === 'fire')).toMatchObject({ weak: 1, resist: 3, hole: false })
  })
})

describe('flags', () => {
  // Spec test 1.
  it('who learns Haze: Toxapex only', () => {
    const team = ['toxapex', 'dondozo', 'garchomp', 'incineroar', 'sylveon', 'excadrill'].map(name => ({ name }))
    expect(whoLearns('haze', team, prep)).toEqual(['toxapex'])
    expect(whoLearns('Haze', team, prep)).toEqual(['toxapex'])
  })

  it('ability flags and the matrix', () => {
    const team = [{ name: 'tyranitar', abilities: ['sand-stream', 'unnerve'] }, { name: 'incineroar', abilities: ['blaze', 'intimidate'] }]
    expect(whoLearns('ab:Sand Stream', team, prep)).toEqual(['tyranitar'])
    const rows = flagMatrix(team, prep, { hideEmpty: true })
    expect(rows.find(r => r.flag === 'fakeout')?.learners).toEqual(['incineroar'])
    expect(rows.every(r => r.learners.length > 0)).toBe(true)
    expect(rows.some(r => r.category === 'spread')).toBe(true)
    expect(flagMatrix(team, prep, { categories: ['screens'] }).every(r => r.category === 'screens')).toBe(true)
  })

  it('every fixed flag is a real gen 9 move or ability', () => {
    for (const c of FLAG_CATEGORIES) {
      for (const f of c.flags ?? []) {
        const known = f.startsWith('ab:') ? GEN.abilities.get(f.slice(3).toLowerCase().replace(/[^a-z0-9]/g, '') as never)
          : GEN.moves.get(f as never)
        expect(known, f).toBeTruthy()
      }
    }
  })

  // Spec test 7.
  it('a pasted team of 6 sets resolves all 24 moves', () => {
    const sets = parsePokePaste(`Incineroar @ Sitrus Berry
Ability: Intimidate
EVs: 32 HP / 2 Def / 32 SpD
Careful Nature
- Fake Out
- Flare Blitz
- Knock Off
- Parting Shot

Sylveon @ Throat Spray
Ability: Pixilate
EVs: 32 HP / 32 SpA / 2 SpD
Modest Nature
- Hyper Voice
- Moonblast
- Protect
- Quick Attack

Garchomp @ Life Orb
Ability: Rough Skin
EVs: 32 Atk / 2 SpD / 32 Spe
Jolly Nature
- Earthquake
- Dragon Claw
- Rock Slide
- Protect

Dondozo @ Leftovers
Ability: Unaware
EVs: 32 HP / 32 Atk / 2 Def
Adamant Nature
- Wave Crash
- Order Up
- Protect
- Earthquake

Toxapex @ Black Sludge
Ability: Regenerator
EVs: 32 HP / 32 Def / 2 SpD
Bold Nature
- Haze
- Baneful Bunker
- Toxic
- Recover

Excadrill @ Focus Sash
Ability: Sand Rush
EVs: 32 Atk / 2 Def / 32 Spe
Jolly Nature
- High Horsepower
- Iron Head
- Rock Slide
- U-turn`)
    expect(sets).toHaveLength(6)
    const { ids, unresolved } = resolveMoves(sets.flatMap(s => s.moves), prep)
    expect(unresolved).toEqual([])
    expect(ids).toHaveLength(24)
    expect(resolveMoves(['Not A Move'], prep).unresolved).toEqual(['Not A Move'])
  })
})

describe('koText', () => {
  it('says guaranteed or possible, and how many hits', async () => {
    const { koText } = await import('@/lib/prep/ko')
    expect(koText(180, 200, 175)).toBe('Guaranteed OHKO')
    expect(koText(150, 200, 175)).toBe('Possible OHKO')
    expect(koText(90, 100, 175)).toBe('Guaranteed 2HKO')
    expect(koText(80, 90, 175)).toBe('Possible 2HKO')
    expect(koText(0, 0, 175)).toBe('No damage')
  })
})
