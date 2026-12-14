'use client'

import { useMemo, useState } from 'react'
import { BarChart3, ChevronDown } from 'lucide-react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName } from '@/utils/pokemon'
import { averageStats, sortRoster, STAT_KEYS, type StatKey } from '@/lib/team-analysis'
import { EmptyState, HQ_SELECT, SectionHeader, StatBar, TypeChip, abilityLabel } from '@/components/team-hq/ui'

export const STAT_LABELS: Record<StatKey, string> = {
  hp: 'HP', attack: 'Atk', defense: 'Def', specialAttack: 'SpA', specialDefense: 'SpD', speed: 'Spe', total: 'BST',
}

const SIX: StatKey[] = ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed']

/** Phones: one row per Pokemon (sprite, name, types, Spe + BST); tap to see all six stats as bars. */
function CompactRow({ p, sortKey }: { p: Pokemon; sortKey: StatKey }) {
  const [open, setOpen] = useState(false)
  const name = formatPokemonName(p.name)
  const shown: StatKey[] = sortKey === 'speed' || sortKey === 'total' ? ['speed', 'total'] : [sortKey, 'speed', 'total']
  return (
    <li data-roster-row className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex min-h-11 w-full items-center gap-2 px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="h-8 w-8 shrink-0 object-contain" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug break-words">{name}</span>
          <span className="mt-0.5 flex flex-wrap gap-1">{p.types.map(t => <TypeChip key={t.name} type={t.name} />)}</span>
        </span>
        <span className="flex shrink-0 gap-2 text-xs tabular-nums">
          {shown.map(k => (
            <span key={k} className="text-right">
              <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">{STAT_LABELS[k]}</span>
              <span className={cn('block', k === sortKey && 'font-bold')}>{p.stats[k]}</span>
            </span>
          ))}
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
        <span className="sr-only">{open ? 'Hide' : 'Show'} all stats for {name}</span>
      </button>
      {open && (
        <div className="space-y-1 px-2 pb-2">
          {SIX.map(k => <StatBar key={k} label={STAT_LABELS[k]} value={p.stats[k]} speed={k === 'speed'} />)}
          <p className="pt-1 text-xs text-muted-foreground break-words">
            <span className="tabular-nums">{p.cost} pts</span>
            {p.abilities.length > 0 && <> · {p.abilities.map(abilityLabel).join(' / ')}</>}
          </p>
        </div>
      )}
    </li>
  )
}

/** Base stats for a roster: sort select (default Speed). Compact tap-to-expand list below md, full table from md. */
export function RosterStatTable({ roster }: { roster: Pokemon[] }) {
  const [sortKey, setSortKey] = useState<StatKey>('speed')
  const sorted = useMemo(() => sortRoster(roster, sortKey), [roster, sortKey])
  const avg = useMemo(() => averageStats(roster), [roster])

  return (
    <section aria-label="Roster stats" className="min-w-0 space-y-2">
      <SectionHeader
        icon={BarChart3}
        title="Stats"
        action={roster.length > 0 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Sort by
            <select value={sortKey} onChange={e => setSortKey(e.target.value as StatKey)} className={HQ_SELECT}>
              {STAT_KEYS.map(k => <option key={k} value={k}>{STAT_LABELS[k]}</option>)}
            </select>
          </label>
        )}
      />
      {roster.length === 0 ? (
        <EmptyState text="No picks yet." hint="Base stats show here once you draft." />
      ) : (
        <>
          <ul aria-label="Roster stats list" className="md:hidden divide-y rounded-lg border">
            {sorted.map(p => <CompactRow key={p.id} p={p} sortKey={sortKey} />)}
            {avg && (
              <li className="flex items-center justify-between gap-2 bg-muted/40 px-2 py-1.5 text-xs font-semibold">
                <span>Average</span>
                <span className="tabular-nums">Spe {avg.speed} · BST {avg.total}</span>
              </li>
            )}
          </ul>
          <div className="relative hidden min-w-0 max-w-full overflow-x-auto rounded-lg border md:block">
            <table className="w-full text-xs tabular-nums">
              <thead className="bg-muted text-muted-foreground">
                <tr>
                  <th scope="col" className="sticky left-0 z-10 bg-muted text-left font-semibold px-2 py-1.5 min-w-[9rem]">Pokémon</th>
                  <th scope="col" className="text-left font-semibold px-2">Types</th>
                  <th scope="col" className="text-right font-semibold px-2">Cost</th>
                  <th scope="col" className="text-left font-semibold px-2 min-w-[8rem]">Abilities</th>
                  {STAT_KEYS.map(k => (
                    <th key={k} scope="col" className="text-right font-semibold px-2" aria-sort={k === sortKey ? 'descending' : undefined}>
                      {STAT_LABELS[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map(p => (
                  <tr key={p.id} className="border-t border-border/60">
                    <th scope="row" className="sticky left-0 z-10 bg-card text-left font-medium px-2 py-1">
                      <span className="flex items-center gap-1.5">
                        <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="w-8 h-8 object-contain shrink-0" />
                        <span className="break-words">{formatPokemonName(p.name)}</span>
                      </span>
                    </th>
                    <td className="px-2"><span className="flex flex-wrap gap-1">{p.types.map(t => <TypeChip key={t.name} type={t.name} />)}</span></td>
                    <td className="px-2 text-right">{p.cost}</td>
                    <td className="px-2 text-muted-foreground">{p.abilities.map(abilityLabel).join(', ') || '–'}</td>
                    {STAT_KEYS.map(k => (
                      <td key={k} className={cn('px-2 text-right', k === sortKey && 'font-bold')}>{p.stats[k]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {avg && (
                <tfoot>
                  <tr className="border-t-2 bg-muted/40 font-semibold">
                    <th scope="row" className="sticky left-0 z-10 bg-muted text-left px-2 py-1.5">Average</th>
                    <td className="px-2" />
                    <td className="px-2" />
                    <td className="px-2" />
                    {STAT_KEYS.map(k => <td key={k} className="px-2 text-right">{avg[k]}</td>)}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </section>
  )
}
