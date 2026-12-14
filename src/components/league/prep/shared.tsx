'use client'

import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { HQ_SELECT } from '@/components/team-hq/ui'
import { formatPokemonName } from '@/utils/pokemon'
import { cn } from '@/lib/utils'
import type { PrepMon } from '@/lib/prep/types'

/** Sprite and name; `size` is the sprite edge in Tailwind units. */
export function MonLabel({ mon, size = 'w-8 h-8', className, wrap = false }: {
  mon: PrepMon
  size?: string
  className?: string
  /** Wrap long names onto a second line instead of truncating (speed ladder rows on phones). */
  wrap?: boolean
}) {
  return (
    <span className={cn('flex items-center gap-2 min-w-0', className)}>
      <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className={cn(size, 'object-contain shrink-0')} />
      <span data-mon-name className={wrap ? 'min-w-0 break-words' : 'truncate'}>{formatPokemonName(mon.name)}</span>
    </span>
  )
}

/** "You" (blue) or "Them" (red). */
export function SideTag({ side }: { side: 'you' | 'them' }) {
  return (
    <span className={cn(
      'inline-block shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold',
      side === 'you' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
    )}>
      {side === 'you' ? 'You' : 'Them'}
    </span>
  )
}

/** The Team HQ select style (HQ_SELECT), kept under its old name for the prep tabs. */
export const selectClass = HQ_SELECT
