'use client'

import { useState } from 'react'
import { MonChip, ShowMoreButton } from '@/components/team-hq/ui'
import type { Hit } from '@/lib/prep/matchup-doc'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

/** Chips shown before "+N more". */
export const HIT_CHIP_LIMIT = 5

/**
 * One MonChip per Pokemon with its tag ("STAB" or the move name), in the order given (STAB first).
 * Move-only hits get a dashed border. Ability caveats ("unless Levitate") go in the title and the screen-reader text.
 */
export function HitChips({ hits, empty }: { hits: Hit[]; empty: string }) {
  const [all, setAll] = useState(false)
  if (!hits.length) return <span className="text-xs text-muted-foreground">{empty}</span>
  const shown = all ? hits : hits.slice(0, HIT_CHIP_LIMIT)
  return (
    <ul className="flex min-w-0 flex-wrap items-center gap-1">
      {shown.map(h => {
        const caveat = h.best.unless ? `, unless ${h.best.unless}` : ''
        const tag = (
          <span className={cn(
            'rounded px-1 text-[10px] font-semibold',
            h.stab ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground',
          )}>
            {h.stab ? 'STAB' : h.best.label}{h.best.unless ? '*' : ''}
          </span>
        )
        return (
          <li
            key={h.mon.pickId}
            data-hit-chip={h.stab ? 'stab' : 'move'}
            title={`${formatPokemonName(h.mon.name)}: ${h.best.label}${caveat}`}
            className="min-w-0 max-w-full"
          >
            <MonChip id={h.mon.pokemonId} name={h.mon.name} tag={tag} className={cn('max-w-full', !h.stab && 'border-dashed text-muted-foreground')} />
            {caveat && <span className="sr-only">{caveat}</span>}
          </li>
        )
      })}
      {hits.length > HIT_CHIP_LIMIT && (
        <li><ShowMoreButton expanded={all} hidden={hits.length - HIT_CHIP_LIMIT} onToggle={() => setAll(a => !a)} /></li>
      )}
    </ul>
  )
}
