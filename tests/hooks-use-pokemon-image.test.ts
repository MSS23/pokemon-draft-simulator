import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { usePokemonImage } from '@/hooks/usePokemonImage'
import { getPokemonImageChain, POKEMON_PLACEHOLDER_SRC } from '@/utils/pokemon'

describe('usePokemonImage', () => {
  it('keeps the placeholder after the chain is exhausted, even when the placeholder loads', () => {
    const chain = getPokemonImageChain('10296', 'Floette-Mega')
    const { result, rerender } = renderHook(
      (props: { pokemonId: string; pokemonName: string }) => usePokemonImage(props),
      { initialProps: { pokemonId: '10296', pokemonName: 'Floette-Mega' } },
    )

    for (const url of chain) {
      expect(result.current.imageUrl).toBe(url)
      act(() => result.current.handleImageError())
    }
    expect(result.current.imageUrl).toBe(POKEMON_PLACEHOLDER_SRC)
    expect(result.current.hasError).toBe(true)

    act(() => result.current.handleImageLoad()) // the placeholder's own load event
    expect(result.current.imageUrl).toBe(POKEMON_PLACEHOLDER_SRC)
    expect(result.current.hasError).toBe(true)
    expect(result.current.isLoading).toBe(false)

    rerender({ pokemonId: '6', pokemonName: 'Charizard' })
    expect(result.current.imageUrl).toBe(getPokemonImageChain('6', 'Charizard')[0])
    expect(result.current.hasError).toBe(false)
  })

  it('resetImage restarts an exhausted chain', () => {
    const { result } = renderHook(() => usePokemonImage({ pokemonId: '25', pokemonName: 'Pikachu' }))
    const chain = getPokemonImageChain('25', 'Pikachu')
    for (let i = 0; i < chain.length; i++) act(() => result.current.handleImageError())
    expect(result.current.imageUrl).toBe(POKEMON_PLACEHOLDER_SRC)
    act(() => result.current.resetImage())
    expect(result.current.imageUrl).toBe(chain[0])
    expect(result.current.hasError).toBe(false)
  })
})
