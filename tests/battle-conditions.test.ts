import { expect, it } from 'vitest'
import { battleConditions, updateBattle } from '@/lib/prep/battle-conditions'

it('keeps terrain global, burn with its attacker and screens with the team across swaps and reloads', () => {
  const state = updateBattle(undefined, 'a', 'them', {
    burn: true, helpingHand: true, terrain: 'Psychic', auroraVeil: true, reflect: true,
  })
  const stored = JSON.parse(JSON.stringify(state))
  const rules = { doubles: true, gen: 9 as const }
  expect(battleConditions(stored, 'a', 'them', rules)).toMatchObject({ burn: true, helpingHand: true, reflect: true })
  expect(battleConditions(stored, 'b', 'them', rules)).toMatchObject({ burn: false, reflect: true })
  expect(battleConditions(stored, 'c', 'you', rules)).toMatchObject({ burn: false, reflect: false, terrain: 'Psychic' })
  expect(battleConditions(stored, 'a', 'them', { doubles: false, gen: 6 })).toMatchObject({
    burn: true, reflect: true, helpingHand: false, terrain: undefined, auroraVeil: false,
  })
})
