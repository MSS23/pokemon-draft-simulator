'use client'

import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName, TYPE_COLORS } from '@/utils/pokemon'
import { cn } from '@/lib/utils'
import type { PrepMon } from '@/lib/prep/types'

/** Type-coloured label, e.g. a move chip or a type name. */
export function TypePill({ type, children, className, title, onClick }: {
  type: string
  children: React.ReactNode
  className?: string
  title?: string
  onClick?: () => void
}) {
  const style = { backgroundColor: TYPE_COLORS[type.toLowerCase()] ?? '#888' }
  const cls = cn('inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold text-white [text-shadow:0_1px_1px_rgb(0_0_0/0.45)]', className)
  return onClick
    ? <button type="button" className={cn(cls, 'hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring')} style={style} title={title} onClick={onClick}>{children}</button>
    : <span className={cls} style={style} title={title}>{children}</span>
}

/** Sprite and name; `size` is the sprite edge in Tailwind units. */
export function MonLabel({ mon, size = 'w-8 h-8', className }: { mon: PrepMon; size?: string; className?: string }) {
  return (
    <span className={cn('flex items-center gap-2 min-w-0', className)}>
      <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className={cn(size, 'object-contain shrink-0')} />
      <span className="truncate">{formatPokemonName(mon.name)}</span>
    </span>
  )
}

/** "You" (blue) or "Them" (red). */
export function SideTag({ side }: { side: 'you' | 'them' }) {
  return (
    <span className={cn(
      'inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold',
      side === 'you' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
    )}>
      {side === 'you' ? 'You' : 'Them'}
    </span>
  )
}

export const selectClass =
  'h-9 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring'
