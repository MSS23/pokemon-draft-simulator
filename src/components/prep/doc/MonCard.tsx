'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { StatBar, TypeChip, abilityLabel } from '@/components/team-hq/ui'
import type { BaseStats } from '@/lib/matchup-calc'
import type { PrepMon, PrepData } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

const STATS: { key: keyof BaseStats; label: string }[] = [
  { key: 'hp', label: 'HP' }, { key: 'atk', label: 'Atk' }, { key: 'def', label: 'Def' },
  { key: 'spa', label: 'SpA' }, { key: 'spd', label: 'SpD' }, { key: 'spe', label: 'Spe' },
]

/**
 * One Pokemon in the doc's rosters, as a compact tile: sprite, name, types, Spe and BST (and cost).
 * The whole tile is a button that opens the six base-stat bars (and the abilities below lg).
 */
export function MonCard({ mon, cost, data }: { mon: PrepMon; cost?: number; data?: PrepData | null }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const pool = data?.learnsets[mon.name]
  const moves = pool?.moves.map(id => data?.moves[id]).filter(m => !!m)
  const matches = open ? moves?.filter(m => [m.name,m.type,m.category].join(' ').toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => a.name.localeCompare(b.name)) : []
  const bodyId = useId()
  const stats = mon.stats
  const bst = stats ? STATS.reduce((sum, s) => sum + (stats[s.key] ?? 0), 0) : null
  const abilities = mon.abilities.map(abilityLabel).join(' / ')
  const name = formatPokemonName(mon.name)
  return (
    <li data-mon-card className="min-w-0 rounded-lg border bg-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(o => !o)}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg p-2 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className="h-10 w-10 shrink-0 object-contain" />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-0.5">
            <span className="line-clamp-2 min-w-0 break-words text-sm font-semibold leading-snug">{name}</span>
            {cost !== undefined && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums">{cost} pts</span>}
          </span>
          <span className="flex flex-wrap items-center gap-1">
            {mon.types.length ? mon.types.map(t => <TypeChip key={t} type={t} />) : <span className="text-xs text-muted-foreground">Types unknown</span>}
          </span>
          {abilities && <span className="block break-words text-xs text-muted-foreground" title={abilities}>{abilities}</span>}
          <span className="block text-xs font-semibold text-primary">{moves?.length ? moves.length + " moves · " : ""}Base stats</span>
        </span>
        {stats ? (
          <span className="grid shrink-0 grid-cols-[auto_auto] gap-x-1.5 text-xs leading-tight">
            <span className="font-semibold text-foreground">Spe</span>
            <span className="text-right font-bold tabular-nums">{stats.spe}</span>
            <span className="text-muted-foreground">BST</span>
            <span className="text-right tabular-nums">{bst}</span>
          </span>
        ) : null}
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {!stats && <p className="px-2 pb-2 text-xs text-amber-700 dark:text-amber-400">Base stats unavailable for this Pokémon.</p>}
      {open && (
        <div id={bodyId} className="space-y-1 border-t px-2 py-2">
          {stats && STATS.map(s => <StatBar key={s.key} label={s.label} value={stats[s.key]} speed={s.key === 'spe'} />)}
          {moves?.length ? <>
            <p className="pt-3 text-xs text-muted-foreground">{pool?.approximated ? 'Estimated from a related form.' : 'Possible moves, not a confirmed set.'}</p>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label={'Search moves for ' + name} placeholder="Move, type or category" className="w-full min-w-0 h-11 px-2 rounded-md border bg-background" />
            <div className="max-h-72 overflow-y-auto divide-y">
              {matches?.map(m => <details key={m.name} className="text-sm">
                <summary className="cursor-pointer py-3 font-medium">{m.name} <span className="text-xs text-muted-foreground">{m.type} · {m.category}</span></summary>
                <p className="pb-2 text-xs">{m.basePower > 0 && m.basePower + ' BP · '}{m.accuracy == null ? 'Always hits' : m.accuracy + '% accuracy'} · {m.shortDesc}</p>
              </details>)}
              {!matches?.length && <p className="py-3 text-sm">No matching moves.</p>}
            </div>
          </> : <p className="text-xs">Movepool unavailable.</p>}
        </div>
      )}
    </li>
  )
}
