'use client'

import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface StandingStat {
  key: string
  /** Short label: the chip label on phones and the column header text. */
  label: string
  value: ReactNode
  /** Colour class (sign colour). */
  className?: string
  title?: string
  /** Shown on phones (line 2). Default true. */
  mobile?: boolean
  /** Shown as a column from sm. Default true. */
  desktop?: boolean
}

const RANK_COLOUR = ['text-yellow-600 dark:text-yellow-400', 'text-muted-foreground', 'text-orange-600 dark:text-orange-400']

/**
 * One league standings row. Below sm: stacked (rank + logo + the full team name, wrapping, never
 * truncated; then the stat chips spread evenly). From sm: one grid row on `gridClass`
 * (rank, team, one column per desktop stat, chevron). Numbers are tabular and right-aligned.
 */
export function StandingsRow({
  rank, name, flag, icon, streak, tieNote, borderClass, gridClass, stats,
  scheduleOpen = false, onOpen, onToggleSchedule, children, isLast = false,
}: {
  /** 1-based. */
  rank: number
  name: string
  flag?: ReactNode
  icon: ReactNode
  streak?: ReactNode
  /** Why this team is above the one below it when they are tied. */
  tieNote?: string | null
  /** Team colour left border ("border-l-…"). */
  borderClass?: string
  /** sm+ grid template ("grid-cols-[2rem_minmax(0,1fr)_…_1.75rem]"). */
  gridClass: string
  stats: StandingStat[]
  scheduleOpen?: boolean
  onOpen: () => void
  /** Omit for a row with no schedule (no chevron, no chevron column). */
  onToggleSchedule?: () => void
  /** The open schedule. */
  children?: ReactNode
  isLast?: boolean
}) {
  const rankCls = cn('text-sm font-bold text-center tabular-nums', RANK_COLOUR[rank - 1] ?? 'text-muted-foreground')
  const mobileStats = stats.filter(s => s.mobile !== false)
  const nameEl = (
    <span data-team-name className="text-sm font-semibold leading-snug break-words">
      {/* The click bubbles to the row, which opens the team for a tap anywhere on it. */}
      <button type="button" className="rounded text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{name}</button>
      {flag && <span className="ml-1.5">{flag}</span>}
    </span>
  )
  const tie = tieNote && (
    <span data-tie-note className="mt-0.5 block w-fit max-w-full break-words rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-snug text-foreground">
      <span className="sr-only">Tiebreaker: </span>{tieNote}
    </span>
  )
  const chevron = onToggleSchedule && (
    <button
      type="button"
      aria-expanded={scheduleOpen}
      aria-label={`${scheduleOpen ? 'Hide' : 'Show'} schedule for ${name}`}
      className="flex h-11 w-11 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(e) => { e.stopPropagation(); onToggleSchedule() }}
    >
      <ChevronDown className={cn('h-4 w-4 transition-transform', scheduleOpen && 'rotate-180')} aria-hidden />
    </button>
  )

  return (
    <div data-standings-row className={isLast ? '' : 'border-b'}>
      <div
        className={cn('px-3 sm:px-4 py-2.5 hover:bg-muted/50 transition-colors cursor-pointer border-l-[3px]', borderClass || 'border-transparent')}
        onClick={onOpen}
      >
        {/* Phones: stacked */}
        <div data-standings-stacked className="sm:hidden space-y-1.5">
          <div className="flex items-center gap-2">
            <span className={cn(rankCls, 'w-6 shrink-0')}>{rank}</span>
            <span className="shrink-0">{icon}</span>
            <span className="min-w-0 flex-1">
              {nameEl}
              {streak && <span className="ml-1.5 inline-block align-middle">{streak}</span>}
              {tie}
            </span>
            {chevron}
          </div>
          <dl className="grid auto-cols-fr grid-flow-col gap-2 pl-8">
            {mobileStats.map(s => (
              <div key={s.key} title={s.title} className="min-w-0 rounded-md bg-muted/60 px-2 py-1 text-right">
                <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{s.label}</dt>
                <dd className={cn('text-sm font-semibold tabular-nums', s.className)}>{s.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* sm and up: one grid row */}
        <div className={cn('hidden sm:grid items-center gap-3', gridClass)}>
          <span className={rankCls}>{rank}</span>
          <div className="flex min-w-0 items-center gap-2.5">
            {icon}
            <div className="min-w-0">
              <div>{nameEl}</div>
              {streak}
              {tie}
            </div>
          </div>
          {stats.filter(s => s.desktop !== false).map(s => (
            <div key={s.key} title={s.title} className={cn('text-right text-sm font-medium tabular-nums', s.className)}>{s.value}</div>
          ))}
          {chevron}
        </div>
      </div>
      {scheduleOpen && children}
    </div>
  )
}
