'use client'

import { useCallback, useMemo, useState } from 'react'
import { useStillSprites } from '@/hooks/useStillSprites'
import { cn } from '@/lib/utils'
import { formatPokemonName, getPokemonImageChain, getPokemonSpriteUrl, nameInitials, POKEMON_PLACEHOLDER_SRC } from '@/utils/pokemon'

interface PokemonSpriteProps {
  pokemonId: string
  pokemonName: string
  className?: string
  lazy?: boolean
  /** Static PNG only. Reduced motion, data saver and the viewer's PNG choice do this everywhere (useStillSprites). */
  still?: boolean
  /** Until the real image has loaded, show the small PNG, and until that has loaded too, the name's initials. For panels that would look empty without it. */
  preview?: boolean
  /** Only the small PNG, for HTML that is on screen before React runs; the real image then takes its place without a gap. */
  small?: boolean
}

/**
 * Reusable Pokemon sprite component with the getPokemonImageChain fallbacks:
 * Showdown GIF, PokeAPI GIF, official artwork, static PNG, base species (forms),
 * Showdown dex PNG, then a local placeholder.
 */
export function PokemonSprite({ pokemonId, pokemonName, className = 'w-8 h-8 object-contain', lazy = true, still: forceStill = false, preview = false, small = false }: PokemonSpriteProps) {
  const viewerWantsStill = useStillSprites()
  const still = forceStill || viewerWantsStill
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
  const previewSrc = getPokemonSpriteUrl(pokemonId)
  const src = small ? previewSrc : chain[fallbackLevel] ?? POKEMON_PLACEHOLDER_SRC

  const [loadedSrc, setLoadedSrc] = useState('')
  const [loadedPreview, setLoadedPreview] = useState('')
  const waiting = preview && loadedSrc !== src
  // An image from the cache can finish before React listens for its load event.
  const checkLoaded = useCallback((img: HTMLImageElement | null) => {
    if (preview && img?.complete && img.naturalWidth > 0) setLoadedSrc(src)
  }, [preview, src])
  const checkPreview = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) setLoadedPreview(previewSrc)
  }, [previewSrc])

  const handleError = useCallback(() => {
    setFailed(prev => ({ target, level: Math.min((prev.target === target ? prev.level : 0) + 1, chain.length) }))
  }, [target, chain.length])

  return (
    <span className={cn('sprite-tile', className)}>
      {waiting && loadedPreview !== previewSrc && <span data-sprite-fallback={nameInitials(formatPokemonName(pokemonName))} aria-hidden />}
      {waiting && Number(pokemonId) > 0 && (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={checkPreview} data-sprite-preview src={previewSrc} alt="" aria-hidden onLoad={() => setLoadedPreview(previewSrc)} onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={checkLoaded} src={src} alt={formatPokemonName(pokemonName)} onLoad={preview ? () => setLoadedSrc(src) : undefined} onError={handleError} loading={lazy ? 'lazy' : undefined} />
    </span>
  )
}
