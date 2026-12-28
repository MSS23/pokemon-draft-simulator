import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFormatRulesEngine } from '@/domain/rules'
import { overrideKey } from '@/domain/rules/format-rules-engine'
import { getFormatById } from '@/lib/formats'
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

describe('override names ignore punctuation, case and form suffixes', () => {
  const format = getFormatById('vgc-reg-md')!
  const original = format.costConfig.costOverrides
  beforeAll(() => {
    format.costConfig.costOverrides = {
      ...original,
      "Farfetch'd": 3,
      'indeedee-f': 7,
      'Mr. Mime': 4,
      'basculegion': 12,
      'Flabébé': 2,
      'nidoran-m': 5,
    }
  })
  afterAll(() => { format.costConfig.costOverrides = original })

  it.each([
    ['Farfetchd', 3],
    ["Farfetch'd", 3],
    ['Indeedee-F', 7],
    ['Indeedee-Female', 7],
    ['Mr-Mime', 4],
    ['Basculegion-Male', 12],
    ['Flabebe', 2],
    ['Nidoran♂', 5],
  ])('%s gets its override', (name, cost) => {
    const md = createFormatRulesEngine('vgc-reg-md')
    expect(md.getCost(mon(9999, name, 300))).toBe(cost)
  })

  it('does not give a male-only override to the female form', () => {
    expect(overrideKey('Indeedee-Male')).not.toBe(overrideKey('Indeedee-F'))
    expect(overrideKey('Nidoran-F')).not.toBe(overrideKey('Nidoran-M'))
  })
})
