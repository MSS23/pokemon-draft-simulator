import { describe, it, expect } from 'vitest'
import { formatPokemonName } from '@/utils/pokemon'

describe('formatPokemonName', () => {
  it.each([
    ['farfetchd', "Farfetch'd"],
    ['farfetchd-galar', "Farfetch'd-Galar"],
    ['mr-mime', 'Mr. Mime'],
    ['mr-mime-galar', 'Mr. Mime-Galar'],
    ['Mr. Mime', 'Mr. Mime'],
    ['kommo-o', 'Kommo-o'],
    ['basculegion-male', 'Basculegion'],
    ['indeedee-female', 'Indeedee (F)'],
    ['type-null', 'Type: Null'],
    ['ho-oh', 'Ho-Oh'],
    ['great-tusk', 'Great Tusk'],
    ['tapu-koko', 'Tapu Koko'],
    ['chien-pao', 'Chien-Pao'],
    ['charizard-mega-y', 'Charizard-Mega-Y'],
    ['PIKACHU', 'Pikachu'],
    ['', 'Unknown'],
  ])('%s -> %s', (input, expected) => {
    expect(formatPokemonName(input)).toBe(expected)
  })
})
