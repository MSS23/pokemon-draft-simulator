'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { teamTypeChart, type TypeCell } from '@/lib/prep/type-matchups'
import type { PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { MonLabel, SideTag, TypePill } from './shared'

const MULT_TEXT: Record<number, string> = { 0: '0', 0.25: '¼', 0.5: '½', 1: '', 2: '2×', 4: '4×' }

function cellClass(mult: number): string {
  if (mult >= 4) return 'bg-red-500 text-white dark:bg-red-600'
  if (mult >= 2) return 'bg-orange-300 text-orange-950 dark:bg-orange-500/70 dark:text-white'
  if (mult === 0) return 'bg-blue-500 text-white dark:bg-blue-600'
  if (mult <= 0.25) return 'bg-green-500 text-white dark:bg-green-600'
  if (mult < 1) return 'bg-green-200 text-green-950 dark:bg-green-800/70 dark:text-white'
  return ''
}

function Cell({ cell }: { cell: TypeCell }) {
  const shown = cell.maybe?.mult ?? cell.mult
  const title = cell.maybe
    ? `${MULT_TEXT[cell.mult] || '1×'} by type; ${MULT_TEXT[cell.maybe.mult] || '1×'} with ${cell.maybe.ability}`
    : undefined
  return (
    <td className={cn('text-center py-1 px-1 font-semibold tabular-nums border border-border/60', cellClass(shown))} title={title}>
      {MULT_TEXT[shown] ?? `${shown}×`}{cell.maybe && <span aria-label={`if ${cell.maybe.ability}`}>*</span>}
    </td>
  )
}

function TeamChart({ title, side, mons }: { title: string; side: 'you' | 'them'; mons: PrepMon[] }) {
  const typed = mons.filter(m => m.types.length)
  const { rows, holes } = teamTypeChart(typed)
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">{title} <SideTag side={side} /></CardTitle>
        <p className="text-sm">
          <span className="font-semibold">Biggest holes: </span>
          {holes.length
            ? holes.map(h => <TypePill key={h.type} type={h.type} className="mr-1 capitalize">{h.type} {h.weak} weak / {h.resist} resist</TypePill>)
            : <span className="text-muted-foreground">none (a hole is 3 or more weak, and more weak than resist)</span>}
        </p>
      </CardHeader>
      <CardContent className="p-0 sm:px-6 sm:pb-6">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 bg-card px-2 py-2 text-left text-xs font-semibold text-muted-foreground">Attack</th>
                {typed.map(m => (
                  <th key={m.pickId} scope="col" className="px-1 py-1" title={m.name}>
                    <MonLabel mon={m} className="flex-col gap-0 text-[10px] font-normal max-w-[4.5rem] mx-auto" />
                  </th>
                ))}
                <th scope="col" className="px-2 text-xs font-semibold text-muted-foreground">Weak</th>
                <th scope="col" className="px-2 text-xs font-semibold text-muted-foreground">Resist</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.type} className={cn(r.hole && 'outline outline-2 -outline-offset-2 outline-red-500')}>
                  <th scope="row" className="sticky left-0 z-10 bg-card px-2 py-1 text-left">
                    <TypePill type={r.type} className="capitalize w-20 justify-center">{r.type}</TypePill>
                  </th>
                  {r.cells.map((c, i) => <Cell key={typed[i].pickId} cell={c} />)}
                  <td className={cn('text-center tabular-nums font-semibold', r.weak >= 3 && 'text-red-600 dark:text-red-400')}>{r.weak}</td>
                  <td className="text-center tabular-nums">{r.resist}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {typed.length < mons.length && (
          <p className="px-3 pt-2 text-xs text-amber-700 dark:text-amber-400">
            Left out, types unknown: {mons.filter(m => !m.types.length).map(m => m.name).join(', ')}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

/** View 2: type charts for both teams, the opponent first. */
export function PrepTypesTab({ mine, theirs }: { mine: PrepMon[]; theirs: PrepMon[] }) {
  return (
    <div className="space-y-6">
      <p className="text-xs text-muted-foreground">
        * One of the Pokémon&apos;s possible abilities changes this matchup (hover for which). Starred cells show the
        multiplier with that ability but are counted by type only.
      </p>
      <TeamChart title="Their weaknesses" side="them" mons={theirs} />
      <TeamChart title="Your weaknesses" side="you" mons={mine} />
    </div>
  )
}
