'use client'

import { Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { tiebreakSteps, type PointsRule, type StandingsTiebreak } from '@/lib/league-standings'

/** "Tiebreakers" button beside the standings title: the order this league's table really uses. */
export function TiebreakersInfo({ tiebreak, points }: { tiebreak: StandingsTiebreak; points?: PointsRule }) {
  const { steps, note } = tiebreakSteps(tiebreak, points)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-md border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground md:min-h-7">
          <Info className="h-3.5 w-3.5" aria-hidden />Tiebreakers
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Tiebreakers" className="w-80 max-w-[calc(100vw-2rem)] space-y-2 p-4 text-sm">
        <h3 className="font-semibold">How this table is ordered</h3>
        <ol className="list-decimal space-y-1 pl-5">{steps.map(s => <li key={s}>{s}</li>)}</ol>
        <p className="text-xs text-muted-foreground">{note} Playoff seeds follow the same order.</p>
      </PopoverContent>
    </Popover>
  )
}
