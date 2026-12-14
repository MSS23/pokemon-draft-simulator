'use client'

import { memo } from 'react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { RoomSprite } from './RoomSprite'
import type { FeedEntry } from './room-logic'

interface PickFeedProps {
  entries: FeedEntry[]
  pokemonById: Map<string, Pokemon>
  /** Turns picked in the last ~8 s (useJustPicked). */
  justPicked: ReadonlySet<number>
  viewerTeamId?: string | null
  maxItems?: number
  className?: string
}

/** Newest-first pick log with skip markers; fresh picks glow and slide in. */
export const PickFeed = memo(function PickFeed({
  entries, pokemonById, justPicked, viewerTeamId, maxItems = 60, className,
}: PickFeedProps) {
  return (
    <section aria-label="Pick feed" className={className}>
      <h3 className="px-1 mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Pick feed</h3>
      {entries.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">No picks yet.</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {entries.slice(0, maxItems).map(e => {
            const p = e.pokemonId ? pokemonById.get(e.pokemonId) : undefined
            const fresh = e.kind === 'pick' && justPicked.has(e.turn)
            return (
              <li
                key={e.key}
                data-testid={`feed-${e.turn}`}
                data-just-picked={fresh ? 'true' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm transition-[box-shadow,background-color] duration-700',
                  e.kind === 'skip' && 'border-dashed bg-muted/40 text-muted-foreground',
                  e.teamId === viewerTeamId && e.kind === 'pick' && 'bg-primary/5',
                  fresh && 'ring-2 ring-amber-400 bg-amber-50 dark:bg-amber-950/30 motion-safe:animate-in motion-safe:slide-in-from-right-4 motion-safe:fade-in motion-safe:duration-500'
                )}
              >
                <span className="font-mono text-[11px] text-muted-foreground w-9 shrink-0 tabular-nums">{e.slotLabel}</span>
                {e.kind === 'pick' && e.pokemonId ? (
                  <RoomSprite pokemonId={e.pokemonId} name={p?.name} size={28} />
                ) : (
                  <span className="h-7 w-7 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 leading-tight">
                  {e.kind === 'pick' ? (
                    <div className="font-semibold truncate">{p ? formatPokemonName(p.name) : e.pokemonId}</div>
                  ) : (
                    <div className="font-medium">{e.makeupLater ? 'Skipped (make-up later)' : 'Skipped'}</div>
                  )}
                  <div className="text-[11px] text-muted-foreground truncate">{e.teamName}</div>
                </div>
                {e.kind === 'pick' && e.cost != null && (
                  <span className="text-xs font-semibold tabular-nums shrink-0">{e.cost} pts</span>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
})
