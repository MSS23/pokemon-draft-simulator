'use client'

import Link from 'next/link'
import { useQueries } from '@tanstack/react-query'
import { MonChip } from '@/components/team-hq/ui'
import { useNearScreen } from '@/hooks/useNearScreen'
import { LeagueService } from '@/lib/league-service'
import { aggregateScouting, keyName, scoutGames, type ScoutMon } from '@/lib/scouting'
import type { Team } from '@/types'

const TOP = 3
const kos = (mon: ScoutMon) => mon.direct + mon.passive
/** The `TOP` highest above zero. */
const top = (mons: ScoutMon[], count: (mon: ScoutMon) => number) =>
  mons.filter(mon => count(mon) > 0).sort((a, b) => count(b) - count(a)).slice(0, TOP)

/** Counts from both teams' completed match reports: who they bring, lead with and score with. Never prep, builds or team sheets. */
export function ScoutingHighlights({ leagueId, teams, beforeWeek, prepHref, myTeamId }: {
  leagueId: string
  teams: Team[]
  /** A recap counts only the weeks before its own, like MatchHistory. */
  beforeWeek?: number
  /** The viewer's prep for this match; null for everyone else, who get the team page. */
  prepHref: string | null
  myTeamId?: string
}) {
  const [ref, near] = useNearScreen<HTMLElement>()
  const results = useQueries({
    queries: teams.map(team => ({
      enabled: near,
      staleTime: 0,
      queryKey: ['scouting-highlights', team.id, beforeWeek],
      queryFn: async () => {
        const { matches, legacy, picks } = await LeagueService.getTeamScoutingData(team.id)
        return { report: aggregateScouting(scoutGames(matches.filter(m => beforeWeek === undefined || m.week_number < beforeWeek), team.id, legacy)), picks }
      },
    })),
  })
  return (
    <section ref={ref} aria-labelledby="scouting-highlights" className="rounded-xl border bg-card p-4">
      <h2 id="scouting-highlights" className="section-heading">Scouting highlights</h2>
      <p className="text-sm text-muted-foreground">Counted from completed match reports{beforeWeek !== undefined && ` before Week ${beforeWeek}`}.</p>
      <div className="mt-3 grid gap-5 md:grid-cols-2">
        {teams.map((team, i) => {
          const { data, isPending } = results[i]
          const rows = !data ? [] : [
            { label: data.report.inferredGames ? 'Seen most' : 'Brought most', mons: top(data.report.mons, m => m.games), count: (m: ScoutMon) => m.games, unit: ['game', 'games'] },
            { label: 'Led most', mons: top(data.report.mons, m => m.leads), count: (m: ScoutMon) => m.leads, unit: ['game', 'games'] },
            { label: 'Most KOs', mons: top(data.report.mons, kos), count: kos, unit: ['KO', 'KOs'] },
          ].filter(row => row.mons.length > 0)
          const prep = prepHref && team.id !== myTeamId
          return (
            <div key={team.id} data-scouting={team.name} className="min-w-0">
              <h3 className="break-words font-semibold">{team.name}</h3>
              {isPending ? <p className="text-sm text-muted-foreground">Loading reports…</p>
                : !data ? <p role="alert" className="text-sm">Match reports could not be loaded. Reload the page to try again.</p>
                : !rows.length ? <p className="text-sm text-muted-foreground">No match reports yet.</p>
                : (
                  <dl className="mt-1 space-y-2">
                    {rows.map(({ label, mons, count, unit }) => (
                      <div key={label}>
                        <dt className="text-sm text-muted-foreground">{label}</dt>
                        <dd className="mt-0.5 flex flex-wrap gap-1.5">
                          {mons.map(mon => <MonChip key={mon.key} id={data.picks.get(mon.key)?.pokemonId ?? null} name={keyName(mon.key, data.picks)} tag={`${count(mon)} ${unit[count(mon) === 1 ? 0 : 1]}`} />)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              <Link href={prep ? prepHref : `/league/${leagueId}/team/${team.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">
                {prep ? 'Full scouting in Prep' : 'Open team page'}<span className="sr-only"> for {team.name}</span><span aria-hidden>&nbsp;›</span>
              </Link>
            </div>
          )
        })}
      </div>
    </section>
  )
}
