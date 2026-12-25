import { describe, expect, it } from 'vitest'
import { calculate, Generations, Move, Pokemon } from '@smogon/calc'
import { damageRange } from '@/lib/matchup-calc'

// Compare against real species and named attacks, independent of the app's carrier move.
function compare(gen: 6 | 9, attacker: string, defender: string, moveName: string, atkItem = '', defItem = '') {
  const g = Generations.get(gen)
  const a = new Pokemon(g, attacker, { level: 50, item: atkItem })
  const d = new Pokemon(g, defender, { level: 50, item: defItem })
  const move = new Move(g, moveName)
  if (move.category === 'Status') throw new Error('Expected a damaging move')
  const side = (p: Pokemon, item: string) => ({
    name: p.name.toLowerCase(), stats: p.species.baseStats,
    types: p.types.map(t => t.toLowerCase()), ability: p.ability, item,
  })
  const result = damageRange({
    gen, attacker: side(a, atkItem), defender: side(d, defItem),
    power: move.bp, category: move.category, moveType: move.type.toLowerCase(),
    maxOffence: false, maxBulk: false,
  })
  const rolls = [result.min, result.max]
  expect(rolls).toEqual(calculate(g, a, d, move).range())
  expect(result.defenderHp).toBe(d.maxHP())
  return rolls
}

describe.each([6, 9] as const)('generation %i held item damage', gen => {
  it('applies Light Ball only to Pikachu', () => {
    expect(compare(gen, 'Pikachu', 'Mew', 'Thunderbolt')).toEqual([31, 37])
    expect(compare(gen, 'Pikachu', 'Mew', 'Thunderbolt', 'Light Ball')).toEqual([60, 72])
    expect(compare(gen, 'Raichu', 'Mew', 'Thunderbolt', 'Light Ball')).toEqual([48, 57])
  })

  it('checks evolution eligibility for Eviolite', () => {
    expect(compare(gen, 'Mew', 'Chansey', 'Tackle', '', 'Eviolite')).toEqual(gen === 6 ? [62, 73] : [50, 59])
    expect(compare(gen, 'Mew', 'Chansey', 'Tackle')).toEqual(gen === 6 ? [90, 107] : [73, 86])
    expect(compare(gen, 'Mew', 'Blissey', 'Tackle', '', 'Eviolite')).toEqual(gen === 6 ? [76, 90] : [61, 72])
  })

  it.each([
    ['Marowak', 'Earthquake', 'Thick Club'],
    ['Cubone', 'Earthquake', 'Thick Club'],
    ['Clamperl', 'Surf', 'Deep Sea Tooth'],
    ['Latios', 'Dragon Pulse', 'Soul Dew'],
    ['Dialga', 'Flash Cannon', 'Adamant Orb'],
    ['Palkia', 'Surf', 'Lustrous Orb'],
    ['Giratina-Origin', 'Shadow Ball', 'Griseous Orb'],
  ])('%s using %s with %s', (attacker, move, item) => {
    expect(compare(gen, attacker, 'Mew', move, item)[1]).toBeGreaterThan(compare(gen, attacker, 'Mew', move)[1])
  })

  it.each([
    ['Ditto', 'Tackle', 'Metal Powder'],
    ['Clamperl', 'Thunderbolt', 'Deep Sea Scale'],
  ])('%s defending against %s with %s', (defender, move, item) => {
    expect(compare(gen, 'Mew', defender, move, '', item)[1]).toBeLessThan(compare(gen, 'Mew', defender, move)[1])
  })
})

it.each([
  ['Pikachu-Original', 'Thunderbolt', 'Light Ball'],
  ['Marowak-Alola', 'Earthquake', 'Thick Club'],
  ['Dialga-Origin', 'Flash Cannon', 'Adamant Crystal'],
  ['Palkia-Origin', 'Surf', 'Lustrous Globe'],
  ['Ogerpon-Wellspring', 'Seed Bomb', 'Wellspring Mask'],
])('recognizes %s using %s with %s', (attacker, move, item) => {
  expect(compare(9, attacker, 'Mew', move, item)[1]).toBeGreaterThan(compare(9, attacker, 'Mew', move)[1])
})
