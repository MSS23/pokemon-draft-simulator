import { describe, expect, it } from 'vitest'
import { createFormatRulesEngine } from '@/domain/rules'
import type { Pokemon } from '@/types'

const mon = (id: number, name: string, total: number): Pokemon => ({
  id: String(id), name, types: [], abilities: [], cost: 0, isLegal: true, sprite: '',
  stats: { hp: 0, attack: 0, defense: 0, specialAttack: 0, specialDefense: 0, speed: 0, total },
} as Pokemon)

describe('format cost overrides', () => {
  it('prices Regigigas for Slow Start, not its 670 BST, in Champions M-D', () => {
    const md = createFormatRulesEngine('vgc-reg-md')
    expect(md.getCost(mon(486, 'Regigigas', 670))).toBe(10)
    expect(md.getCost(mon(445, 'Garchomp', 600))).toBe(35)
  })

  it('applies slug-keyed overrides although pool ids are dex numbers', () => {
    const regC = createFormatRulesEngine('vgc-reg-c')
    expect(regC.getCost(mon(987, 'Flutter-Mane', 570))).toBe(28)
  })
})
