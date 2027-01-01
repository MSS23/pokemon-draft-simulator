'use client'

import type { ReactNode } from 'react'
import { ShieldAlert } from 'lucide-react'
import { CollapsibleBlock, HQCard, HQ_CHIP, SectionHeader, TypeChip, multCellClass } from '@/components/team-hq/ui'
import { maybeText, teamTypeChart, type TypeCell } from '@/lib/prep/type-matchups'
import type { PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { MonLabel, SideTag } from './shared'

const MULT_TEXT: Record<number, string> = { 0: '0', 0.25: '¼', 0.5: '½', 1: '', 2: '2×', 4: '4×' }

/** One defence cell: multiplier text and colour, "*" when one possible ability changes it. */
export function Cell({ cell }: { cell: TypeCell }) {
  const shown = cell.maybe?.mult ?? cell.mult
  const title = cell.maybe
    ? `${MULT_TEXT[cell.mult] || '1×'} by type; ${maybeText(cell, m => MULT_TEXT[m] || '1×')}`
    : undefined
  return (
    <td data-cell className={cn('text-center py-1 px-1 font-semibold tabular-nums border border-border/60', multCellClass(shown))} title={title}>
      {MULT_TEXT[shown] ?? `${shown}×`}{cell.maybe && <span aria-label={`if ${(cell.maybes ?? [cell.maybe]).map(m => m.ability).join(' or ')}`}>*</span>}
    </td>
  )
}

/** "Biggest holes" as type chips with their weak / resist counts. */
function Holes({ holes }: { holes: { type: string; weak: number; resist: number }[] }) {
  return holes.length ? (
    <ul className="flex flex-wrap gap-1.5" aria-label="Biggest holes">
      {holes.map(h => (
        <li key={h.type} data-hole={h.type} className={HQ_CHIP}>
          <TypeChip type={h.type} />
          <span className="tabular-nums">{h.weak} weak / {h.resist} resist</span>
        </li>
      ))}
    </ul>
  ) : <p className="text-xs text-muted-foreground">No big holes (a hole is 3 or more weak, and more weak than resist).</p>
}

/**
 * One team's defence chart with its biggest holes; reused by the Matchup doc.
 * `collapsible`: the chart sits in a CollapsibleBlock, closed below md (the doc does this for your own chart).
 */
export function TeamChart({ title, side, mons, collapsible = false }: { title: string; side: 'you' | 'them'; mons: PrepMon[]; collapsible?: boolean }) {
  const typed = mons.filter(m => m.types.length)
  const { rows, holes } = teamTypeChart(typed)
  const heading: ReactNode = <span className="inline-flex flex-wrap items-center gap-2">{title} <SideTag side={side} /></span>
  const body = (
    <div className="space-y-3">
      <Holes holes={holes} />
      {/* relative: clips the absolute sr-only labels so they never widen the page. */}
      <div tabIndex={0} role="region" aria-label={`${title} type chart`} className="relative min-w-0 max-w-full overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 w-[5.5rem] min-w-[5.5rem] max-w-[5.5rem] bg-card px-1 py-2 text-left text-xs font-semibold text-muted-foreground">Attack</th>
              <th scope="col" className="sticky left-[5.5rem] z-10 w-11 min-w-11 max-w-11 bg-card px-0.5 text-right text-xs font-semibold text-muted-foreground">Weak</th>
              <th scope="col" className="sticky left-[8.25rem] z-10 w-12 min-w-12 max-w-12 bg-card px-1 text-right text-xs font-semibold text-muted-foreground border-r">Resist</th>
              {typed.map(m => (
                <th key={m.pickId} scope="col" className="px-1 py-1" title={formatPokemonName(m.name)}>
                  <MonLabel mon={m} className="flex-col gap-0 text-[10px] font-normal max-w-[4.5rem] mx-auto" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.type} data-type={r.type} className={cn(r.hole && 'outline outline-2 -outline-offset-2 outline-red-500')}>
                <th scope="row" className="sticky left-0 z-10 w-[5.5rem] min-w-[5.5rem] max-w-[5.5rem] bg-card px-1 py-1 text-left">
                  <TypeChip type={r.type} className="w-20 text-center" />
                </th>
                <td className={cn('sticky left-[5.5rem] z-10 w-11 min-w-11 max-w-11 bg-card px-1 text-right tabular-nums font-semibold', r.weak >= 3 && 'text-red-700 dark:text-red-400')}>{r.weak}</td>
                <td className="sticky left-[8.25rem] z-10 w-12 min-w-12 max-w-12 bg-card px-1 text-right tabular-nums border-r">{r.resist}</td>
                {r.cells.map((c, i) => <Cell key={typed[i].pickId} cell={c} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {typed.length < mons.length && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Left out, types unknown: {mons.filter(m => !m.types.length).map(m => formatPokemonName(m.name)).join(', ')}
        </p>
      )}
    </div>
  )
  return (
    <HQCard data-team-chart={side} aria-label={`${title} chart`}>
      {collapsible ? (
        <CollapsibleBlock
          title={heading}
          icon={ShieldAlert}
          defaultOpenDesktop
          headingLevel="h4"
          summary={holes.length ? `Biggest holes: ${holes.map(h => h.type).join(', ')}` : 'No big holes'}
        >
          {body}
        </CollapsibleBlock>
      ) : (
        <div className="space-y-3">
          <SectionHeader icon={ShieldAlert} title={heading} as="h4" hint={`${typed.length} Pokémon, by attacking type`} />
          {body}
        </div>
      )}
    </HQCard>
  )
}

/** Note under every type chart: what a starred cell means. */
export const STAR_NOTE = '* One of the Pokémon’s possible abilities changes this matchup (hover for which). Starred cells show the multiplier with that ability but are counted by type only.'

/** View 2: type charts for both teams, the opponent first; side by side at xl. */
export function PrepTypesTab({ mine, theirs }: { mine: PrepMon[]; theirs: PrepMon[] }) {
  return (
    <div className="space-y-4">
      <SectionHeader icon={ShieldAlert} as="h3" title="Type weaknesses" hint={STAR_NOTE} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
        <TeamChart title="Their weaknesses" side="them" mons={theirs} />
        <TeamChart title="Your weaknesses" side="you" mons={mine} />
      </div>
    </div>
  )
}
