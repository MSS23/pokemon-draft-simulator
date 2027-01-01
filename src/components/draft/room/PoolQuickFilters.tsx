'use client'

import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ATTACK_TYPES, DEFAULT_POOL_FILTERS, type PoolFilters } from './room-logic'

export interface PoolQuickFiltersProps {
  value: PoolFilters
  onChange: (next: PoolFilters) => void
  /** Hide "Affordable for me" when the viewer has no team / tiered draft. */
  canFilterAffordable: boolean
  /** Move names for the "Learns move" box (prep data); empty until loaded. */
  moveOptions?: ReadonlyArray<{ id: string; name: string }>
  /** Focus on the "Learns move" box: the page loads the movepools then. Omit to hide the box. */
  onLearnsFocus?: () => void
  className?: string
  sortControl?: ReactNode
  extraFilterCount?: number
  open?: boolean
  onToggleFilters?: (open: boolean) => void
  onClearExtra?: () => void
}

/** The "/" shortcut focuses this field. */
export const POOL_SEARCH_ID = 'pool-search'

const moveId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

const chip = (on: boolean) => cn(
  'h-11 md:h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap transition-colors',
  on ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted'
)

export const PoolQuickFilters = memo(function PoolQuickFilters({
  value, onChange, canFilterAffordable, moveOptions, onLearnsFocus, className,
  sortControl, extraFilterCount = 0, open, onToggleFilters, onClearExtra,
}: PoolQuickFiltersProps) {
  const set = (patch: Partial<PoolFilters>) => onChange({ ...value, ...patch })
  // Typed text; the filter turns on only once it names a known move.
  const [localOpen, setLocalOpen] = useState(false)
  const filtersOpen = open ?? localOpen
  const [learnsText, setLearnsText] = useState('')
  const onLearnsText = (text: string) => {
    setLearnsText(text)
    const id = moveId(text)
    const known = id && moveOptions?.some(m => m.id === id) ? id : null
    if (known !== value.learns) set({ learns: known })
  }
  // Movepools load after the first focus: apply a name typed before they arrived.
  useEffect(() => {
    if (learnsText && !value.learns) onLearnsText(learnsText)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveOptions])
  const filterCount = extraFilterCount + (Object.keys(DEFAULT_POOL_FILTERS) as (keyof PoolFilters)[]).filter(
    key => key !== 'query' && value[key] !== DEFAULT_POOL_FILTERS[key]
  ).length
  const active = filterCount > 0 || !!value.query || !!learnsText
  // About 900 options: not again for every key typed in the search.
  const moveOptionList = useMemo(() => moveOptions?.map(m => <option key={m.id} value={m.name} />), [moveOptions])
  const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s))

  return (
    <div className={cn('space-y-2', className)} role="search" aria-label="Spotlight">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-[9rem] flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <input
            id={POOL_SEARCH_ID}
            name="pool-search"
            type="search"
            value={value.query}
            onChange={e => set({ query: e.target.value })}
            placeholder="Name, type, cost"
            title='Search by name, type, ability or cost. Try "fire <=12".'
            aria-label="Spotlight search"
            className="w-full h-11 rounded-lg border bg-background pl-9 pr-3 text-base md:text-sm"
          />
        </div>
        {sortControl}
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-label={filterCount ? 'Pool filters (' + filterCount + ' active)' : 'Pool filters'}
          className={cn(
            'inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-lg border px-2 text-sm',
            (filtersOpen || filterCount > 0) && 'border-primary bg-primary text-primary-foreground'
          )}
          onClick={() => (onToggleFilters ?? setLocalOpen)(!filtersOpen)}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Filters</span>
          {filterCount > 0 && filterCount}
        </button>
        <button type="button" className={cn(chip(value.hideDrafted), 'max-md:hidden')} aria-pressed={value.hideDrafted}
          onClick={() => set({ hideDrafted: !value.hideDrafted })}>Hide drafted</button>
        {active && (
          <button type="button" className={cn(chip(false), 'inline-flex items-center gap-1')} onClick={() => { setLearnsText(''); onClearExtra?.(); onChange(DEFAULT_POOL_FILTERS) }}>
            <X className="h-3 w-3" aria-hidden="true" /> Clear
          </button>
        )}
      </div>
      <div className={cn(
        'flex-wrap gap-1.5 pb-1',
        filtersOpen ? 'flex' : 'hidden',
      )}>
        <button type="button" className={cn(chip(value.hideDrafted), 'md:hidden')} aria-pressed={value.hideDrafted}
          onClick={() => set({ hideDrafted: !value.hideDrafted })}>Hide drafted</button>
        <p className="w-full text-xs text-muted-foreground">Combine types, abilities and prices in search, like “fire &lt;=12”. Use #25 for a Pokédex number.</p>
        {onLearnsFocus && (
          <div className="relative shrink-0">
            <input
              id="pool-learns" name="pool-learns"
              type="text"
              list="pool-learns-moves"
              value={learnsText}
              onFocus={onLearnsFocus}
              onChange={e => onLearnsText(e.target.value)}
              placeholder="Learns move"
              aria-label="Learns move"
              aria-describedby={learnsText && !value.learns ? 'pool-learns-hint' : undefined}
              className={cn(
                'h-11 md:h-8 w-44 md:w-40 rounded-full border bg-background pl-3 pr-11 md:pr-8 text-base md:text-xs',
                value.learns && 'border-primary ring-1 ring-primary'
              )}
            />
            {learnsText && (
              <button
                type="button"
                aria-label="Clear move filter"
                onClick={() => onLearnsText('')}
                className="absolute right-0 top-0 h-11 md:h-8 w-11 md:w-8 inline-flex items-center justify-center text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
            <datalist id="pool-learns-moves">
              {moveOptionList}
            </datalist>
            {learnsText && !value.learns && (
              <span id="pool-learns-hint" className="sr-only">Pick a move from the list to filter.</span>
            )}
          </div>
        )}
        <label className="sr-only" htmlFor="pool-type">Type</label>
        <select
          id="pool-type" name="pool-type"
          value={value.type ?? ''}
          onChange={e => set({ type: e.target.value || null })}
          className="h-11 md:h-8 rounded-full border bg-background px-3 text-base font-semibold capitalize md:text-xs"
        >
          <option value="">Any type</option>
          {ATTACK_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <input
          id="pool-min-cost" name="pool-min-cost"
          inputMode="numeric"
          aria-label="Minimum cost"
          placeholder="Min"
          value={value.minCost ?? ''}
          onChange={e => set({ minCost: num(e.target.value) })}
          className="h-11 md:h-8 w-20 rounded-full border bg-background px-3 text-base md:w-16 md:text-xs"
        />
        <input
          id="pool-max-cost" name="pool-max-cost"
          inputMode="numeric"
          aria-label="Maximum cost"
          placeholder="Max"
          value={value.maxCost ?? ''}
          onChange={e => set({ maxCost: num(e.target.value) })}
          className="h-11 md:h-8 w-20 rounded-full border bg-background px-3 text-base md:w-16 md:text-xs"
        />
        <button type="button" className={chip(value.forms === 'only')} aria-pressed={value.forms === 'only'}
          onClick={() => set({ forms: value.forms === 'only' ? 'all' : 'only' })}>Megas/forms only</button>
        <button type="button" className={chip(value.forms === 'hide')} aria-pressed={value.forms === 'hide'}
          onClick={() => set({ forms: value.forms === 'hide' ? 'all' : 'hide' })}>Hide forms</button>
        {canFilterAffordable && (
          <button type="button" className={chip(value.affordableOnly)} aria-pressed={value.affordableOnly}
            onClick={() => set({ affordableOnly: !value.affordableOnly })}>Affordable for me</button>
        )}
      </div>
    </div>
  )
})
