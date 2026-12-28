import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { advancePokemonImage, getPokemonImageChain, POKEMON_PLACEHOLDER_SRC } from '@/utils/pokemon'

describe('Pokémon image fallback chain', () => {
  it('PokemonSprite walks the whole chain, ends on the local placeholder, and resets for a new Pokémon', () => {
    const chain = getPokemonImageChain('10296', 'Floette-Mega')
    const { rerender } = render(<PokemonSprite pokemonId="10296" pokemonName="Floette-Mega" />)
    const img = () => screen.getByRole('img') as HTMLImageElement

    for (const url of chain) {
      expect(img().getAttribute('src')).toBe(url)
      fireEvent.error(img())
    }
    expect(img().getAttribute('src')).toBe(POKEMON_PLACEHOLDER_SRC)
    fireEvent.error(img()) // placeholder never advances further
    expect(img().getAttribute('src')).toBe(POKEMON_PLACEHOLDER_SRC)

    rerender(<PokemonSprite pokemonId="6" pokemonName="Charizard" />)
    expect(img().getAttribute('src')).toBe(getPokemonImageChain('6', 'Charizard')[0])
  })

  it('a reused sprite never shows the previous Pokémon\'s fallback step for a new one', () => {
    const { rerender } = render(<PokemonSprite pokemonId="10296" pokemonName="Floette-Mega" />)
    const img = screen.getByRole('img') as HTMLImageElement
    fireEvent.error(img)
    fireEvent.error(img)
    const seen: (string | null)[] = []
    const observer = new MutationObserver(records => records.forEach(r => seen.push((r.target as HTMLImageElement).getAttribute('src'))))
    observer.observe(img, { attributes: true, attributeFilter: ['src'] })
    rerender(<PokemonSprite pokemonId="6" pokemonName="Charizard" />)
    seen.push(...observer.takeRecords().map(r => (r.target as HTMLImageElement).getAttribute('src')))
    observer.disconnect()
    // One swap, straight to the new Pokémon's first image: no stale step in between.
    expect(seen).toEqual([getPokemonImageChain('6', 'Charizard')[0]])
  })

  it('advancePokemonImage ends on the placeholder and restarts for another Pokémon', () => {
    const img = document.createElement('img')
    const chain = getPokemonImageChain('10035', 'Charizard-Mega-Y')
    img.src = chain[0]
    for (let i = 1; i < chain.length; i++) {
      expect(advancePokemonImage(img, '10035', 'Charizard-Mega-Y')).toBe(true)
      expect(img.src).toBe(chain[i])
    }
    expect(advancePokemonImage(img, '10035', 'Charizard-Mega-Y')).toBe(false)
    expect(img.src).toBe(POKEMON_PLACEHOLDER_SRC)

    const other = getPokemonImageChain('25', 'Pikachu')
    img.src = other[0]
    expect(advancePokemonImage(img, '25', 'Pikachu')).toBe(true)
    expect(img.src).toBe(other[1])
  })
})
