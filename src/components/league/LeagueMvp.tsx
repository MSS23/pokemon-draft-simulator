'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Crown, Medal } from 'lucide-react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { Button } from '@/components/ui/button'
import { EmptyState, HQ_SELECT, HQCard, LoadingLine, ShowMoreButton } from '@/components/team-hq/ui'
import { useLeagueRules } from '@/hooks/useLeagueRules'
import { MVP_FILTERS, MVP_SORTS, mvpRows, rankMvp, type MvpFilter, type MvpRow, type MvpSort, type MvpTeam } from '@/lib/league-mvp'
import { LeagueService } from '@/lib/league-service'
import type { StandingsCard } from '@/lib/share-card'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { ShareCard } from './ShareCard'

const SHOWN = 10
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const tone = (n: number) => (n > 0 ? 'text-green-700 dark:text-green-400' : n < 0 ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')

export interface LeagueMvpProps {
  leagueId: string
  draftId: string | null | undefined
  /** Every team whose Pokemon can appear (both conferences: cross-conference matches name the other one's). */
  teams: MvpTeam[]
  /** The standings half of the share card. */
  standings: Omit<StandingsCard, 'kind' | 'leaders'>
}

/** Best performers over the league's completed match reports, and the standings share card. */
export function LeagueMvp({ leagueId, draftId, teams, standings }: LeagueMvpProps) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['league-mvp', leagueId],
    queryFn: () => LeagueService.getLeagueScoutingData(leagueId),
    staleTime: 60_000,
  })
  const { rules } = useLeagueRules(draftId)
  const rows = useMemo(() => (data ? mvpRows(data, teams, rules.teraCaptainDeclarations) : []), [data, teams, rules])

  if (isLoading) return <LoadingLine text="Loading match reports…" />
  if (isError) return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      <span>Match reports could not load.</span>
      <Button size="sm" variant="outline" className="h-11 md:h-8" onClick={() => void refetch()}>Try again</Button>
    </div>
  )
  return <MvpBoard rows={rows} standings={standings} />
}

export function MvpBoard({ rows, standings }: { rows: MvpRow[]; standings: LeagueMvpProps['standings'] }) {
  const [sort, setSort] = useState<MvpSort>('kos')
  const [filter, setFilter] = useState<MvpFilter>('all')
  const [all, setAll] = useState(false)
  const ranked = useMemo(() => rankMvp(rows, sort, filter), [rows, sort, filter])
  const shown = all ? ranked : ranked.slice(0, SHOWN)
  const leaders = useMemo(() => rankMvp(rows, 'kos').filter(r => r.kos > 0).slice(0, 3)
    .map(r => ({ id: r.pokemonId, name: r.name, captain: r.captain, team: r.teamName, kos: r.kos, diff: r.diff })), [rows])

  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <HQCard><EmptyState icon={Medal} text="No match reports yet." hint="Best performers appear once a result with KOs is completed." /></HQCard>
      ) : (
        <HQCard data-mvp className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Show" className="flex gap-0.5 rounded-lg border bg-muted p-0.5">
              {MVP_FILTERS.map(f => (
                <button key={f.value} type="button" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}
                  className={cn('min-h-11 rounded-md px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8',
                    filter === f.value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                  {f.label}
                </button>
              ))}
            </div>
            <label htmlFor="mvp-sort" className="flex items-center gap-2 text-xs text-muted-foreground">Sort by
              <select id="mvp-sort" name="mvp-sort" className={HQ_SELECT} value={sort} onChange={e => setSort(e.target.value as MvpSort)}>
                {MVP_SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>
          {ranked.length === 0 ? (
            <EmptyState icon={Medal} text={filter === 'mega' ? 'No Mega has appeared in a report yet.' : 'No declared Tera Captain has appeared in a report yet.'} />
          ) : (
            <div className="overflow-x-auto">
              <table aria-label="Best performers" className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th scope="col" className="sticky left-0 z-[1] bg-card !shadow-none py-2 pr-2 text-left font-medium">Pokémon</th>
                    <th scope="col" className="px-2 text-right font-medium">KOs</th>
                    <th scope="col" className="px-2 text-right font-medium">Deaths</th>
                    <th scope="col" className="px-2 text-right font-medium">+/-</th>
                    <th scope="col" className="px-2 text-right font-medium">Bring %</th>
                    <th scope="col" className="pl-2 text-right font-medium">Games</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={r.key} data-mvp-row={r.name} className="border-b last:border-b-0">
                      <th scope="row" className="sticky left-0 z-[1] bg-card !shadow-none py-1.5 pr-2 text-left font-normal">
                        <span className="flex w-40 items-center gap-2 sm:w-auto">
                          <span className="w-5 shrink-0 text-center text-xs text-muted-foreground">{i + 1}</span>
                          <PokemonSprite pokemonId={r.pokemonId} pokemonName={r.name} className="h-9 w-9 shrink-0 object-contain" />
                          <span className="min-w-0">
                            <span className="block break-words font-semibold leading-tight">
                              {formatPokemonName(r.name)}
                              {r.captain && <Crown role="img" aria-label="Tera Captain" className="ml-1 inline h-3.5 w-3.5 text-violet-700 dark:text-violet-300" />}
                            </span>
                            <span className="block break-words text-xs text-muted-foreground">{r.teamName}</span>
                          </span>
                        </span>
                      </th>
                      <td className="whitespace-nowrap px-2 text-right font-semibold">{r.kos}{r.passive > 0 && <span className="block text-xs font-normal text-muted-foreground">{r.passive} passive</span>}</td>
                      <td className="px-2 text-right">{r.deaths}</td>
                      <td className={cn('px-2 text-right font-semibold', tone(r.diff))}>{signed(r.diff)}</td>
                      <td className="px-2 text-right">{r.bringPct === null ? <span title="No bring lists in this team's reports">–</span> : `${r.bringPct}%`}</td>
                      <td className="pl-2 text-right">{r.games}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {ranked.length > SHOWN && <ShowMoreButton expanded={all} hidden={ranked.length - SHOWN} onToggle={() => setAll(v => !v)} />}
          <p className="text-xs text-muted-foreground"><span className="sm:hidden">Swipe the table for Bring % and Games. </span>From completed matches. Bring % uses only reports with a bring list; a result without a game report counts as one game.</p>
        </HQCard>
      )}
      <ShareCard card={{ kind: 'standings', ...standings, leaders }} title="Standings card" summary="A picture of the table and the top three, to post anywhere." />
    </div>
  )
}
