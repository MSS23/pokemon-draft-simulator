'use client'

import React, { useCallback, useState } from 'react'
import type { Pokemon, WishlistItem } from '@/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { ListOrdered, ChevronDown, ChevronUp } from 'lucide-react'
import { toast } from 'sonner'
import { useWishlistSync } from '@/hooks/useWishlistSync'
import {
  AutoDraftToggle,
  QueueList,
  QueueQuickAdd,
  QueueTimeoutHint,
  useQueueEvaluation,
  type AutoDraftControl,
  type QueueValidityProps,
} from './PickQueueParts'

export type { AutoDraftControl } from './PickQueueParts'

interface WishlistManagerProps extends QueueValidityProps {
  draftId: string
  participantId: string
  userTeam?: { id: string; name: string; picks: unknown[]; budget_remaining?: number; budgetRemaining?: number } | null
  /** Budget left; used when budgetRemaining is not passed. */
  currentBudget?: number
  /** @deprecated ignored: validity uses budgetRemaining / currentBudget directly. */
  usedBudget?: number
  className?: string
  isCompact?: boolean
  /** Renders the "Pick instantly from my queue" toggle when provided. */
  autoDraft?: AutoDraftControl
  /** Pool for the quick "queue a Pokémon" search; hidden when omitted. */
  searchPool?: Pokemon[]
}

export default function WishlistManager({
  draftId,
  participantId,
  userTeam,
  currentBudget = 100,
  className,
  isCompact = false,
  budgetRemaining,
  rosterCosts,
  maxPokemonPerTeam,
  priceCaps,
  minPokemonCost,
  unsafeIds,
  draftedPokemonIds,
  autoDraft,
  searchPool,
}: WishlistManagerProps) {
  const [isExpanded, setIsExpanded] = useState(!isCompact)

  const { userWishlist, addToWishlist, removeFromWishlist, removeManyFromWishlist, reorderWishlist } =
    useWishlistSync({ draftId, participantId })

  const evaluation = useQueueEvaluation(userWishlist, {
    budgetRemaining: budgetRemaining ?? userTeam?.budgetRemaining ?? userTeam?.budget_remaining ?? currentBudget,
    rosterCosts,
    rosterCount: userTeam?.picks.length,
    maxPokemonPerTeam,
    priceCaps,
    minPokemonCost,
    unsafeIds,
    draftedPokemonIds,
  })
  const nextPick = userWishlist.find(item => item.id === evaluation.firstValidId) ?? null

  const handleRemove = useCallback(async (pokemonId: string) => {
    if (!(await removeFromWishlist(pokemonId))) {
      toast.error('Could not remove from queue', { id: 'wishlist-remove' })
    }
  }, [removeFromWishlist])

  const handleRemoveMany = useCallback(async (pokemonIds: string[]) => {
    if (!(await removeManyFromWishlist(pokemonIds))) {
      toast.error('Could not update queue', { id: 'wishlist-remove' })
    }
  }, [removeManyFromWishlist])

  const handleReorder = useCallback(async (items: WishlistItem[]) => {
    if (!(await reorderWishlist(items))) {
      toast.error('Could not save queue order', { id: 'wishlist-reorder' })
    }
  }, [reorderWishlist])

  const handleAdd = useCallback(async (pokemon: Pokemon) => {
    if (!(await addToWishlist(pokemon))) {
      toast.error('Could not add to queue', { id: 'wishlist-add' })
    }
  }, [addToWishlist])

  const draftedPokemon = userWishlist
    .filter(item => evaluation.verdicts[item.id]?.drafted)
    .map(item => item.pokemonId)

  if (isCompact && !isExpanded) {
    return (
      <button
        type="button"
        className={cn(
          'flex min-h-11 w-full items-center justify-between rounded-lg border bg-card px-4 py-2.5 text-left shadow-sm transition-colors hover:bg-muted/50',
          className
        )}
        onClick={() => setIsExpanded(true)}
        aria-expanded={false}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <ListOrdered className="h-4 w-4 flex-shrink-0 text-primary" aria-hidden />
          <span className="text-sm font-medium">Pick queue</span>
          {userWishlist.length > 0 && (
            <Badge variant="secondary" className="h-5 px-1.5 text-xs">{userWishlist.length}</Badge>
          )}
          {autoDraft?.enabled && (
            <Badge variant="outline" className="h-5 px-1.5 text-xs">Auto</Badge>
          )}
          {nextPick && (
            <span className="truncate text-xs text-muted-foreground">
              Next: <span className="font-medium text-foreground">{formatPokemonName(nextPick.pokemonName)}</span>
            </span>
          )}
        </span>
        <ChevronDown className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden />
      </button>
    )
  }

  return (
    <Card className={cn('border bg-card shadow-sm', className)}>
      <CardHeader className="px-4 py-3 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ListOrdered className="h-4 w-4 text-primary" aria-hidden />
            <CardTitle className="text-sm font-semibold">Pick queue</CardTitle>
            <span className="text-xs tabular-nums text-muted-foreground">
              {userWishlist.length} queued · {evaluation.openCost} pts
            </span>
          </div>
          <div className="flex items-center gap-1">
            {draftedPokemon.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 text-xs text-muted-foreground sm:h-8"
                onClick={() => handleRemoveMany(draftedPokemon)}
              >
                Clear drafted ({draftedPokemon.length})
              </Button>
            )}
            {userWishlist.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 text-xs text-muted-foreground sm:h-8"
                onClick={() => {
                  if (window.confirm('Remove every Pokémon from your queue?')) {
                    void handleRemoveMany(userWishlist.map(item => item.pokemonId))
                  }
                }}
              >
                Clear all
              </Button>
            )}
            {isCompact && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsExpanded(false)}
                className="h-11 w-11 sm:h-8 sm:w-8"
                aria-label="Collapse pick queue"
                aria-expanded
              >
                <ChevronUp className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        <QueueTimeoutHint />
      </CardHeader>

      <CardContent className="space-y-3 px-4 pb-3 pt-0">
        {autoDraft && <AutoDraftToggle control={autoDraft} />}

        {searchPool && searchPool.length > 0 && (
          <QueueQuickAdd
            pool={searchPool}
            queued={userWishlist}
            onAdd={handleAdd}
            draftedPokemonIds={draftedPokemonIds}
          />
        )}

        {userWishlist.length === 0 ? (
          <div className="py-4 text-center text-muted-foreground">
            <p className="text-sm">Your queue is empty</p>
            <p className="mt-0.5 text-xs">Tap the heart on any Pokémon to queue it</p>
          </div>
        ) : (
          <div className="max-h-[28rem] overflow-y-auto pr-0.5">
            <QueueList
              items={userWishlist}
              evaluation={evaluation}
              onReorder={handleReorder}
              onRemove={handleRemove}
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
