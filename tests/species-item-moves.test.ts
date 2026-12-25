import { expect, it } from 'vitest'
import { damageRange, type DamageInput } from '@/lib/matchup-calc'

const stats = { hp: 100, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 }
const side = { types: ['normal'], stats }
const base: DamageInput = {
  attacker: side, defender: side, power: 100, category: 'Physical',
  moveType: 'normal', maxOffence: false, maxBulk: false,
}

it.each([
  ['ogerpon-hearthflame-mask', 'Hearthflame Mask', 'Ivy Cudgel', 'fire'],
  ['ogerpon-cornerstone-mask', 'Cornerstone Mask', 'Ivy Cudgel', 'rock'],
  ['ogerpon-wellspring-mask', 'Wellspring Mask', 'Ivy Cudgel', 'water'],
  ['arceus-fire', 'Flame Plate', 'Judgment', 'fire'],
  ['genesect-burn', 'Burn Drive', 'Techno Blast', 'fire'],
  ['silvally-fire', 'Fire Memory', 'Multi-Attack', 'fire'],
])('%s changes the damaging type of its item move', (name, item, moveName, type) => {
  const input = { ...base, attacker: { ...side, name, item, types: [type] } }
  const result = damageRange({ ...input, moveName })
  expect(result.effectiveType?.toLowerCase()).toBe(type)
  expect(result).toMatchObject(damageRange({ ...input, moveType: type }))
  expect(damageRange({ ...input, moveName }).max).toBeGreaterThan(damageRange(input).max)
})

it('Knock Off only gains power against removable items', () => {
  const hit = (item: string) => damageRange({
    ...base, moveName: 'Knock Off', moveType: 'dark', power: 65,
    defender: { ...side, name: 'ogerpon-wellspring-mask', item },
  }).max
  expect(hit('Wellspring Mask')).toBe(hit(''))
  expect(hit('Leftovers')).toBeGreaterThan(hit(''))
})
