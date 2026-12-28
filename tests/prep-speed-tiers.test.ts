/**
 * Speed ladder: in-game rounding, paralysis, stat stages, Booster Energy, side-scoped toggles
 * and your private reads on the opponent's spread and item.
 *
 * Rounding (Showdown, Gen 5+): stages are floor(stat x (2 + s) / 2); Scarf, Tailwind, Booster and
 * weather abilities are 4096-based modifiers chained first and applied once, rounding half down;
 * Gen 7+ paralysis then halves with floor. So Scarf + Tailwind on 101 is 303, not floor(151.5) x 2 = 302.
 */
import { describe, expect, it } from 'vitest'
import { getPrepRules } from '@/lib/prep/format-rules'
import { battleSpeed, readSpeedOverrides, speedFacts, speedTiers, toggleSpeedOption, type SpeedMon } from '@/lib/prep/speed-tiers'
import { toSpeedMon } from '@/components/league/prep/PrepSpeedTab'
import type { PrepMon } from '@/lib/prep/types'

const VGC = getPrepRules('vgc-reg-h') // level 50, EVs
const GEN6 = getPrepRules('gen6-ou')

describe('battleSpeed rounding', () => {
  it('chains modifiers before rounding, as the game does', () => {
    expect(battleSpeed(101, { mods: [1.5, 2] }, 9)).toBe(303) // Scarf + Tailwind; naive floor gives 302
    expect(battleSpeed(103, { mods: [1.5, 1.5] }, 9)).toBe(232) // Scarf + Booster; naive floor gives 231
    expect(battleSpeed(108, { mods: [0.5] }, 9)).toBe(54) // Iron Ball
  })

  it('applies stat stages with floor', () => {
    expect(battleSpeed(151, { stage: 1 }, 9)).toBe(226)
    expect(battleSpeed(151, { stage: 2 }, 9)).toBe(302)
    expect(battleSpeed(151, { stage: -1 }, 9)).toBe(100)
  })

  it('paralysis halves after every other modifier from Gen 7, quarters before it in Gen 6', () => {
    expect(battleSpeed(151, { paralysis: true }, 9)).toBe(75)
    expect(battleSpeed(151, { mods: [1.5], paralysis: true }, 9)).toBe(113) // 226, then halved
    expect(battleSpeed(151, { paralysis: true }, 6)).toBe(38)
  })
})

const base = { hp: 80, atk: 60, def: 70, spa: 60, spd: 70, spe: 100 }
const them = (over: Partial<SpeedMon> = {}): SpeedMon => ({ name: 'foe', side: 'them', baseSpe: 100, base, ...over })
const you = (over: Partial<SpeedMon> = {}): SpeedMon => ({ name: 'ally', side: 'you', baseSpe: 100, base, ...over })
const speedOf = (rows: ReturnType<typeof speedTiers>, name: string, label: string) => rows.find(r => r.name === name && r.label === label)?.speed

describe('speedTiers toggles', () => {
  it('benchmarks: base 100 at level 50 is 167 Max+ and 152 Max neutral', () => {
    const rows = speedTiers([them()], VGC)
    expect(speedOf(rows, 'foe', 'Max+')).toBe(167)
    expect(speedOf(rows, 'foe', 'Max neutral')).toBe(152)
  })

  it('paralysis, +1 and Tailwind change only their own side', () => {
    const mons = [you(), them()]
    const para = speedTiers(mons, VGC, { theirParalysis: true })
    expect(speedOf(para, 'foe', 'Max+')).toBe(83)
    expect(speedOf(para, 'ally', 'Max+')).toBe(167)
    const plus1 = speedTiers(mons, VGC, { myPlus1: true })
    expect(speedOf(plus1, 'ally', 'Max+')).toBe(250)
    expect(speedOf(plus1, 'foe', 'Max+')).toBe(167)
    expect(speedOf(speedTiers(mons, VGC, { theirPlus2: true }), 'foe', 'Max+')).toBe(334)
    expect(speedOf(speedTiers(mons, VGC, { myTailwind: true }), 'ally', 'Max neutral')).toBe(304)
  })

  it('+1 and +2 on one side are exclusive; the other side is untouched', () => {
    let opts = toggleSpeedOption({}, 'myPlus1')
    opts = toggleSpeedOption(opts, 'theirPlus1')
    opts = toggleSpeedOption(opts, 'myPlus2')
    expect(opts).toMatchObject({ myPlus1: false, myPlus2: true, theirPlus1: true })
    expect(toggleSpeedOption(opts, 'myPlus2').myPlus2).toBe(false)
  })

  it('Trick Room lists slowest first', () => {
    const rows = speedTiers([you({ baseSpe: 40 }), them()], VGC, { trickRoom: true })
    expect(rows.map(r => r.speed)).toEqual([...rows.map(r => r.speed)].sort((a, b) => a - b))
  })
})

