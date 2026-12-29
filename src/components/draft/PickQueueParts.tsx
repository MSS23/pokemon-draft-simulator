'use client'

/**
 * Shared pieces of the pick queue (wishlist) UI, used by WishlistManager
 * (desktop card) and MobileWishlistSheet (bottom sheet).
 */

import React, { useCallback, useId, useMemo, useState } from 'react'
import type { Pokemon, WishlistItem } from '@/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { normalizePokemonName } from '@/lib/csv-parser'
import {
  evaluateQueue,
  isQueued,
  moveQueueItem,
  queueEntryBadge,
  type PriceCap,
  type QueueContext,
  type QueueEvaluation,
  type QueueItemVerdict,
} from '@/lib/queue-validity'
import { ArrowUp, ArrowUpToLine, Crown, GripVertical, Plus, Search, Timer, X, Zap } from 'lucide-react'
import {
  useDragAndDrop,
  DndContext,
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from '@/hooks/useDragAndDrop'
import { CSS } from '@dnd-kit/utilities'

/**
 * Auto-draft toggle wiring. The toggle renders only when the host passes this
 * (feature check): the server flag and helper live in the auto-draft session.
 */
export interface AutoDraftControl {
  enabled: boolean
  /** Persist the flag; return false (or throw) to revert the switch. */
  onChange: (enabled: boolean) => Promise<boolean | void> | boolean | void
  disabled?: boolean
}

/** Optional validity inputs both queue components accept. */
export interface QueueValidityProps {
  /** Points left right now (defaults to the component's currentBudget). */
  budgetRemaining?: number
  /** Costs of Pokémon already on the roster. */
  rosterCosts?: number[]
  maxPokemonPerTeam?: number
  priceCaps?: PriceCap[]
  /** Cheapest legal cost, reserved per empty slot. */
  minPokemonCost?: number
  /** Entry ids after which the roster cannot be filled any more. */
  unsafeIds?: ReadonlySet<string>
  /** Entry ids drafted by any team. */
  draftedPokemonIds?: string[]
}

export function useQueueEvaluation(items: WishlistItem[], ctx: QueueContext): QueueEvaluation {
  const { budgetRemaining, rosterCosts, rosterCount, maxPokemonPerTeam, priceCaps, minPokemonCost, unsafeIds, draftedPokemonIds } = ctx
  return useMemo(
    () => evaluateQueue(items, { budgetRemaining, rosterCosts, rosterCount, maxPokemonPerTeam, priceCaps, minPokemonCost, unsafeIds, draftedPokemonIds }),
    [items, budgetRemaining, rosterCosts, rosterCount, maxPokemonPerTeam, priceCaps, minPokemonCost, unsafeIds, draftedPokemonIds]
  )
}

export const TIMEOUT_HINT = "If your timer runs out we'll pick from this queue."
export const AUTO_DRAFT_COPY = "When it's your turn, we'll draft your first valid queued Pokémon automatically."

export function QueueTimeoutHint({ className }: { className?: string }) {
  return (
    <p className={cn('flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <Timer className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
      {TIMEOUT_HINT}
    </p>
  )
}

export function AutoDraftToggle({ control, className }: { control: AutoDraftControl; className?: string }) {
  const id = useId()
  const [optimistic, setOptimistic] = useState<boolean | null>(null)
  const [pending, setPending] = useState(false)
  const checked = optimistic ?? control.enabled

  const handleChange = useCallback(async (next: boolean) => {
    setOptimistic(next)
    setPending(true)
    try {
      const ok = await control.onChange(next)
      if (ok === false) throw new Error('Auto-draft toggle rejected')
    } catch {
      setOptimistic(null)
      setPending(false)
      return
    }
    setPending(false)
    setOptimistic(null)
  }, [control])

  return (
    <div className={cn('flex items-start gap-3 rounded-lg border bg-muted/30 p-3', className)}>
      <Zap className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="text-sm font-medium">Auto-draft from my queue</label>
        <p className="text-xs text-muted-foreground">{AUTO_DRAFT_COPY}</p>
      </div>
      {/* 44px touch target around the small switch */}
      <div className="flex h-11 min-w-11 items-center justify-center">
        <Switch
          id={id}
          checked={checked}
          disabled={control.disabled || pending}
          onCheckedChange={handleChange}
        />
      </div>
    </div>
  )
}

interface QueueListProps {
  items: WishlistItem[]
  evaluation: QueueEvaluation
  onReorder: (items: WishlistItem[]) => void
  onRemove: (pokemonId: string) => void
  /** Bigger rows / buttons for touch. */
  touch?: boolean
}

/** Sortable queue: drag handle (pointer, touch, keyboard), move up, move to top, remove. */
export function QueueList({ items, evaluation, onReorder, onRemove, touch = false }: QueueListProps) {
  const { sensors, itemIds, handleDragStart, handleDragEnd, collisionDetection, activeId } =
    useDragAndDrop<WishlistItem>({ items, onReorder })

  const move = useCallback((index: number, to: number) => {
    if (index === to) return
    onReorder(moveQueueItem(items, index, to))
  }, [items, onReorder])

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
        <ol className="space-y-1.5" aria-label="Pick queue">
          {items.map((item, index) => (
            <SortableQueueRow
              key={item.id}
              item={item}
              index={index}
              verdict={evaluation.verdicts[item.id]}
              isNext={item.id === evaluation.firstValidId}
              isDragging={activeId === item.id}
              touch={touch}
              onMoveUp={() => move(index, index - 1)}
              onMoveTop={() => move(index, 0)}
              onRemove={() => onRemove(item.pokemonId)}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

interface SortableQueueRowProps {
  item: WishlistItem
  index: number
  verdict?: QueueItemVerdict
  isNext: boolean
  isDragging: boolean
  touch: boolean
  onMoveUp: () => void
  onMoveTop: () => void
  onRemove: () => void
}

function SortableQueueRow({ item, index, verdict, isNext, isDragging, touch, onMoveUp, onMoveTop, onRemove }: SortableQueueRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging: sorting } = useSortable({ id: item.id })
  const style: React.CSSProperties = { transform: CSS.Transform.toString(transform), transition }
  const dragging = isDragging || sorting

  const name = formatPokemonName(item.pokemonName)
  const badge = queueEntryBadge(item.pokemonId, item.pokemonName)
  const drafted = verdict?.drafted ?? !item.isAvailable
  const issues = verdict?.issues ?? []
  const invalid = !drafted && issues.length > 0
  const btn = touch ? 'h-11 w-11' : 'h-11 w-11 sm:h-8 sm:w-8'

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        'relative flex items-center gap-2 rounded-lg border bg-card p-1.5 pr-1',
        isNext && 'border-green-300 bg-green-50 dark:border-green-700 dark:bg-green-900/20',
        invalid && 'border-amber-300 dark:border-amber-700',
        drafted && 'bg-muted/50 opacity-60',
        dragging && 'z-50 opacity-70 shadow-xl',
      )}
    >
      <button
        type="button"
        className={cn(btn, 'flex flex-shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-muted active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
        aria-label={`Reorder ${name}, position ${index + 1}. Press space to pick up, arrow keys to move, space to drop.`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" aria-hidden />
      </button>

      <span
        className={cn(
          'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums',
          isNext ? 'bg-green-600 text-white' : 'bg-muted text-muted-foreground'
        )}
        aria-hidden
      >
        {index + 1}
      </span>

      <PokemonSprite
        pokemonId={item.pokemonId}
        pokemonName={item.pokemonName}
        className={cn('h-10 w-10 flex-shrink-0 object-contain', drafted && 'grayscale')}
      />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('truncate text-sm font-medium', drafted && 'line-through')}>{name}</span>
          {badge && (
            <Badge variant="secondary" className="h-4 flex-shrink-0 px-1 text-[10px] leading-none">
              {badge}
            </Badge>
          )}
          {isNext && <Crown className="h-3.5 w-3.5 flex-shrink-0 text-yellow-500" aria-label="Next pick" />}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className="flex-shrink-0 tabular-nums text-muted-foreground">{item.cost} pts</span>
          {issues.length > 0 && (
            <span
              className={cn('truncate', drafted ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400')}
              title={issues.map(i => i.message).join(' · ')}
            >
              {issues.map(i => i.message).join(' · ')}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center">
        {index > 0 && (
          <>
            <Button variant="ghost" size="icon" className={cn(btn, 'hidden sm:inline-flex')} onClick={onMoveUp} aria-label={`Move ${name} up`} title="Move up">
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" className={btn} onClick={onMoveTop} aria-label={`Move ${name} to top`} title="Move to top">
              <ArrowUpToLine className="h-4 w-4" />
            </Button>
          </>
        )}
        <Button variant="ghost" size="icon" className={cn(btn, 'text-red-600 hover:text-red-700')} onClick={onRemove} aria-label={`Remove ${name} from queue`} title="Remove">
          <X className="h-4 w-4" />
        </Button>
      </div>
    </li>
  )
}

interface QueueQuickAddProps {
  pool: Pokemon[]
  queued: WishlistItem[]
  onAdd: (pokemon: Pokemon) => void
  draftedPokemonIds?: string[]
  className?: string
}

/** Search the pool and add to the queue; entries are matched by form-aware id. */
export function QueueQuickAdd({ pool, queued, onAdd, draftedPokemonIds, className }: QueueQuickAddProps) {
  const [query, setQuery] = useState('')
  const inputId = useId()

  const results = useMemo(() => {
    const q = normalizePokemonName(query)
    if (!q) return []
    const drafted = new Set(draftedPokemonIds ?? [])
    return pool
      .filter(p => !drafted.has(p.id) && normalizePokemonName(p.name).includes(q))
      .slice(0, 6)
  }, [pool, query, draftedPokemonIds])

  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={inputId} className="sr-only">Search Pokémon to queue</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id={inputId} name="queue-search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Queue a Pokémon…"
          className="h-11 pl-9 text-base sm:h-9 sm:text-sm"
          autoComplete="off"
        />
      </div>
      {results.length > 0 && (
        <ul className="space-y-1" aria-label="Search results">
          {results.map(p => {
            const already = isQueued(queued, p.id)
            const badge = queueEntryBadge(p.id, p.name)
            return (
              <li key={p.id} className="flex items-center gap-2 rounded-md border p-1 pr-1">
                <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="h-9 w-9 flex-shrink-0 object-contain" />
                <span className="min-w-0 flex-1 truncate text-sm">{formatPokemonName(p.name)}</span>
                {badge && <Badge variant="secondary" className="h-4 px-1 text-[10px] leading-none">{badge}</Badge>}
                <span className="flex-shrink-0 text-xs tabular-nums text-muted-foreground">{p.cost} pts</span>
                <Button
                  variant={already ? 'ghost' : 'outline'}
                  size="sm"
                  className="h-11 min-w-11 sm:h-8"
                  disabled={already}
                  onClick={() => onAdd(p)}
                  aria-label={already ? `${formatPokemonName(p.name)} is queued` : `Queue ${formatPokemonName(p.name)}`}
                >
                  {already ? 'Queued' : <Plus className="h-4 w-4" />}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
