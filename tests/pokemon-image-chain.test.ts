import { describe, it, expect } from 'vitest'
import { getPokemonAnimatedUrl, getPokemonImageChain, toShowdownName } from '@/utils/pokemon'
import { CHAMPIONS_MD_DEX_NUMBERS } from '@/data/champions-regulations'

const ANI = 'https://play.pokemonshowdown.com/sprites/ani'
const POKEAPI = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon'

describe('first image URL never 404s (measured live with scripts/check-sprites.ts)', () => {
  it('drops the PokeAPI default-form suffix that Showdown does not use', () => {
    // The 13 Regulation M-D species whose first request used to 404.
    expect(toShowdownName('Tatsugiri-Curly')).toBe('tatsugiri')
    expect(toShowdownName('Palafin-Zero')).toBe('palafin')
    expect(toShowdownName('Squawkabilly-Green-Plumage')).toBe('squawkabilly')
    expect(toShowdownName('Maushold-Family-Of-Four')).toBe('maushold-four')
    expect(toShowdownName('Basculegion-Male')).toBe('basculegion')
    expect(toShowdownName('Indeedee-Male')).toBe('indeedee')
    expect(toShowdownName('Morpeko-Full-Belly')).toBe('morpeko')
    expect(toShowdownName('Toxtricity-Amped')).toBe('toxtricity')
    expect(toShowdownName('Mimikyu-Disguised')).toBe('mimikyu')
    expect(toShowdownName('Lycanroc-Midday')).toBe('lycanroc')
    expect(toShowdownName('Gourgeist-Average')).toBe('gourgeist')
    expect(toShowdownName('Aegislash-Shield')).toBe('aegislash')
    expect(toShowdownName('Meowstic-Male')).toBe('meowstic')
  })

  it('maps female and renamed forms to the Showdown sprite id', () => {
    expect(toShowdownName('Indeedee-Female')).toBe('indeedee-f')
    expect(toShowdownName('Tauros-Paldea-Aqua-Breed')).toBe('tauros-paldeaaqua')
    expect(toShowdownName('Necrozma-Dusk')).toBe('necrozma-duskmane')
  })

  it('starts at official artwork for a Pokemon with no gif anywhere', () => {
    // Iron Bundle (991) and Mega Golisopod (10316)
    expect(getPokemonImageChain('991', 'Iron-Bundle')[0]).toBe(`${POKEAPI}/other/official-artwork/991.png`)
    expect(getPokemonAnimatedUrl('10316', 'Golisopod-Mega')).toBe(`${POKEAPI}/other/official-artwork/10316.png`)
    expect(getPokemonImageChain('991', 'Iron-Bundle').some(url => url.endsWith('.gif'))).toBe(false)
  })

  it('skips only the Showdown gif when the PokeAPI gif exists', () => {
    expect(getPokemonImageChain('10245', 'Dialga-Origin')[0]).toBe(`${POKEAPI}/other/showdown/10245.gif`)
  })

  it('keeps the Showdown gif first for an ordinary species, and for a name without an id', () => {
    expect(getPokemonAnimatedUrl('25', 'Pikachu')).toBe(`${ANI}/pikachu.gif`)
    expect(getPokemonAnimatedUrl('', 'Great Tusk')).toBe(`${ANI}/greattusk.gif`)
    expect(getPokemonAnimatedUrl('0', 'Iron-Bundle')).toBe(`${ANI}/ironbundle.gif`)
  })

  it('uses the PokeAPI gif when only an id is known', () => {
    expect(getPokemonAnimatedUrl('25')).toBe(`${POKEAPI}/other/showdown/25.gif`)
  })

  it('gives every Regulation M-D species a gif first', () => {
    expect(CHAMPIONS_MD_DEX_NUMBERS).toHaveLength(254)
    for (const dex of CHAMPIONS_MD_DEX_NUMBERS) {
      expect(getPokemonImageChain(String(dex), 'x')[0].endsWith('.gif')).toBe(true)
    }
  })
})

it('never requests a sprite named Unknown while a pick is loading', () => {
  expect(getPokemonImageChain('25', 'Unknown')).toEqual(getPokemonImageChain('25'))
  expect(getPokemonAnimatedUrl('', 'Unknown')).toMatch(/^data:image\/svg/)
})