describe('Booster Energy', () => {
  const ironBundle = { hp: 56, atk: 80, def: 114, spa: 124, spd: 60, spe: 136 }
  const ironHands = { hp: 154, atk: 140, def: 108, spa: 50, spd: 68, spe: 50 }

  it('boosts Speed x1.5 only when Speed is the highest stat', () => {
    const rows = speedTiers([
      them({ name: 'iron-bundle', baseSpe: 136, base: ironBundle, abilities: ['Quark Drive'] }),
      them({ name: 'iron-hands', baseSpe: 50, base: ironHands, abilities: ['Quark Drive'] }),
      them({ name: 'plain', abilities: ['Pressure'] }),
    ], VGC, { booster: true })
    expect(speedOf(rows, 'iron-bundle', 'Max+, Booster')).toBe(309) // 206 x 1.5
    expect(speedOf(rows, 'iron-hands', 'Max+')).toBe(112) // Attack is higher: no boost
    expect(speedOf(rows, 'plain', 'Max+')).toBe(167)
  })

  it('a read holding Booster Energy is boosted without the toggle', () => {
    const rows = speedTiers([them({ name: 'iron-bundle', baseSpe: 136, base: ironBundle, abilities: ['Quark Drive'], invest: 252, speNature: 1.1, item: 'Booster Energy' })], VGC)
    expect(rows).toEqual([{ name: 'iron-bundle', side: 'them', label: 'Your read, Booster', speed: 309 }])
  })
})

describe('reads on the opponent (spread and item overrides)', () => {
  const foe: PrepMon = { pickId: 'p1', pokemonId: '1', name: 'foe', types: [], abilities: ['Pressure'], stats: base }

  it('a read replaces the benchmarks and applies its item', () => {
    const overrides = { p1: { invest: 0, nature: 'minus' as const, item: 'Iron Ball' } }
    const rows = speedTiers([toSpeedMon('them', overrides)(foe)], VGC)
    expect(rows).toEqual([{ name: 'foe', side: 'them', label: 'Your read, Iron Ball', speed: 54 }]) // 108 halved
  })

  it('a read never applies to your own side', () => {
    const rows = speedTiers([toSpeedMon('you', { p1: { invest: 0, nature: 'minus', item: '' } })(foe)], VGC)
    expect(rows.map(r => r.label)).toEqual(['Max+', 'Max neutral'])
  })

  it('stored reads are cleaned: clamped to the format cap, bad entries dropped', () => {
    expect(readSpeedOverrides({
      a: { invest: 300, nature: 'plus', item: 'Choice Scarf' },
      b: { invest: 'lots' },
      c: { invest: 12.7, nature: 'odd' },
    }, VGC)).toEqual({
      a: { invest: 252, nature: 'plus', item: 'Choice Scarf' },
      c: { invest: 12, nature: 'neutral', item: '' },
    })
    expect(readSpeedOverrides({ a: { invest: 40, nature: 'plus' } }, getPrepRules('vgc-reg-md')).a.invest).toBe(32)
    expect(readSpeedOverrides('junk', VGC)).toEqual({})
  })

  it('Gen 6 paralysis quarters a read', () => {
    const rows = speedTiers([them({ invest: 252, speNature: 1 })], GEN6, { theirParalysis: true })
    // Level 100, 252 EVs neutral base 100: 299; x0.25 = 74.75, rounded to 75.
    expect(rows[0].speed).toBe(75)
  })
})

