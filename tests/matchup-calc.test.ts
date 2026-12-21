import { describe, it, expect } from 'vitest'
import { damageRange, level50Stat, speedBenchmarks, type BaseStats, type DamageInput } from '@/lib/matchup-calc'

const flat100: BaseStats = { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 }

describe('level50Stat', () => {
  it('matches the known base-100 Speed values', () => {
    expect(level50Stat('spe', 100, 252, true)).toBe(167)
    expect(level50Stat('spe', 100, 252)).toBe(152)
    expect(level50Stat('spe', 100, 0)).toBe(120)
    expect(speedBenchmarks(100)).toEqual({ max: 167, neutral: 152, uninvested: 120 })
  })

  it('computes HP and ignores the nature flag for HP', () => {
    expect(level50Stat('hp', 100, 0)).toBe(175)
    expect(level50Stat('hp', 100, 252)).toBe(207)
    expect(level50Stat('hp', 100, 252, true)).toBe(207)
  })
})

describe('damageRange', () => {
  // Uninvested base 100 vs base 100: 120 Atk into 120 Def, 175 HP.
  // floor(floor(22 * 100 * 120 / 120) / 50) + 2 = 46; rolls 85%..100% = 39..46.
  const base: DamageInput = {
    attacker: { types: ['normal'], stats: flat100 },
    defender: { types: ['normal'], stats: flat100 },
    power: 100,
    category: 'Physical',
    moveType: 'fire',
    maxOffence: false,
    maxBulk: false,
  }

  it('gives the hand-computed neutral range without STAB', () => {
    expect(damageRange(base)).toEqual({ min: 39, max: 46, defenderHp: 175, minPercent: 22.3, maxPercent: 26.3 })
  })

  it.each([6, 9] as const)('applies held items only to relevant damage in Gen %i', gen => {
    const max = (item: string, category: DamageInput['category'], defenderItem = '') =>
      damageRange({ ...base, gen, category, attacker: { ...base.attacker, item }, defender: { ...base.defender, item: defenderItem } }).max
    expect(max('Choice Band', 'Physical')).toBe(68)
    expect(max('Choice Band', 'Special')).toBe(46)
    expect(max('Choice Specs', 'Special')).toBe(68)
    expect(max(' life orb ', 'Physical')).toBe(60)
    expect(max('', 'Special', 'Assault Vest')).toBe(31)
    expect(max('', 'Physical', 'Assault Vest')).toBe(46)
    expect(max('Unknown', 'Special')).toBe(46)
  })

  it('applies STAB (x1.5)', () => {
    const r = damageRange({ ...base, attacker: { types: ['fire'], stats: flat100 } })
    expect([r.min, r.max]).toEqual([58, 69])
  })

  it('applies type effectiveness, including 4x, resist and immunity', () => {
    const vs = (types: string[], moveType = 'fire') => {
      const r = damageRange({ ...base, moveType, defender: { types, stats: flat100 } })
      return [r.min, r.max]
    }
    expect(vs(['grass'])).toEqual([78, 92])
    expect(vs(['grass', 'steel'])).toEqual([156, 184])
    expect(vs(['water'])).toEqual([19, 23])
    expect(vs(['flying'], 'ground')).toEqual([0, 0])
  })

  it('uses the special stats for special moves', () => {
    const lopsided: BaseStats = { ...flat100, def: 200, spd: 50 }
    const phys = damageRange({ ...base, defender: { types: ['normal'], stats: lopsided } })
    const spec = damageRange({ ...base, category: 'Special', defender: { types: ['normal'], stats: lopsided } })
    expect(spec.max).toBeGreaterThan(phys.max)
  })

  it('max offence raises damage and max bulk lowers it', () => {
    const neutral = damageRange(base)
    const offence = damageRange({ ...base, maxOffence: true })
    const bulk = damageRange({ ...base, maxBulk: true })
    // 167 Atk into 120 Def: floor(floor(22 * 100 * 167 / 120) / 50) + 2 = 63.
    expect(offence.max).toBe(63)
    expect(bulk.defenderHp).toBe(207)
    expect(bulk.maxPercent).toBeLessThan(neutral.maxPercent)
  })

  it('returns zero for zero or invalid power', () => {
    expect(damageRange({ ...base, power: 0 }).max).toBe(0)
    expect(damageRange({ ...base, power: Number.NaN }).max).toBe(0)
  })
})
