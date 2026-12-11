import { describe, it, expect } from 'vitest'
import { formatPokemonName } from '@/utils/pokemon'

describe('formatPokemonName', () => {
  it.each([
    ['farfetchd', "Farfetch'd"],
    ['farfetchd-galar', "Galarian Farfetch'd"],
    ['mr-mime', 'Mr. Mime'],
    ['mr-mime-galar', 'Galarian Mr. Mime'],
    ['Mr. Mime', 'Mr. Mime'],
    ['kommo-o', 'Kommo-o'],
    ['basculegion-male', 'Basculegion'],
    ['aegislash-shield', 'Aegislash'],
    ['Maushold-Family-Of-Four', 'Maushold'],
    ['mimikyu-disguised', 'Mimikyu'],
    ['squawkabilly-green-plumage', 'Squawkabilly'],
    ['lycanroc-midnight', 'Lycanroc-Midnight'],
    ['indeedee-female', 'Indeedee (F)'],
    ['type-null', 'Type: Null'],
    ['ho-oh', 'Ho-Oh'],
    ['great-tusk', 'Great Tusk'],
    ['tapu-koko', 'Tapu Koko'],
    ['chien-pao', 'Chien-Pao'],
    ['charizard-mega-y', 'Mega Charizard Y'],
    ['Charizard-Mega-X', 'Mega Charizard X'],
    ['venusaur-mega', 'Mega Venusaur'],
    ['kyogre-primal', 'Primal Kyogre'],
    ['meowstic-female-mega', 'Mega Meowstic (F)'],
    ['tatsugiri-curly-mega', 'Mega Tatsugiri-Curly'],
    ['zoroark-hisui', 'Hisuian Zoroark'],
    ['ninetales-alola', 'Alolan Ninetales'],
    ['slowking-galar', 'Galarian Slowking'],
    ['tauros-paldea-combat-breed', 'Paldean Tauros'],
    ['tauros-paldea-blaze-breed', 'Paldean Tauros-Blaze'],
    ['darmanitan-galar-zen', 'Galarian Darmanitan-Zen'],
    ['rotom-wash', 'Rotom-Wash'],
    ['urshifu-rapid-strike', 'Urshifu-Rapid-Strike'],
    ['iron-valiant', 'Iron Valiant'],
    ['PIKACHU', 'Pikachu'],
    ['', 'Unknown'],
  ])('%s -> %s', (input, expected) => {
    expect(formatPokemonName(input)).toBe(expected)
  })
})
