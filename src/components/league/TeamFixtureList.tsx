'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { TeamFixture } from '@/lib/league-schedule-view'

const OUTCOME_STYLE: Record<Exclude<TeamFixture['outcome'], 'bye'>, string> = {
  W: 'bg-green-600 text-white',
  L: 'bg-red-600 text-white',
  D: 'bg-muted-foreground text-background',
  upcoming: 'border border-border text-muted-foreground',
  cancelled: 'border border-dashed border-border text-muted-foreground',
}

const PHONE_ROWS = 3

/**
 * A team's week-by-week schedule, rendered inside its standings row. Every
 * line links to the matchup document (prep before the match, recap after).
 * Phones start with the latest three, ending at the next match to play.
 */
export function TeamFixtureList({ hrefFor, fixtures, currentWeek }: {
  /** The page a line opens. */
  hrefFor: (fixture: TeamFixture) => string
  fixtures: TeamFixture[]
  currentWeek: number
}) {
  const [showAll, setShowAll] = useState(false)
  if (fixtures.length === 0) {
    return <p className="px-4 py-3 text-xs text-muted-foreground">No matches scheduled for this team yet.</p>
  }
  const next = fixtures.findIndex(f => f.outcome === 'upcoming')
  const end = Math.max(PHONE_ROWS, next < 0 ? fixtures.length : next + 1)
  const hidden = (i: number) => !showAll && (i < end - PHONE_ROWS || i >= end)
  return (
    <>
    <ul className="px-2 py-2 sm:px-4" aria-label="Team schedule">
      {fixtures.map((f, i) => {
        if (f.outcome === 'bye') {
          return (
            <li key={f.matchId} className={`flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground ${hidden(i) ? 'max-sm:hidden' : ''}`}>
              <span className={`w-12 shrink-0 text-xs tabular-nums ${f.weekNumber === currentWeek ? 'font-semibold text-primary' : ''}`}>Wk {f.weekNumber}</span>
              {f.opponentName}
            </li>
          )
        }
        const played = f.outcome === 'W' || f.outcome === 'L' || f.outcome === 'D'
        return (
          <li key={f.matchId} className={hidden(i) ? 'max-sm:hidden' : undefined}>
            <Link
              href={hrefFor(f)}
              className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className={`w-12 shrink-0 text-xs tabular-nums ${f.weekNumber === currentWeek ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                {f.playoffRound ? `PO ${f.playoffRound}` : `Wk ${f.weekNumber}`}
              </span>
              <span className="min-w-0 flex-1 truncate">
                <span className="text-muted-foreground">{f.isHome ? 'vs' : 'at'}</span>{' '}
                <span className="font-medium">{f.opponentName}</span>
              </span>
              {played && (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{f.scoreFor}-{f.scoreAgainst}</span>
              )}
              <span className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-[10px] font-bold ${OUTCOME_STYLE[f.outcome]}`}>
                {played ? f.outcome : f.outcome === 'cancelled' ? 'Cancelled' : 'Upcoming'}
              </span>
              <span className="inline-flex shrink-0 items-center text-xs font-medium text-primary">
                {played ? 'Recap' : f.outcome === 'cancelled' ? 'View' : 'Prep'}
                <ChevronRight className="h-3 w-3" aria-hidden />
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
    {fixtures.length > PHONE_ROWS && (
      <button type="button" aria-expanded={showAll} onClick={() => setShowAll(v => !v)} className="min-h-11 w-full border-t text-sm font-medium text-primary sm:hidden">
        {showAll ? 'Show fewer' : `Show all ${fixtures.length}`}
      </button>
    )}
    </>
  )
}
