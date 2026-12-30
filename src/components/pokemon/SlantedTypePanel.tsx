'use client'

import type { CSSProperties, ReactNode } from 'react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { useStillSprites } from '@/hooks/useStillSprites'
import { panelColors } from '@/lib/pokemon-type-colors'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

export interface PanelMon {
  pokemonId: string
  pokemonName: string
  /** One or two type names. Empty = not known yet: a neutral panel of the same size. */
  types?: string[]
  /** Second line on the lower band: points, item, record. */
  meta?: ReactNode
}

interface PanelOptions {
  /** Animated GIF with the PNG fallbacks (default). Reduced motion and data saver turn it off. */
  animated?: boolean
  /** Static PNG only, for share images. Wins over animated. */
  still?: boolean
  /** Sprite only; the name stays as the image's text. For banners and narrow rows. */
  compact?: boolean
}

/** One Pokemon on its two type colours, split by a diagonal, with its name on the lower band. */
export function SlantedTypePanel({ pokemonId, pokemonName, types, meta, animated = true, still = false, compact = false, className }: PanelMon & PanelOptions & { className?: string }) {
  const viewerWantsStill = useStillSprites()
  const { upper, lower, text } = panelColors(types)
  return (
    <div
      data-slant-panel={pokemonName}
      className={cn('slant-panel', compact ? 'h-16 items-center justify-center' : 'min-h-44', className)}
      style={{ '--slant-upper': upper, '--slant-lower': lower, '--slant-text': text } as CSSProperties}
    >
      <PokemonSprite
        pokemonId={pokemonId}
        pokemonName={pokemonName}
        still={still || !animated || viewerWantsStill}
        className={compact ? 'h-14 w-full max-w-14' : 'mx-auto mt-3 h-24 w-24 shrink-0'}
      />
      {!compact && (
        <div className="mt-auto px-3 pb-2.5 pt-1">
          <p className="line-clamp-2 break-words font-display text-sm font-bold leading-tight">{formatPokemonName(pokemonName)}</p>
          {meta != null && <p className="text-xs font-medium">{meta}</p>}
        </div>
      )}
    </div>
  )
}

/** A row of panels with slanted dividers. More than `max` ends in a "+N" panel. */
export function SlantedTypeStrip({ mons, label, max = 6, className, ...options }: PanelOptions & {
  mons: PanelMon[]
  /** Names the list, e.g. "Lagoon Lancers roster". */
  label: string
  max?: number
  className?: string
}) {
  const { data: index } = usePokemonIndexById()
  if (!mons.length) return null
  const shown = mons.slice(0, max)
  const hidden = mons.length - shown.length
  return (
    <ul aria-label={label} className={cn('slant-strip', className)} style={{ '--slant-count': shown.length + (hidden ? 1 : 0) } as CSSProperties}>
      {shown.map((mon, i) => (
        <li key={`${mon.pokemonId}-${i}`}>
          <SlantedTypePanel {...mon} types={mon.types ?? index?.get(mon.pokemonId)?.types.map(t => t.name)} {...options} />
        </li>
      ))}
      {hidden > 0 && (
        <li>
          <div className="slant-panel items-center justify-center text-sm font-bold tabular-nums"
            style={{ '--slant-upper': 'var(--broadcast-panel)', '--slant-lower': 'var(--broadcast-panel)', '--slant-text': '#ffffff' } as CSSProperties}>
            <span aria-hidden>+{hidden}</span><span className="sr-only">{hidden} more</span>
          </div>
        </li>
      )}
    </ul>
  )
}