describe('scouted speed', () => {
  const labels = (over: Partial<SpeedMon>, opts = {}) => speedTiers([them({ seen: true, ...over })], VGC, opts).map(r => `${r.label}: ${r.speed}`)

  it('a seen Choice Scarf or Iron Ball changes the benchmarks and says so', () => {
    expect(labels({ item: 'Choice Scarf' })).toEqual(['Max+, Scarf (seen): 250', 'Max neutral, Scarf (seen): 228'])
    expect(labels({ item: 'Iron Ball' })[0]).toBe('Max+, Iron Ball (seen): 83')
    expect(labels({ item: 'Leftovers' })).toEqual(['Max+: 167', 'Max neutral: 152'])
  })

  it('Booster Energy, Surge Surfer and Unburden get their speed; Unburden drops the item', () => {
    expect(labels({ item: 'Booster Energy', abilities: ['Quark Drive'] })[0]).toBe('Max+, Booster (seen): 250')
    expect(labels({ abilities: ['Surge Surfer'], abilitySeen: true })).toContain('Surge Surfer on Electric Terrain: 334')
    expect(labels({ abilities: ['Unburden'], abilitySeen: true, item: 'Iron Ball' })).toContain('Unburden after its item is used: 334')
    expect(speedTiers([them({ abilities: ['Unburden'] })], VGC)).toHaveLength(2) // not scouted: no extra row
  })

  it('a seen Booster Energy leaves no room for the "what if Choice Scarf" row', () => {
    const all = { showAll: true }
    const bundle = { abilities: ['Quark Drive'] }
    expect(labels({ ...bundle, item: 'Booster Energy' }, all).some(l => l.includes('Scarf'))).toBe(false)
    expect(labels({ ...bundle, item: 'Booster Energy' }, all)).toContain('Max+, Booster (seen): 250')
    expect(labels(bundle, all)).toContain('Max+ Scarf: 250') // item not known: the row stays
  })

  it('a scouted set without an ability adds no ability row, and its item still counts', () => {
    const mon: PrepMon = { pickId: 't1', pokemonId: '1', name: 'foe', types: [], abilities: ['Limber', 'Unburden', 'Surge Surfer'], stats: base }
    const rows = (over: { item?: string; ability?: string }) => speedTiers(
      [toSpeedMon('them', {}, { t1: { moves: ['Fake Out'], seen: { moves: ['Fake Out'], abilities: [] }, ...over } })(mon)], VGC).map(r => r.label)
    expect(rows({})).toEqual(['Max+', 'Max neutral'])
    expect(rows({ item: 'Choice Scarf' })).toEqual(['Max+, Scarf (seen)', 'Max neutral, Scarf (seen)'])
    expect(rows({ ability: 'Unburden' })).toContain('Unburden after its item is used')
    expect(rows({ ability: 'Unburden' })).not.toContain('Surge Surfer on Electric Terrain')
  })

  it('names only the facts that touch Speed', () => {
    expect(speedFacts({ item: 'Choice Scarf', ability: 'Swift Swim' })).toEqual(['Choice Scarf', 'Swift Swim'])
    expect(speedFacts({ item: 'Life Orb', ability: 'Rough Skin' })).toEqual([])
  })

  it('my read wins over the scouted item', () => {
    const mon: PrepMon = { pickId: 't1', pokemonId: '1', name: 'foe', types: [], abilities: ['Blaze', 'Unburden'], stats: base }
    const scouted = { t1: { item: 'Choice Scarf', ability: 'Unburden', moves: [], seen: { moves: [], abilities: [] } } }
    expect(toSpeedMon('them', {}, scouted)(mon)).toMatchObject({ item: 'Choice Scarf', abilities: ['Unburden'], seen: true })
    const read = (item: string) => toSpeedMon('them', { t1: { invest: 0, nature: 'neutral', item } }, scouted)(mon)
    expect(read('Iron Ball')).toMatchObject({ invest: 0, item: 'Iron Ball' })
    expect(read('Iron Ball').itemSeen).toBeUndefined()
    // Blank in the editor means "Unknown", so the scouted item fills it and the row says so.
    expect(read('')).toMatchObject({ invest: 0, item: 'Choice Scarf', itemSeen: true })
    expect(speedTiers([read('')], VGC).map(r => r.label)).toContain('Your read, Scarf (seen)')
    expect(toSpeedMon('you', {}, scouted)(mon).item).toBeUndefined()
  })
})
