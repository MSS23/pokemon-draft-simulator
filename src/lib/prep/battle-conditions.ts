import type { DamageConditions } from '@/lib/matchup-calc'

type Screens = Pick<DamageConditions, 'reflect' | 'lightScreen' | 'auroraVeil'>

/** Keep the battlefield when swapping sides, without transferring burn or screens. */
export interface BattleState {
  terrain?: DamageConditions['terrain']
  attackers?: Record<string, Pick<DamageConditions, 'crit' | 'burn' | 'helpingHand'>>
  screens?: Record<string, Screens>
}

export function battleConditions(state: BattleState | undefined, attacker: string, defendingSide: string,
  rules: { gen: 6 | 9; doubles: boolean }): DamageConditions {
  const attack = state?.attackers?.[attacker]
  const screens = state?.screens?.[defendingSide]
  const terrain = state?.terrain
  return {
    crit: attack?.crit === true,
    burn: attack?.burn === true,
    helpingHand: rules.doubles && attack?.helpingHand === true,
    reflect: screens?.reflect === true,
    lightScreen: screens?.lightScreen === true,
    auroraVeil: rules.gen === 9 && screens?.auroraVeil === true,
    terrain: terrain === 'Misty' || terrain === 'Grassy' || terrain === 'Electric' ||
      (rules.gen === 9 && terrain === 'Psychic') ? terrain : undefined,
  }
}

export function updateBattle(state: BattleState | undefined, attacker: string, defendingSide: string,
  next: DamageConditions): BattleState {
  const { terrain, crit, burn, helpingHand, reflect, lightScreen, auroraVeil } = next
  return {
    terrain,
    attackers: { ...state?.attackers, [attacker]: { crit, burn, helpingHand } },
    screens: { ...state?.screens, [defendingSide]: { reflect, lightScreen, auroraVeil } },
  }
}
