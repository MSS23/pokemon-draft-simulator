'use client'

import { memo, useMemo, useState } from 'react'
import Link from 'next/link'
import { Check, Trophy } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { bracketRounds, isFinalSeries, roundLabel } from '@/lib/playoffs'
import type { Match, Participant, Tournament } from '@/lib/tournament-service'
import { cn } from '@/lib/utils'

export interface SeriesScore { participant1: number; participant2: number }

interface Fixture { prep: string; report: string; bestOf: number }

export interface PlayoffBracketProps {
  tournament: Tournament
  title?: string
  /** Commissioner only, on a locked bracket: record a series. */
  onReportResult?: (matchId: string, winnerId: string, score: SeriesScore) => void
  /** Commissioner only, while unlocked: trade two teams' seeds. */
  onSwapSeeds?: (teamA: string, teamB: string) => void
  /** The league match behind a pairing: its pages and series length. Without one there is nothing to report yet. */
  fixtureFor?: (bracketMatchId: string) => Fixture | undefined
  busy?: boolean
  className?: string
}

/** Single-elimination bracket: a tree from md up, one round at a time on phones. */
export const PlayoffBracket = memo(function PlayoffBracket({
  tournament, title = 'Playoffs', onReportResult, onSwapSeeds, fixtureFor, busy = false, className,
}: PlayoffBracketProps) {
  const [chosen, setChosen] = useState<number | null>(null)
  const [swapping, setSwapping] = useState<Participant | null>(null)
  const rounds = useMemo(() => bracketRounds(tournament).filter(r => r.matches.length > 0), [tournament])
  const unlocked = tournament.status === 'setup'

  if (rounds.length === 0) {
    return (
      <Card className={className}>
        <CardContent className="py-8 text-center text-muted-foreground">No playoff bracket generated yet.</CardContent>
      </Card>
    )
  }

  const ready = rounds.findIndex(r => r.matches.some(m => m.status === 'pending' && m.participant1 && m.participant2))
  const active = chosen !== null && rounds[chosen] ? chosen : ready >= 0 ? ready : rounds.length - 1
  const pickSeed = (p: Participant) => {
    if (!swapping) return setSwapping(p)
    setSwapping(null)
    if (swapping.id !== p.id) onSwapSeeds!(swapping.id, p.id)
  }

  return (
    <Card className={className} data-playoff-bracket={tournament.participants.length}>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Trophy className="h-4 w-4 text-yellow-600 dark:text-yellow-400" aria-hidden />
          {title}
          <Badge variant="outline">{unlocked ? 'Seeding, not locked' : tournament.winner ? 'Complete' : 'Locked'}</Badge>
          {tournament.winner && <span className="text-sm font-normal text-muted-foreground">Champion: {tournament.winner.name}</span>}
        </CardTitle>
        {onSwapSeeds && unlocked && (
          <p role="status" className="text-xs text-muted-foreground">
            {swapping ? `Seed ${swapping.seed}, ${swapping.name}, is selected. Choose the team to trade seeds with.` : 'Choose two teams to trade their seeds.'}
          </p>
        )}
      </CardHeader>
      <CardContent>
        <div role="group" aria-label="Playoff round" className="mb-3 flex gap-0.5 rounded-lg border bg-muted p-0.5 md:hidden">
          {rounds.map((r, i) => (
            <button key={r.roundNumber} type="button" aria-pressed={i === active} onClick={() => setChosen(i)}
              className={cn('min-h-11 min-w-0 flex-1 rounded-md px-1 text-xs font-semibold', i === active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')}>
              {roundLabel(r.name)}
            </button>
          ))}
        </div>
        <div className="md:overflow-x-auto">
          <div className="flex md:min-w-max md:gap-8">
            {rounds.map((r, i) => (
              <section key={r.roundNumber} aria-label={roundLabel(r.name)} className={cn('w-full flex-col md:flex md:w-64 md:flex-1', i === active ? 'flex' : 'hidden')}>
                <h3 className="mb-2 hidden text-center text-xs font-semibold uppercase tracking-wider text-muted-foreground md:block">{roundLabel(r.name)}</h3>
                {r.matches.map((m, j) => (
                  <div key={m.id} className="relative flex flex-1 items-center py-1.5">
                    {/* Tree lines: into this pairing, and out towards the next round */}
                    {i > 0 && <span aria-hidden className="absolute right-full top-1/2 hidden w-4 border-t-2 md:block" />}
                    {i < rounds.length - 1 && (
                      <span aria-hidden className={cn('absolute left-full hidden h-1/2 w-4 border-r-2 md:block', j % 2 === 0 ? 'top-1/2 border-t-2' : 'bottom-1/2 border-b-2')} />
                    )}
                    <Pairing match={m} fixture={fixtureFor?.(m.id)} busy={busy} selectedId={swapping?.id}
                      onSeed={onSwapSeeds && unlocked && i === 0 ? pickSeed : undefined}
                      onReport={unlocked ? undefined : onReportResult} />
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  )
})

function Pairing({ match, fixture, busy, selectedId, onSeed, onReport }: {
  match: Match
  fixture?: Fixture
  busy: boolean
  selectedId?: string
  onSeed?: (p: Participant) => void
  onReport?: PlayoffBracketProps['onReportResult']
}) {
  const [open, setOpen] = useState(false)
  const { participant1: a, participant2: b, score } = match
  const done = match.status === 'completed'
  const canReport = onReport && match.status === 'pending' && a && b && fixture
  return (
    <div data-pairing={match.id} className={cn('w-full overflow-hidden rounded-lg border bg-card text-sm', done && 'border-green-600/50')}>
      {([[a, score?.participant1], [b, score?.participant2]] as const).map(([p, games], i) => (
        <Side key={i} p={p} games={games} won={done && !!p && match.winner?.id === p.id} lost={done && match.winner?.id !== p?.id}
          selected={!!p && p.id === selectedId} busy={busy} onSeed={onSeed} />
      ))}
      {fixture && (
        <div className="flex flex-wrap items-center gap-x-4 border-t bg-muted/30 px-3 text-xs font-semibold text-primary">
          {!done && <Link href={fixture.prep} className="inline-flex min-h-11 items-center hover:underline md:min-h-8">Prep</Link>}
          <Link href={fixture.report} className="inline-flex min-h-11 items-center hover:underline md:min-h-8">Match report</Link>
          {canReport && <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className="min-h-11 hover:underline md:min-h-8">Enter score</button>}
        </div>
      )}
      {open && canReport && <ScoreForm match={match} bestOf={fixture.bestOf} busy={busy} onSave={(winner, s) => { setOpen(false); onReport(match.id, winner, s) }} />}
    </div>
  )
}

function Side({ p, games, won, lost, selected, busy, onSeed }: {
  p?: Participant; games?: number; won: boolean; lost: boolean; selected: boolean; busy: boolean; onSeed?: (p: Participant) => void
}) {
  const cls = cn('flex min-h-10 w-full items-center gap-2 border-b px-2 py-1.5 text-left last:border-b-0',
    won && 'bg-green-600/10 font-semibold', lost && 'text-muted-foreground', selected && 'bg-primary/15 ring-2 ring-inset ring-primary')
  const body = (
    <>
      <span className="w-6 shrink-0 text-center text-xs tabular-nums text-muted-foreground">{p?.seed && <><span className="sr-only">Seed </span>{p.seed}</>}</span>
      <span className={cn('line-clamp-2 min-w-0 flex-1 break-words leading-snug', !p && 'text-muted-foreground')}>{p?.name ?? 'TBD'}</span>
      {won && <Check className="h-4 w-4 shrink-0 text-green-700 dark:text-green-400" role="img" aria-label="Winner" />}
      {games !== undefined && <span className="w-5 shrink-0 text-right font-semibold tabular-nums">{games}</span>}
    </>
  )
  return onSeed && p
    ? <button type="button" aria-pressed={selected} disabled={busy} onClick={() => onSeed(p)} className={cn(cls, 'min-h-11 hover:bg-muted')}>{body}</button>
    : <div className={cls}>{body}</div>
}

function ScoreForm({ match, bestOf, busy, onSave }: { match: Match; bestOf: number; busy: boolean; onSave: (winnerId: string, score: SeriesScore) => void }) {
  const [games, setGames] = useState(['', ''])
  const [x, y] = games.map(Number)
  const valid = games.every(g => /^\d$/.test(g)) && isFinalSeries(bestOf, x, y)
  const sides = [match.participant1!, match.participant2!]
  const need = Math.ceil(bestOf / 2)
  return (
    <form className="space-y-2 border-t p-3" onSubmit={e => { e.preventDefault(); if (valid) onSave(sides[x > y ? 0 : 1].id, { participant1: x, participant2: y }) }}>
      <p className="text-xs text-muted-foreground">Best of {bestOf}: the winner has {need} {need === 1 ? 'game' : 'games'}, the other team fewer.</p>
      {sides.map((p, i) => (
        <label key={p.id} htmlFor={`${match.id}-games-${i}`} className="flex items-center justify-between gap-2 text-xs">
          <span className="min-w-0 break-words">Games won by {p.name}</span>
          <input id={`${match.id}-games-${i}`} name={`${match.id}-games-${i}`} type="number" inputMode="numeric" min={0} max={need} required value={games[i]}
            onChange={e => setGames(g => g.map((v, k) => (k === i ? e.target.value : v)))}
            className="h-11 w-16 shrink-0 rounded-md border bg-background px-2 text-center text-base md:h-9 md:text-sm" />
        </label>
      ))}
      <Button type="submit" size="sm" className="h-11 w-full md:h-9" disabled={!valid || busy}>Save result</Button>
    </form>
  )
}
