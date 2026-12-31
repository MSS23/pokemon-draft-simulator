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
  /** Under the name on the lower band: points, item, record. */
  meta?: ReactNode
}

export interface RosterMon extends PanelMon {
  id: string
  /** Not part of what the viewer looked for: a neutral panel with grey art, still readable. */
  faded?: boolean
}

interface PanelOptions {
  /** Animated GIF with the PNG fallbacks (default). Reduced motion and data saver turn it off. */
  animated?: boolean
  /** Static PNG only, for share images. Wins over animated. */
  still?: boolean
  /** Sprite only; the name stays as the image's text. For banners and narrow rows. */
  compact?: boolean
}

/** One Pokemon on its two type colours, split by a diagonal. The full panel is tall: large art across the split, then the name and `meta` on the lower band. */
export function SlantedTypePanel({ pokemonId, pokemonName, types, meta, animated = true, still = false, compact = false, className }: PanelMon & PanelOptions & { className?: string }) {
  const viewerWantsStill = useStillSprites()
  const { upper, lower, text } = panelColors(types)
  const sprite = (
    <PokemonSprite
      pokemonId={pokemonId}
      pokemonName={pokemonName}
      preview
      still={still || !animated || viewerWantsStill}
      className={compact ? 'h-14 w-full max-w-14' : 'h-full w-full'}
    />
  )
  return (
    <div
      data-slant-panel={pokemonName}
      className={cn('slant-panel', compact ? 'h-16 items-center justify-center' : 'slant-tall', className)}
      style={{ '--slant-upper': upper, '--slant-lower': lower, '--slant-text': text } as CSSProperties}
    >
      {compact ? sprite : <>
        <div className="slant-art">{sprite}</div>
        <div className="slant-copy">
          <p data-slant-name className="slant-name font-display font-extrabold leading-[1.15] tracking-tight">{formatPokemonName(pokemonName)}</p>
          {meta != null && <div className="mt-1 text-[13px] font-semibold leading-snug sm:text-sm">{meta}</div>}
        </div>
      </>}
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

/** Panels per row on a wide container: one row of 5 or 6, or two even rows. */
const wideColumns = (count: number) => (count <= 4 || count === 7 || count === 8 ? 4 : count === 5 || count === 9 || count === 10 ? 5 : 6)

/** A whole roster as tall panels, any size: 2 across on phones, 3 on tablets, 4 to 6 on desktop (`.slant-roster` in globals.css). */
export function SlantedRoster({ mons, label, className, ...options }: Omit<PanelOptions, 'compact'> & {
  mons: RosterMon[]
  /** Names the list, e.g. "Lagoon Lancers roster". */
  label: string
  className?: string
}) {
  const { data: index } = usePokemonIndexById()
  if (!mons.length) return null
  return (
    <div className={cn('slant-roster', className)} data-slant-roster data-wide={wideColumns(mons.length)}>
      <ul aria-label={label}>
        {mons.map(({ id, faded, ...mon }) => (
          <li key={id} data-faded={faded || undefined}>
            <SlantedTypePanel {...mon} types={faded ? [] : mon.types ?? index?.get(mon.pokemonId)?.types.map(t => t.name)} {...options} />
          </li>
        ))}
      </ul>
    </div>
  )
}
