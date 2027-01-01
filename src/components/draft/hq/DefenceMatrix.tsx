'use client'

import { useMemo } from 'react'
import { ShieldHalf } from 'lucide-react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName } from '@/utils/pokemon'
import { defenceMatrix, stabTypeCount, type MatrixCell, type MatrixRow } from '@/lib/team-analysis'
import { EmptyState, SectionHeader, StatusPill, TypeChip, abilityLabel } from '@/components/team-hq/ui'

const MULT_LABEL: Record<number, string> = { 0: '0', 0.25: '¼', 0.5: '½', 1: '', 2: '2', 4: '4' }

/** Heat scale for one matrix cell (immune blue, resist green, weak red). */
const multClass = (mult: number) =>
  mult === 0 ? 'bg-blue-100 text-blue-900 dark:bg-blue-900/50 dark:text-blue-200'
  : mult < 0.5 ? 'bg-green-200 text-green-900 dark:bg-green-800/60 dark:text-green-100'
  : mult < 1 ? 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-200'
  : mult > 2 ? 'bg-red-200 text-red-900 dark:bg-red-800/60 dark:text-red-100 font-bold'
  : mult > 1 ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200'
  : ''

const VERDICT: Record<MatrixRow['verdict'], { label: string; tone: 'good' | 'neutral' | 'bad' }> = {
  resist: { label: 'Resist', tone: 'good' },
  ntrl: { label: 'Neutral', tone: 'neutral' },
  weak: { label: 'Weak', tone: 'bad' },
}

const fmt = (mult: number) => MULT_LABEL[mult] ?? String(mult)

function Cell({ cell, name }: { cell: MatrixCell; name: string }) {
  const title = cell.maybe
    ? `${name}: x${fmt(cell.mult) || '1'}, or ${(cell.maybes ?? [cell.maybe]).map(m => `x${fmt(m.mult) || '1'} with ${abilityLabel(m.ability)}`).join(', or ')}`
    : undefined
  return (
    <td className={cn('text-center px-1 min-w-[2.25rem]', multClass(cell.mult))} title={title}>
      {fmt(cell.mult)}
      {cell.maybe && <span aria-label={title}>*</span>}
    </td>
  )
}

/**
 * Defence matrix: attacking types as rows; Weak / Resist / Overall first, then one column per
 * roster member, then the STAB count. Holes (3+ weak) are highlighted. Scrolls sideways inside its box.
 */
export function DefenceMatrix({ roster, abilityOverrides }: { roster: Pokemon[]; abilityOverrides?: Record<string, string> }) {
  const rows = useMemo(() => defenceMatrix(roster, abilityOverrides), [roster, abilityOverrides])
  const stab = useMemo(() => stabTypeCount(roster), [roster])
  const holes = rows.filter(r => r.hole)

  return (
    <section aria-label="Defence matrix" className="min-w-0 space-y-2">
      <SectionHeader
        icon={ShieldHalf}
        title="Defence"
        hint={holes.length > 0
          ? <span className="font-semibold text-red-700 dark:text-red-400">Holes: {holes.map(h => h.type.charAt(0).toUpperCase() + h.type.slice(1)).join(', ')}</span>
          : roster.length > 0 && 'No type hits 3 or more of your team.'}
      />
      {roster.length === 0 ? (
        <EmptyState text="No picks yet." hint="The matrix fills in as you draft." />
      ) : (
        <div tabIndex={0} role="group" aria-label="Matrix table" className="relative min-w-0 max-w-full overflow-x-auto rounded-lg border">
          <table className="w-full text-xs tabular-nums">
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="sticky left-0 z-10 bg-muted text-left font-semibold px-2 py-1">Attack</th>
                <th scope="col" className="font-semibold px-1.5 text-right" title="Members hit super effectively">Weak</th>
                <th scope="col" className="font-semibold px-1.5 text-right" title="Members that resist or are immune">Resist</th>
                <th scope="col" className="font-semibold px-1.5">Overall</th>
                {roster.map(p => (
                  <th key={p.id} scope="col" className="px-1 py-1" aria-label={formatPokemonName(p.name)} title={formatPokemonName(p.name)}>
                    <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="w-7 h-7 object-contain mx-auto" />
                  </th>
                ))}
                <th scope="col" className="font-semibold px-2 text-right" title="Members of this type (STAB)">STAB</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.type} data-hole={r.hole || undefined} className={cn('border-t border-border/60', r.hole && 'bg-red-50 dark:bg-red-950/40')}>
                  <th scope="row" className={cn('sticky left-0 z-10 text-left px-2 py-0.5', r.hole ? 'bg-red-50 dark:bg-red-950' : 'bg-card')}>
                    <TypeChip type={r.type} />
                  </th>
                  <td className={cn('text-right px-1.5', r.weak >= 3 ? 'font-bold text-red-700 dark:text-red-400' : r.weak > 0 && 'text-red-700 dark:text-red-400')}>{r.weak || '–'}</td>
                  <td className={cn('text-right px-1.5', r.resist > 0 && 'text-green-700 dark:text-green-400')}>{r.resist || '–'}</td>
                  <td className="text-center px-1.5"><StatusPill tone={VERDICT[r.verdict].tone} className="text-[10px]">{VERDICT[r.verdict].label}</StatusPill></td>
                  {r.cells.map((c, i) => <Cell key={roster[i].id} cell={c} name={formatPokemonName(roster[i].name)} />)}
                  <td className="text-right px-2">{stab[r.type] || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {roster.length > 0 && <p className="text-xs text-muted-foreground">Blank = neutral. * = depends on which ability it has.</p>}
    </section>
  )
}
