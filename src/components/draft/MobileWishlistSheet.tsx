'use client'

import React, { useRef } from 'react'
import type { Pokemon, WishlistItem } from '@/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { ListOrdered, ChevronUp, ChevronDown, Crown } from 'lucide-react'
import {
  AutoDraftToggle,
  QueueList,
  QueueQuickAdd,
  QueueTimeoutHint,
  useQueueEvaluation,
  type AutoDraftControl,
  type QueueValidityProps,
} from './PickQueueParts'

interface MobileWishlistSheetProps extends QueueValidityProps {
  wishlist: WishlistItem[]
  isConnected: boolean
  /** @deprecated the sheet sums the queue itself. */
  totalCost?: number
  /** Budget left; used when budgetRemaining is not passed. */
  currentBudget: number
  /** @deprecated the sheet derives the next valid pick. */
  nextPick?: WishlistItem | null
  isOpen: boolean
  onToggle: () => void
  onRemove: (pokemonId: string) => void
  /** Called with the full reordered list; the host persists it (optimistic + rollback in useWishlistSync). */
  onReorder: (reorderedItems: WishlistItem[]) => void
  /** Bulk remove ("Clear drafted", "Clear all"); falls back to onRemove per item. */
  onRemoveMany?: (pokemonIds: string[]) => void
  /** Number of Pokémon on the roster (for roster-full / reserve checks without rosterCosts). */
  rosterCount?: number
  autoDraft?: AutoDraftControl
  searchPool?: Pokemon[]
  onAdd?: (pokemon: Pokemon) => void
  className?: string
}

/**
 * Pick queue as a bottom sheet: a peek bar (handle + summary) stays docked;
 * tapping it or swiping the handle up opens the sheet, swiping down closes it.
 */
export default function MobileWishlistSheet({
  wishlist,
  isConnected,
  currentBudget,
  isOpen,
  onToggle,
  onRemove,
  onReorder,
  onRemoveMany,
  rosterCount,
  budgetRemaining,
  rosterCosts,
  maxPokemonPerTeam,
  priceCaps,
  minPokemonCost,
  unsafeIds,
  draftedPokemonIds,
  autoDraft,
  searchPool,
  onAdd,
  className,
}: MobileWishlistSheetProps) {
  const evaluation = useQueueEvaluation(wishlist, {
    budgetRemaining: budgetRemaining ?? currentBudget,
    rosterCosts,
    rosterCount,
    maxPokemonPerTeam,
    priceCaps,
    minPokemonCost,
    unsafeIds,
    draftedPokemonIds,
  })
  const nextPick = wishlist.find(item => item.id === evaluation.firstValidId) ?? null
  const draftedPokemon = wishlist.filter(item => evaluation.verdicts[item.id]?.drafted).map(item => item.pokemonId)

  const removeMany = (ids: string[]) => {
    if (onRemoveMany) onRemoveMany(ids)
    else ids.forEach(onRemove)
  }

  // Swipe on the handle area: up opens, down closes.
  const touchStartY = useRef<number | null>(null)
  const onTouchStart = (e: React.TouchEvent) => { touchStartY.current = e.touches[0]?.clientY ?? null }
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartY.current
    touchStartY.current = null
    const end = e.changedTouches[0]?.clientY
    if (start === null || end === undefined) return
    const dy = end - start
    if ((dy > 48 && isOpen) || (dy < -48 && !isOpen)) onToggle()
  }

  return (
    <>
      {isOpen && (
        <div className="fixed inset-0 z-40 bg-black/40" onClick={onToggle} aria-hidden />
      )}
      <section
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t bg-background shadow-2xl',
          'pb-[env(safe-area-inset-bottom)]',
          className
        )}
        role={isOpen ? 'dialog' : undefined}
        aria-modal={isOpen || undefined}
        aria-label="Pick queue"
      >
        {/* Peek bar: drag handle + summary; the whole bar toggles */}
        <button
          type="button"
          className="block w-full touch-none px-4 pb-2 pt-2 text-left"
          onClick={onToggle}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          aria-expanded={isOpen}
          aria-label={isOpen ? 'Close pick queue' : 'Open pick queue'}
        >
          <span className="mx-auto mb-2 block h-1.5 w-10 rounded-full bg-muted-foreground/30" aria-hidden />
          <span className="flex min-h-11 items-center gap-2">
            <ListOrdered className="h-5 w-5 flex-shrink-0 text-primary" aria-hidden />
            <span className="font-semibold">Queue</span>
            <Badge variant="secondary" className="h-5 px-1.5 text-xs tabular-nums">{wishlist.length}</Badge>
            <span
              className={cn('h-2 w-2 flex-shrink-0 rounded-full', isConnected ? 'bg-green-500' : 'bg-red-500')}
              title={isConnected ? 'Live' : 'Offline'}
              aria-label={isConnected ? 'Live' : 'Offline'}
            />
            <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
              {nextPick ? (
                <>
                  <Crown className="mr-1 inline h-3 w-3 text-yellow-500" aria-hidden />
                  {formatPokemonName(nextPick.pokemonName)}
                </>
              ) : (
                `${evaluation.openCost} pts`
              )}
            </span>
            {isOpen ? <ChevronDown className="h-4 w-4 flex-shrink-0" aria-hidden /> : <ChevronUp className="h-4 w-4 flex-shrink-0" aria-hidden />}
          </span>
        </button>

        {isOpen && (
          <div className="max-h-[70vh] space-y-3 overflow-y-auto overscroll-contain border-t px-3 pb-4 pt-3">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {evaluation.validCount} valid · {evaluation.openCost} pts queued
              </span>
            </div>
            <QueueTimeoutHint />

            {autoDraft && <AutoDraftToggle control={autoDraft} />}

            {searchPool && onAdd && searchPool.length > 0 && (
              <QueueQuickAdd pool={searchPool} queued={wishlist} onAdd={onAdd} draftedPokemonIds={draftedPokemonIds} />
            )}

            {wishlist.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground">
                <p className="text-sm font-medium">Your queue is empty</p>
                <p className="text-xs">Tap ♡ on a Pokémon to queue it</p>
              </div>
            ) : (
              <QueueList
                items={wishlist}
                evaluation={evaluation}
                onReorder={onReorder}
                onRemove={onRemove}
                touch
              />
            )}

            {wishlist.length > 0 && (
              <div className="flex gap-2 border-t pt-3">
                <Button
                  variant="outline"
                  className="h-11 flex-1 text-sm"
                  disabled={draftedPokemon.length === 0}
                  onClick={() => removeMany(draftedPokemon)}
                >
                  Clear drafted{draftedPokemon.length > 0 ? ` (${draftedPokemon.length})` : ''}
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 text-sm text-red-600"
                  onClick={() => {
                    if (window.confirm('Remove every Pokémon from your queue?')) {
                      removeMany(wishlist.map(item => item.pokemonId))
                    }
                  }}
                >
                  Clear all
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  )
}
