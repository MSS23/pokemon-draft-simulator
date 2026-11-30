'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { getPokemonImageChain, POKEMON_PLACEHOLDER_SRC } from '@/utils/pokemon'

interface PokemonSpriteProps {
  pokemonId: string
  pokemonName: string
  className?: string
  lazy?: boolean
}

/**
 * Reusable Pokemon sprite component with the getPokemonImageChain fallbacks:
 * Showdown GIF, PokeAPI GIF, official artwork, static PNG, base species (forms),
 * Showdown dex PNG, then a local placeholder.
 */
export function PokemonSprite({ pokemonId, pokemonName, className = 'w-8 h-8 object-contain', lazy = true }: PokemonSpriteProps) {
  const [fallbackLevel, setFallbackLevel] = useState(0)

  // Reset the chain when the sprite target changes (components are often
  // reused across different Pokemon, e.g. keyed by list index)
  useEffect(() => {
    setFallbackLevel(0)
  }, [pokemonId, pokemonName])

  // Teamsheet entries have no real dex id (callers pass "0"): the chain then
  // skips the id-keyed rungs and uses name-keyed Showdown sprites only.
  const chain = useMemo(() => getPokemonImageChain(pokemonId, pokemonName), [pokemonId, pokemonName])
  // Past the end of the chain: local placeholder, never a broken image.
  const src = chain[fallbackLevel] ?? POKEMON_PLACEHOLDER_SRC

  const handleError = useCallback(() => {
    setFallbackLevel(prev => Math.min(prev + 1, chain.length))
  }, [chain.length])

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={pokemonName}
      className={className}
      onError={handleError}
      loading={lazy ? 'lazy' : undefined}
    />
  )
}
