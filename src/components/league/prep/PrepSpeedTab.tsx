'use client'

import { useMemo, useState } from 'react'
import { Gauge } from 'lucide-react'
import { DESKTOP_QUERY, HQCard, SectionHeader, ShowMoreButton } from '@/components/team-hq/ui'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PrepSyncStatus } from '@/components/prep/PrepSyncStatus'
import { usePrepState } from '@/components/prep/usePrepState'
import { speedTiers, type SpeedMon, type SpeedOptions, type SpeedRow } from '@/lib/prep/speed-tiers'
import type { PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { MonLabel, SideTag } from './shared'

export const SPEED_TOGGLES: { key: keyof SpeedOptions; label: string }[] = [
  { key: 'showAll', label: 'Show all benchmarks' },
  { key: 'myTailwind', label: 'My Tailwind' },
  { key: 'theirTailwind', label: 'Their Tailwind' },
  { key: 'trickRoom', label: 'Trick Room' },
]

/** Ladder rows shown before "Show all N": phones / md and up. */
export const LADDER_CAP_MOBILE = 12
export const LADDER_CAP_DESKTOP = 20

export const toSpeedMon = (side: SpeedMon['side']) => (m: PrepMon): SpeedMon => ({
  name: m.name,
  side,
  baseSpe: m.stats!.spe,
  // A pasted set has one ability; otherwise every possible one gets its row.
  abilities: m.set?.ability ? [m.set.ability] : m.abilities,
  invest: m.set ? m.set.evs.spe ?? 0 : undefined,
  nature: m.set?.nature,
  item: m.set?.item,
  fromBuild: m.fromBuild,
})

/** Both teams' speed rows, fastest first (slowest first under Trick Room). */
export function useSpeedRows(mine: PrepMon[], theirs: PrepMon[], opts: SpeedOptions): SpeedRow[] {
  const rules = usePrepRules()
  return useMemo(() => speedTiers(
    [...mine.filter(m => m.stats).map(toSpeedMon('you')), ...theirs.filter(m => m.stats).map(toSpeedMon('them'))],
    rules,
    opts,
  ), [mine, theirs, rules, opts])
}

/** The benchmark toggles (Tailwind, Trick Room...) as one segmented control of on / off buttons. */
export function SpeedToggles({ opts, setOpts, buttonClassName }: {
  opts: SpeedOptions
  setOpts: (fn: (o: SpeedOptions) => SpeedOptions) => void
  buttonClassName?: string
}) {
  return (
    <div role="group" aria-label="Speed benchmarks" className="grid grid-cols-2 gap-0.5 rounded-lg border bg-muted p-0.5 sm:inline-flex sm:flex-wrap">
      {SPEED_TOGGLES.map(t => (
        <button
          key={t.key}
          type="button"
          aria-pressed={!!opts[t.key]}
          onClick={() => setOpts(o => ({ ...o, [t.key]: !o[t.key] }))}
          className={cn(
            'min-h-11 md:min-h-8 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            opts[t.key] ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            buttonClassName,
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** One speed ladder line: speed (tabular, right-aligned), the Pokemon, its benchmark and a Speed bar. Your rows are tinted blue; `tintTheirs` tints theirs rose. */
export function SpeedLadderRow({ row, mon, max, tintTheirs = false }: { row: SpeedRow; mon: PrepMon; max: number; tintTheirs?: boolean }) {
  return (
    <li className={cn(
      'flex items-center gap-3 px-3 py-1.5',
      row.side === 'you' && 'bg-blue-50/60 dark:bg-blue-950/30',
      tintTheirs && row.side === 'them' && 'bg-rose-50/60 dark:bg-rose-950/30',
    )}>
      <span className="w-10 shrink-0 text-right text-base font-bold tabular-nums">{row.speed}</span>
      <div className="min-w-0 flex-1 space-y-1">
        {/* Full names at every width: the benchmark wraps under the name on phones, sits beside it from sm. */}
        <div className="flex min-w-0 flex-col gap-x-2 sm:flex-row sm:items-center">
          <MonLabel mon={mon} size="w-6 h-6" wrap className="flex-1 text-sm font-medium leading-snug" />
          <span data-speed-label className="min-w-0 break-words text-xs text-muted-foreground sm:max-w-[50%] sm:text-right">{row.label}</span>
        </div>
        <span aria-hidden className="block h-1.5 rounded-full bg-muted">
          <span className="block h-1.5 rounded-full bg-amber-500" style={{ width: `${Math.min(100, (row.speed / max) * 100)}%` }} />
        </span>
      </div>
      <SideTag side={row.side} />
    </li>
  )
}

/** The one speed ladder (Matchup doc and Speed tiers tab): 12 rows on phones, 20 from md, then "Show all N". */
export function SpeedLadder({ rows, mine, theirs, tintTheirs = false }: { rows: SpeedRow[]; mine: PrepMon[]; theirs: PrepMon[]; tintTheirs?: boolean }) {
  const desktop = useMediaQuery(DESKTOP_QUERY)
  const [all, setAll] = useState(false)
  const cap = desktop ? LADDER_CAP_DESKTOP : LADDER_CAP_MOBILE
  const bySide = { you: new Map(mine.map(m => [m.name, m])), them: new Map(theirs.map(m => [m.name, m])) }
  const max = Math.max(1, ...rows.map(r => r.speed))
  const shown = all ? rows : rows.slice(0, cap)
  return (
    <div className="space-y-2">
      <ol aria-label="Speed ladder" className="divide-y overflow-hidden rounded-lg border">
        {shown.map((r, i) => (
          <SpeedLadderRow key={`${r.side}-${r.name}-${r.label}-${i}`} row={r} mon={bySide[r.side].get(r.name)!} max={max} tintTheirs={tintTheirs} />
        ))}
      </ol>
      {rows.length > cap && (
        <ShowMoreButton expanded={all} hidden={rows.length - cap} allLabel={`Show all ${rows.length}`} onToggle={() => setAll(a => !a)} />
      )}
    </div>
  )
}

/** View 3: both teams in one speed list. Your pasted sets use their real spread. */
export function PrepSpeedTab({ mine, theirs, storageKey }: { mine: PrepMon[]; theirs: PrepMon[]; storageKey: string | null }) {
  const [opts, setOpts, speedSync] = usePrepState<SpeedOptions>(storageKey && `${storageKey}:speed`, {})
  const rows = useSpeedRows(mine, theirs, opts)
  const { hints } = usePrepRules()
  return (
    <HQCard className="space-y-3">
      <SectionHeader icon={Gauge} as="h3" title="Speed tiers" hint={`${hints.speed}${opts.trickRoom ? ' Trick Room: slowest moves first.' : ''}`} />
      <PrepSyncStatus sync={speedSync} label="Speed settings" />
      <SpeedToggles opts={opts} setOpts={setOpts} />
      <SpeedLadder rows={rows} mine={mine} theirs={theirs} />
    </HQCard>
  )
}
