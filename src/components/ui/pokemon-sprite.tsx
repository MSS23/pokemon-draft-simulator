'use client'

import { useCallback, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { formatPokemonName, getPokemonImageChain, POKEMON_PLACEHOLDER_SRC } from '@/utils/pokemon'

interface PokemonSpriteProps {
  pokemonId: string
  pokemonName: string
  className?: string
  lazy?: boolean
  /** Static PNG only: share images, reduced motion, data saver (useStillSprites). */
  still?: boolean
}

/**
 * Reusable Pokemon sprite component with the getPokemonImageChain fallbacks:
 * Showdown GIF, PokeAPI GIF, official artwork, static PNG, base species (forms),
 * Showdown dex PNG, then a local placeholder.
 */
export function PokemonSprite({ pokemonId, pokemonName, className = 'w-8 h-8 object-contain', lazy = true, still = false }: PokemonSpriteProps) {
  // The fallback step belongs to one Pokemon. Resetting it in an effect let the
  // first render for a new Pokemon reuse the old step (a skipped or blank src,
  // then a second src swap), so the step is keyed and starts at 0 for a new one.
  const target = `${pokemonId}|${pokemonName}|${still}`
  const [failed, setFailed] = useState({ target, level: 0 })
  const fallbackLevel = failed.target === target ? failed.level : 0

  // Teamsheet entries have no real dex id (callers pass "0"): the chain then
  // skips the id-keyed rungs and uses name-keyed Showdown sprites only.
  const chain = useMemo(() => {
    const all = getPokemonImageChain(pokemonId, pokemonName)
    return still ? all.filter(url => !url.endsWith('.gif')) : all
  }, [pokemonId, pokemonName, still])
  // Past the end of the chain: local placeholder, never a broken image.
  const src = chain[fallbackLevel] ?? POKEMON_PLACEHOLDER_SRC

  const handleError = useCallback(() => {
    setFailed(prev => ({ target, level: Math.min((prev.target === target ? prev.level : 0) + 1, chain.length) }))
  }, [target, chain.length])

  return (
    <span className={cn('sprite-tile', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={formatPokemonName(pokemonName)} onError={handleError} loading={lazy ? 'lazy' : undefined} />
    </span>
  )
}
