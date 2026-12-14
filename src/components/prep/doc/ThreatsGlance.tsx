'use client'

import { AlertTriangle, Crosshair, ShieldAlert, type LucideIcon } from 'lucide-react'
import { MonLabel } from '@/components/league/prep/shared'
import { CollapsibleBlock, HQCard } from '@/components/team-hq/ui'
import { WORRY_MIN, type Hit, type ThreatMap } from '@/lib/prep/matchup-doc'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { HitChips } from './HitChips'

function Side({ title, icon, rows, map, empty, countText }: {
  title: string
  icon: LucideIcon
  rows: PrepMon[]
  map: Map<string, Hit[]>
  empty: string
  countText: (n: number) => string
}) {
  const withHits = rows.filter(m => (map.get(m.pickId) ?? []).length).length
  return (
    <HQCard data-threat-side className="py-1 sm:py-2">
      <CollapsibleBlock title={title} icon={icon} defaultOpenDesktop headingLevel="h4" summary={countText(withHits)}>
        <ul className="divide-y">
          {rows.map(m => (
            <li key={m.pickId} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center">
              <MonLabel mon={m} size="w-6 h-6" className="text-sm font-medium sm:w-36 sm:shrink-0" />
              <HitChips hits={map.get(m.pickId) ?? []} empty={empty} />
            </li>
          ))}
        </ul>
      </CollapsibleBlock>
    </HQCard>
  )
}

/** Who threatens whom, both ways, as lists (never a wide table), with the biggest worries on top. */
export function ThreatsGlance({ mine, theirs, map }: { mine: PrepMon[]; theirs: PrepMon[]; map: ThreatMap }) {
  return (
    <div className="space-y-4">
      <div data-worries className="rounded-xl border border-destructive/50 bg-destructive/10 p-3 sm:p-4">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          Biggest worries (hit by STAB from {WORRY_MIN}+ of theirs)
        </h4>
        {map.worries.length ? (
          <ul className="mt-1 space-y-1 text-sm">
            {map.worries.map(w => <li key={w.mon.pickId}>{formatPokemonName(w.mon.name)}: hit by STAB from <span className="font-semibold tabular-nums">{w.count}</span> of theirs</li>)}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">No Pokémon of yours is hit by STAB from {WORRY_MIN} or more of theirs.</p>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Side
          title="Your Pokémon, and what threatens them"
          icon={ShieldAlert}
          rows={mine}
          map={map.threatenedBy}
          empty="No super-effective threat"
          countText={n => `${n} of ${mine.length} threatened`}
        />
        <Side
          title="Their Pokémon, and what of yours hits them"
          icon={Crosshair}
          rows={theirs}
          map={map.hitBy}
          empty="Nothing of yours hits it super-effectively"
          countText={n => `You hit ${n} of ${theirs.length} super-effectively`}
        />
      </div>
    </div>
  )
}
