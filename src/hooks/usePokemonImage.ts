/**
 * Custom hook for Pokemon image handling with fallback logic
 * Centralizes image loading, error handling, and fallback logic
 */

import { useState, useCallback, useMemo } from 'react'
import { getPokemonImageChain, POKEMON_PLACEHOLDER_SRC } from '@/utils/pokemon'

export interface PokemonImageConfig {
  pokemonId: string
  pokemonName: string
  preferOfficialArt?: boolean
}

export interface PokemonImageState {
  imageUrl: string
  isLoading: boolean
  hasError: boolean
  currentFallback: number
  showingOfficialArt: boolean
}

export interface PokemonImageActions {
  handleImageError: () => void
  handleImageLoad: () => void
  toggleImageMode: () => void
  resetImage: () => void
}

/**
 * Hook for managing Pokemon image state with automatic fallbacks (GIFs only)
 */
export function usePokemonImage({
  pokemonId,
  pokemonName,
}: PokemonImageConfig): PokemonImageState & PokemonImageActions {
  const [fallbackAttempt, setFallbackAttempt] = useState(0)
  const [imageError, setImageError] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  // Reset the fallback chain when the Pokemon changes — otherwise a component
  // reused for a new Pokemon stays stuck on the previous one's error state.
  // During render, never in an effect: a cached sprite fires its load event before
  // effects run, and resetting after it left the sprite invisible for good.
  const key = `${pokemonId}:${pokemonName}`
  const [shownKey, setShownKey] = useState(key)
  if (key !== shownKey) {
    setShownKey(key)
    setFallbackAttempt(0)
    setImageError(false)
    setIsLoading(true)
  }

  // Showdown gif → PokeAPI gif → official artwork → static PNG → base species (forms)
  const chain = useMemo(() => getPokemonImageChain(pokemonId, pokemonName), [pokemonId, pokemonName])
  const getImageUrl = useCallback(
    // Exhausted chain: local placeholder for callers that still render the img
    () => (imageError ? POKEMON_PLACEHOLDER_SRC : chain[Math.min(fallbackAttempt, chain.length - 1)] ?? POKEMON_PLACEHOLDER_SRC),
    [chain, fallbackAttempt, imageError],
  )

  const handleImageError = useCallback(() => {
    if (fallbackAttempt < chain.length - 1) {
      setFallbackAttempt(prev => prev + 1)
      setImageError(false)
    } else {
      setImageError(true)
      setIsLoading(false)
    }
  }, [fallbackAttempt, chain.length])

  // Never clears imageError: once the chain is exhausted the placeholder is shown,
  // and its own load must not bring back the failed remote URL (error/load loop).
  // Only a new Pokémon, toggleImageMode or resetImage restarts the chain.
  const handleImageLoad = useCallback(() => {
    setIsLoading(false)
  }, [])

  const toggleImageMode = useCallback(() => {
    setFallbackAttempt(0)
    setImageError(false)
    setIsLoading(true)
  }, [])

  const resetImage = useCallback(() => {
    setFallbackAttempt(0)
    setImageError(false)
    setIsLoading(true)
  }, [])

  return {
    imageUrl: getImageUrl(),
    isLoading,
    hasError: imageError,
    currentFallback: fallbackAttempt,
    showingOfficialArt: false,
    handleImageError,
    handleImageLoad,
    toggleImageMode,
    resetImage
  }
}
