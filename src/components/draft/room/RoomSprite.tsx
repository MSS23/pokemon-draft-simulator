'use client'

import { memo } from 'react'
import { cn } from '@/lib/utils'
import { advancePokemonImage, formatPokemonName, getPokemonSpriteUrl } from '@/utils/pokemon'

/** Small static sprite; walks the shared fallback chain (forms/Megas) and ends on a placeholder, never a broken image. */
export const RoomSprite = memo(function RoomSprite({
  pokemonId, name, size = 28, className,
}: { pokemonId: string; name?: string; size?: number; className?: string }) {
  return (
    <span className={cn('sprite-tile shrink-0', className)} style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={getPokemonSpriteUrl(pokemonId)}
        alt={name ? formatPokemonName(name) : ''}
        width={size}
        height={size}
        loading="lazy"
        className="pixelated"
        onError={e => { advancePokemonImage(e.currentTarget, pokemonId, name) }}
      />
    </span>
  )
})
