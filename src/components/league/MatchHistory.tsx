'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { MatchupDetails } from '@/components/league/MatchupDetails'
import { useNearScreen } from '@/hooks/useNearScreen'
import { LeagueStatsService } from '@/lib/league-stats-service'
import { cn } from '@/lib/utils'
import type { Match, Team } from '@/types'

const RESULT = { W: ['Won', 'bg-green-700 text-white'], L: ['Lost', 'bg-red-700 text-white'], D: ['Drew', 'bg-muted text-foreground'] } as const

/** What happened before this match: head-to-head, the last meeting and both teams' last five results. A recap looks back from its own week, not from today. */
export function MatchHistory({ match }: { match: Match & { homeTeam: Team; awayTeam: Team } }) {
  const { homeTeam, awayTeam } = match
  const beforeWeek = match.status === 'completed' ? match.weekNumber : undefined
  const [ref, near] = useNearScreen<HTMLElement>()
  const { data, isPending, isError, refetch } = useQuery({
    enabled: near,
    staleTime: 0, // other matches end meanwhile
    queryKey: ['match-history', match.id, match.status],
    queryFn: async () => {
      const [h2h, home, away] = await Promise.all([
        LeagueStatsService.getHeadToHeadRecord(homeTeam.id, awayTeam.id, beforeWeek, [homeTeam.name, awayTeam.name]),
        LeagueStatsService.getTeamForm(homeTeam.id, beforeWeek, homeTeam.name),
        LeagueStatsService.getTeamForm(awayTeam.id, beforeWeek, awayTeam.name),
      ])
      return { h2h, forms: [{ team: homeTeam, form: home }, { team: awayTeam, form: away }] }
    },
  })
  const h2h = data?.h2h
  const meetings = h2h?.matches ?? []
  const last = meetings.at(-1)

  return (
    <section ref={ref} aria-labelledby="match-history" className="rounded-xl border bg-card p-4">
      <h2 id="match-history" className="section-heading">Head-to-head and form</h2>
      {beforeWeek !== undefined && <p className="text-sm text-muted-foreground">Before Week {beforeWeek}.</p>}
      {isPending ? <p className="mt-2 text-sm text-muted-foreground">Loading past results…</p>
        : isError || !data ? (
          <p role="alert" className="mt-2 text-sm">Past results could not be loaded. <Button variant="outline" size="sm" className="ml-2 min-h-11" onClick={() => void refetch()}>Try again</Button></p>
        ) : <>
          <div className="mt-3 grid gap-4 md:grid-cols-3">
            <div data-h2h className="min-w-0">
              <h3 className="text-sm font-medium text-muted-foreground">Head-to-head</h3>
              {h2h && h2h.totalMatches > 0 ? <>
                <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">{h2h.wins} – {h2h.losses}{h2h.draws > 0 && <span className="font-sans text-sm font-medium text-muted-foreground"> · {h2h.draws} drawn</span>}</p>
                <p className="break-words text-sm">{homeTeam.name} – {awayTeam.name}</p>
              </> : <p className="mt-1 text-sm">First meeting.</p>}
            </div>
            <div data-last-meeting className="min-w-0">
              <h3 className="text-sm font-medium text-muted-foreground">Last meeting</h3>
              {last ? <>
                <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">{last.homeScore} – {last.awayScore}</p>
                <p className="break-words text-sm">{last.homeTeam} – {last.awayTeam}</p>
                <Link href={`/league/${match.leagueId}/matchup/${last.matchId}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">
                  Week {last.weekNumber} · {last.winner === 'draw' ? 'Draw' : `${last.winner === 'team_a' ? homeTeam.name : awayTeam.name} won`} ›
                </Link>
              </> : <p className="mt-1 text-sm">They have not met before.</p>}
            </div>
            <div data-form className="min-w-0">
              <h3 className="text-sm font-medium text-muted-foreground">Last five, latest on the right</h3>
              <ul className="mt-1 space-y-2">
                {data.forms.map(({ team, form }) => (
                  <li key={team.id}>
                    <p className="break-words text-sm">{team.name}</p>
                    {form?.form.length ? (
                      <ol className="mt-0.5 flex gap-1" aria-label={`${team.name} form`}>
                        {form.form.map((result, i) => (
                          <li key={i} className={cn('grid size-6 place-items-center rounded text-xs font-bold', RESULT[result][1])}>
                            <span aria-hidden>{result}</span><span className="sr-only">{RESULT[result][0]}</span>
                          </li>
                        ))}
                      </ol>
                    ) : <p className="text-sm text-muted-foreground">No results yet.</p>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {(meetings.length > 1 || data.forms.some(f => f.form?.form.length)) && (
            <div className="mt-4">
              <MatchupDetails title="More numbers">
                <div className="space-y-3 px-4 pb-4 text-sm">
                  {data.forms.map(({ team, form }) => !!form?.form.length && (
                    <p key={team.id} className="break-words tabular-nums">
                      <span className="font-semibold">{team.name}</span>, last {form.form.length}: {form.last5Wins}-{form.last5Losses}-{form.last5Draws}, KOs {form.last5PointsFor} for and {form.last5PointsAgainst} against, streak {form.streak.displayText}
                    </p>
                  ))}
                  {h2h && h2h.totalMatches > 0 && (
                    <p className="tabular-nums">KOs per meeting: {homeTeam.name} {h2h.avgPointsFor.toFixed(1)}, {awayTeam.name} {h2h.avgPointsAgainst.toFixed(1)}</p>
                  )}
                  {meetings.length > 1 && (
                    <ul aria-label="All meetings" className="divide-y">
                      {meetings.map(m => <li key={m.matchId} className="break-words py-2 tabular-nums">Week {m.weekNumber}: {m.homeTeam} {m.homeScore} – {m.awayScore} {m.awayTeam}</li>)}
                    </ul>
                  )}
                </div>
              </MatchupDetails>
            </div>
          )}
        </>}
    </section>
  )
}
