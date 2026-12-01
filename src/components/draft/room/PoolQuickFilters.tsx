'use client'

import { memo } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ATTACK_TYPES, DEFAULT_POOL_FILTERS, type PoolFilters } from './room-logic'

interface PoolQuickFiltersProps {
  value: PoolFilters
  onChange: (next: PoolFilters) => void
  matchCount: number
  totalCount: number
  /** Hide "Affordable for me" when the viewer has no team / tiered draft. */
  canFilterAffordable: boolean
  className?: string
}

const chip = (on: boolean) => cn(
  'h-11 md:h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap transition-colors',
  on ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-muted'
)

/**
 * Spotlight search + quick filters that narrow the pool before PokemonGrid
 * (which keeps its own search, type, cost and sort controls).
 */
export const PoolQuickFilters = memo(function PoolQuickFilters({
  value, onChange, matchCount, totalCount, canFilterAffordable, className,
}: PoolQuickFiltersProps) {
  const set = (patch: Partial<PoolFilters>) => onChange({ ...value, ...patch })
  const active = JSON.stringify(value) !== JSON.stringify(DEFAULT_POOL_FILTERS)
  const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s))

  return (
    <div className={cn('mb-3 space-y-2', className)} role="search" aria-label="Spotlight">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={value.query}
          onChange={e => set({ query: e.target.value })}
          placeholder='Spotlight: name, type, ability or cost (e.g. "fire <=12")'
          aria-label="Spotlight search"
          className="w-full h-11 rounded-lg border bg-background pl-9 pr-24 text-sm"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {matchCount}/{totalCount}
        </span>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        <label className="sr-only" htmlFor="pool-type">Type</label>
        <select
          id="pool-type"
          value={value.type ?? ''}
          onChange={e => set({ type: e.target.value || null })}
          className="h-11 md:h-8 rounded-full border bg-background px-3 text-xs font-semibold capitalize"
        >
          <option value="">Any type</option>
          {ATTACK_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <input
          inputMode="numeric"
          aria-label="Minimum cost"
          placeholder="Min"
          value={value.minCost ?? ''}
          onChange={e => set({ minCost: num(e.target.value) })}
          className="h-11 md:h-8 w-16 rounded-full border bg-background px-3 text-xs"
        />
        <input
          inputMode="numeric"
          aria-label="Maximum cost"
          placeholder="Max"
          value={value.maxCost ?? ''}
          onChange={e => set({ maxCost: num(e.target.value) })}
          className="h-11 md:h-8 w-16 rounded-full border bg-background px-3 text-xs"
        />
        <button type="button" className={chip(value.forms === 'only')} aria-pressed={value.forms === 'only'}
          onClick={() => set({ forms: value.forms === 'only' ? 'all' : 'only' })}>Megas/forms only</button>
        <button type="button" className={chip(value.forms === 'hide')} aria-pressed={value.forms === 'hide'}
          onClick={() => set({ forms: value.forms === 'hide' ? 'all' : 'hide' })}>Hide forms</button>
        {canFilterAffordable && (
          <button type="button" className={chip(value.affordableOnly)} aria-pressed={value.affordableOnly}
            onClick={() => set({ affordableOnly: !value.affordableOnly })}>Affordable for me</button>
        )}
        <button type="button" className={chip(value.hideDrafted)} aria-pressed={value.hideDrafted}
          onClick={() => set({ hideDrafted: !value.hideDrafted })}>Hide drafted</button>
        {active && (
          <button type="button" className={cn(chip(false), 'inline-flex items-center gap-1')} onClick={() => onChange(DEFAULT_POOL_FILTERS)}>
            <X className="h-3 w-3" aria-hidden="true" /> Clear
          </button>
        )}
      </div>
    </div>
  )
})
