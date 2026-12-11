'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useStoredState } from '@/hooks/useStoredState'
import { speedTiers, type SpeedMon, type SpeedOptions } from '@/lib/prep/speed-tiers'
import type { PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { MonLabel, SideTag } from './shared'

const TOGGLES: { key: keyof SpeedOptions; label: string }[] = [
  { key: 'showAll', label: 'Show all benchmarks' },
  { key: 'myTailwind', label: 'My Tailwind' },
  { key: 'theirTailwind', label: 'Their Tailwind' },
  { key: 'trickRoom', label: 'Trick Room' },
]

const toSpeedMon = (side: SpeedMon['side']) => (m: PrepMon): SpeedMon => ({
  name: m.name,
  side,
  baseSpe: m.stats!.spe,
  // A pasted set has one ability; otherwise every possible one gets its row.
  abilities: m.set?.ability ? [m.set.ability] : m.abilities,
  sp: m.set ? m.set.evs.spe ?? 0 : undefined,
  nature: m.set?.nature,
  item: m.set?.item,
})

/** View 3: both teams in one speed list. Your pasted sets use their real spread. */
export function PrepSpeedTab({ mine, theirs, storageKey }: { mine: PrepMon[]; theirs: PrepMon[]; storageKey: string | null }) {
  const [opts, setOpts] = useStoredState<SpeedOptions>(storageKey && `${storageKey}:speed`, {})
  const bySide = { you: new Map(mine.map(m => [m.name, m])), them: new Map(theirs.map(m => [m.name, m])) }
  const rows = speedTiers(
    [...mine.filter(m => m.stats).map(toSpeedMon('you')), ...theirs.filter(m => m.stats).map(toSpeedMon('them'))],
    opts,
  )

  return (
    <Card>
      <CardHeader className="pb-3 space-y-3">
        <CardTitle className="text-base">Speed tiers</CardTitle>
        <div className="flex flex-wrap gap-2">
          {TOGGLES.map(t => (
            <button
              key={t.key}
              type="button"
              aria-pressed={!!opts[t.key]}
              onClick={() => setOpts(o => ({ ...o, [t.key]: !o[t.key] }))}
              className={cn(
                'rounded-full border px-3 py-1 text-sm font-medium transition-colors',
                opts[t.key] ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Level 50. Their Pokémon show Max+ (32 SP, +Spe nature) and Max neutral (32 SP). Your Pokémon use the pasted
          spread, or the same benchmarks when you have not pasted a set.{opts.trickRoom ? ' Trick Room: slowest moves first.' : ''}
        </p>
      </CardHeader>
      <CardContent className="p-0 sm:px-6 sm:pb-6">
        <ol className="divide-y">
          {rows.map((r, i) => {
            const mon = bySide[r.side].get(r.name)!
            return (
              <li key={`${r.side}-${r.name}-${r.label}-${i}`} className={cn('flex items-center gap-3 px-3 py-1.5', r.side === 'you' && 'bg-blue-50/60 dark:bg-blue-950/30')}>
                <span className="w-16 text-right text-2xl font-bold tabular-nums">{r.speed}</span>
                <MonLabel mon={mon} className="flex-1 font-medium" />
                <span className="text-xs text-muted-foreground text-right">{r.label}</span>
                <SideTag side={r.side} />
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}
