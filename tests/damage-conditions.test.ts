import { describe, expect, it } from 'vitest'
import { calculate, Field, Generations, Move, Pokemon } from '@smogon/calc'
import { damageRange, type DamageConditions } from '@/lib/matchup-calc'

type Scenario = DamageConditions & {
  doubles?: boolean
  attacker?: string
  defender?: string
  ability?: string
  defenderAbility?: string
  attackStage?: number
  defenseStage?: number
}

// Build a separate, named Smogon matchup without using the app's species or move adapters.
function compare(gen: 6 | 9, name: string, scenario: Scenario) {
  const { attacker, defender, ability, defenderAbility, doubles, attackStage, defenseStage, ...effects } = scenario
  const generation = Generations.get(gen)
  const a = new Pokemon(generation, attacker ?? 'Mew', {
    level: 50, ability, status: effects.burn ? 'brn' : undefined, boosts: { atk: attackStage ?? 0 },
  })
  const d = new Pokemon(generation, defender ?? 'Mew', {
    level: 50, ability: defenderAbility, boosts: { def: defenseStage ?? 0 },
  })
  const move = new Move(generation, name, { isCrit: effects.crit })
  if (move.category === 'Status') throw new Error('Expected a damaging move')
  const field = new Field({
    gameType: doubles ? 'Doubles' : 'Singles',
    terrain: effects.terrain,
    attackerSide: { isHelpingHand: effects.helpingHand },
    defenderSide: { isReflect: effects.reflect, isLightScreen: effects.lightScreen, isAuroraVeil: effects.auroraVeil },
  })
  const side = (p: Pokemon) => ({
    name: p.name.toLowerCase(), stats: p.species.baseStats, types: p.types.map(t => t.toLowerCase()),
    ability: p.ability, boosts: p.boosts,
  })
  const result = damageRange({
    gen, ...effects, doubles, attacker: side(a), defender: side(d),
    power: move.bp, category: move.category, moveType: move.type.toLowerCase(), moveName: name,
    spread: doubles && ['allAdjacent', 'allAdjacentFoes'].includes(move.target),
    maxOffence: false, maxBulk: false,
  })
  const rolls = [result.min, result.max]
  expect(rolls).toEqual(calculate(generation, a, d, move, field).range())
  return rolls
}

describe.each([6, 9] as const)('Gen %i field and attack modifiers', gen => {
  it('uses doubles screen strength even for single-target attacks', () => {
    expect(compare(gen, 'Body Slam', {})).toEqual([33, 39])
    expect(compare(gen, 'Body Slam', { reflect: true })).toEqual([16, 19])
    expect(compare(gen, 'Body Slam', { reflect: true, doubles: true })).toEqual([22, 26])
    expect(compare(gen, 'Body Slam', { helpingHand: true, doubles: true })).toEqual([48, 57])
  })

  it('bypasses screens and adverse stages on crits unless an ability blocks them', () => {
    const effects = { crit: true, reflect: true, attackStage: -2, defenseStage: 2 }
    expect(compare(gen, 'Body Slam', effects)).toEqual([49, 58])
    expect(compare(gen, 'Body Slam', { ...effects, defenderAbility: 'Battle Armor' })[1]).toBeLessThan(39)
    compare(gen, 'Thunderbolt', { crit: true, lightScreen: true })
  })

  it('handles burn, Guts, Facade and special moves', () => {
    expect(compare(gen, 'Body Slam', { burn: true })).toEqual([16, 19])
    compare(gen, 'Facade', { burn: true })
    compare(gen, 'Body Slam', { burn: true, attacker: 'Machamp', ability: 'Guts' })
    expect(compare(gen, 'Thunderbolt', { burn: true })).toEqual(compare(gen, 'Thunderbolt', {}))
  })

  it('uses the terrain multiplier for the generation and checks grounding on both sides', () => {
    expect(compare(gen, 'Thunderbolt', { terrain: 'Electric' })).toEqual(gen === 6 ? [51, 61] : [45, 53])
    compare(gen, 'Thunderbolt', { attacker: 'Zapdos', terrain: 'Electric' })
    compare(gen, 'Dragon Pulse', { terrain: 'Misty' })
    compare(gen, 'Dragon Pulse', { terrain: 'Misty', defender: 'Dragonite' })
    compare(gen, 'Energy Ball', { terrain: 'Grassy' })
    compare(gen, 'Earthquake', { terrain: 'Grassy', doubles: true, helpingHand: true, reflect: true })
  })

  it('handles move-specific screen interactions and reversed matchups', () => {
    compare(gen, 'Brick Break', { reflect: true })
    compare(gen, 'Psyshock', { lightScreen: true, defender: 'Snorlax' })
    compare(gen, 'Surf', { attacker: 'Blastoise', defender: 'Charizard', doubles: true, lightScreen: true })
    compare(gen, 'Fire Punch', { attacker: 'Charizard', defender: 'Blastoise', doubles: true, burn: true, reflect: true })
  })
})

it('checks modern terrain and Aurora Veil interactions', () => {
  compare(9, 'Psychic', { terrain: 'Psychic', doubles: true, helpingHand: true, auroraVeil: true })
  compare(9, 'Rising Voltage', { terrain: 'Electric' })
  compare(9, 'Psychic Fangs', { auroraVeil: true })
  expect(compare(9, 'Body Slam', { auroraVeil: true, reflect: true })).toEqual([16, 19])
  expect(compare(9, 'Body Slam', { auroraVeil: true, crit: true })).toEqual([49, 58])
})

it('matches grounded terrain priority blocking and common doubles combinations', () => {
  expect(compare(9, 'Quick Attack', { terrain: 'Psychic' })).toEqual([0, 0])
  compare(9, 'Quick Attack', { terrain: 'Psychic', defender: 'Zapdos' })
  compare(9, 'Expanding Force', { terrain: 'Psychic', doubles: true, helpingHand: true })
  compare(9, 'Facade', { burn: true, reflect: true, crit: true, helpingHand: true, doubles: true })
})
