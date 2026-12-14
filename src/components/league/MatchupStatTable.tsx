'use client'

import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Table2 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { cn } from '@/lib/utils'
import { formatPokemonName, getTypeTextColor, TYPE_COLORS } from '@/utils/pokemon'
// Type-only: importing a value from matchup-calc would pull @smogon/calc into the page chunk.
import type { BaseStats, MatchupMon, MatchupTeams } from '@/lib/matchup-calc'

type SortKey = keyof BaseStats | 'bst' | 'cost'

const COLUMNS: { key: SortKey; label: string; title: string }[] = [
  { key: 'hp', label: 'HP', title: 'HP' },
  { key: 'atk', label: 'Atk', title: 'Attack' },
  { key: 'def', label: 'Def', title: 'Defense' },
  { key: 'spa', label: 'SpA', title: 'Special Attack' },
  { key: 'spd', label: 'SpD', title: 'Special Defense' },
  { key: 'spe', label: 'Spe', title: 'Speed' },
  { key: 'bst', label: 'BST', title: 'Base stat total' },
  { key: 'cost', label: 'Cost', title: 'Draft cost' },
]

const bst = (s: BaseStats) => s.hp + s.atk + s.def + s.spa + s.spd + s.spe

function sortValue(mon: MatchupMon, key: SortKey): number | null {
  if (key === 'cost') return mon.cost
  if (!mon.stats) return null
  return key === 'bst' ? bst(mon.stats) : mon.stats[key]
}

/** Both rosters in one base-stat table. Click a column to sort; click again to flip. */
export function MatchupStatTable({ mons, teams }: { mons: MatchupMon[]; teams: MatchupTeams }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null)

  const rows = useMemo(() => {
    if (!sort) return mons
    return [...mons].sort((a, b) => {
      const av = sortValue(a, sort.key)
      const bv = sortValue(b, sort.key)
      // Rows without stats always sink to the bottom.
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
      return sort.desc ? bv - av : av - bv
    })
  }, [mons, sort])

  const toggle = (key: SortKey) =>
    setSort(prev => (prev?.key === key ? { key, desc: !prev.desc } : { key, desc: true }))

  if (mons.length === 0) return null

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Table2 className="h-4 w-4" />
          Matchup Table
        </CardTitle>
        <p className="text-xs text-muted-foreground">Base stats for both teams. Tap a column to sort.</p>
      </CardHeader>
      <CardContent className="p-0 sm:px-6 sm:pb-6">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-semibold border-b border-r border-border">
                  Pokemon
                </th>
                <th scope="col" className="px-2 py-2 text-left font-semibold border-b border-border">Team</th>
                <th scope="col" className="px-2 py-2 text-left font-semibold border-b border-border">Type</th>
                {COLUMNS.map(col => {
                  const active = sort?.key === col.key
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                      className="border-b border-border p-0 text-right font-semibold"
                    >
                      <button
                        type="button"
                        title={`Sort by ${col.title}`}
                        onClick={() => toggle(col.key)}
                        className={cn(
                          'inline-flex w-full items-center justify-end gap-0.5 px-2 py-2 min-h-9 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          active && 'text-foreground'
                        )}
                      >
                        {col.label}
                        {active && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map(mon => (
                <tr key={mon.pickId} className="border-b border-border last:border-b-0">
                  <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-1.5 text-left font-medium border-r border-border">
                    <span className="flex items-center gap-2">
                      <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className="w-8 h-8 object-contain shrink-0" />
                      <span className="max-w-[7rem] sm:max-w-none truncate">{formatPokemonName(mon.name)}</span>
                    </span>
                  </th>
                  <td className="px-2 py-1.5">
                    <span className={cn('inline-block max-w-[8rem] truncate rounded-full px-2 py-0.5 text-[11px] font-medium align-middle', teams[mon.side].badge)}>
                      {teams[mon.side].name}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="flex gap-1">
                      {mon.types.map(t => (
                        <span
                          key={t}
                          className="rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize"
                          style={{ backgroundColor: TYPE_COLORS[t] || '#68A090', color: getTypeTextColor(t) }}
                        >
                          {t}
                        </span>
                      ))}
                    </span>
                  </td>
                  {COLUMNS.map(col => {
                    const value = sortValue(mon, col.key)
                    return (
                      <td
                        key={col.key}
                        className={cn(
                          'px-2 py-1.5 text-right tabular-nums',
                          sort?.key === col.key ? 'font-semibold text-foreground' : 'text-foreground/90',
                          (col.key === 'bst' || col.key === 'cost') && 'font-semibold'
                        )}
                      >
                        {value ?? <span className="text-muted-foreground">-</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
