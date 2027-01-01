'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { Eyebrow, HQ_SELECT, HQCard, LoadingLine, SectionHeader } from '@/components/team-hq/ui'
import { LeagueService } from '@/lib/league-service'
import { highlightWeeks, weekHighlights, type MatchHighlight, type MatchResult, type MonHighlight } from '@/lib/weekly-highlights'
import type { MvpTeam } from '@/lib/league-mvp'
import type { League, Team } from '@/types'
import { formatPokemonName } from '@/utils/pokemon'
import { leagueMvpQuery } from './league-mvp-query'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const tiedWith = (names: string[]) => names.length === 0 ? null
  : `Tied with ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`

function Tile({ label, children, detail, tied }: { label: string; children: ReactNode; detail: string; tied: string[] }) {
  return (
    <div data-highlight={label} className="min-w-0 rounded-lg border bg-background p-3">
      <Eyebrow as="dt">{label}</Eyebrow>
      <dd className="mt-1 text-sm">
        {children}
        <span className="block break-words text-xs text-muted-foreground tabular-nums">{detail}</span>
        {tied.length > 0 && <span className="block break-words text-xs text-muted-foreground">{tiedWith(tied)}</span>}
      </dd>
    </div>
  )
}

const MonTile = ({ label, unit, value: { mon, count, tied } }: { label: string; unit: string; value: MonHighlight }) => (
  <Tile label={label} detail={`${mon.teamName} · ${plural(count, unit)}`} tied={tied.map(t => `${formatPokemonName(t.name)} (${t.teamName})`)}>
    <span className="flex items-center gap-2 font-semibold">
      <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className="h-10 w-10 shrink-0 object-contain" />
      <span className="min-w-0 break-words">{formatPokemonName(mon.name)}</span>
    </span>
  </Tile>
)

const beat = (r: MatchResult) => `${r.winner} beat ${r.loser}`
const MatchTile = ({ label, leagueId, value }: { label: string; leagueId: string; value: MatchHighlight }) => (
  <Tile label={label} detail={`KOs ${value.winnerKos}-${value.loserKos}`} tied={value.tied.map(beat)}>
    <Link href={`/league/${leagueId}/matchup/${value.matchId}`} className="flex min-h-11 items-center break-words font-semibold hover:underline md:min-h-10"><span className="min-w-0 break-words">{beat(value)}</span></Link>
  </Tile>
)

/** One week of a league in up to four facts; the latest week with a result first. Nothing before the first result, or without rosters. */
export function WeeklyHighlights({ league, played }: {
  league: League & { teams: Team[] }
  /** Teams in the league's matches: one may have left, with its conference deleted. */
  played: MvpTeam[]
}) {
  // In the address, so Back from a match returns to the same week.
  const [chosen, setChosen] = useState(() => Number(new URLSearchParams(window.location.search).get('week')))
  const choose = (week: number) => {
    setChosen(week)
    window.history.replaceState(null, '', `?week=${week}`)
  }
  const reports = useQuery(leagueMvpQuery(league.id))
  // A cross-conference match names a team of the other conference.
  const split = league.leagueType.startsWith('split_conference')
  const sibling = useQuery({ queryKey: ['sibling-conference', league.id], queryFn: () => LeagueService.getSiblingConference(league.id), enabled: split })

  if ((reports.isError && !reports.isFetching) || (sibling.isError && !sibling.isFetching)) return (
    <HQCard role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      <span>The weekly highlights could not load.</span>
      <Button size="sm" variant="outline" className="h-11 md:h-8" onClick={() => { void reports.refetch(); if (split) void sibling.refetch() }}>Try again</Button>
    </HQCard>
  )
  // Never an older result while the reports are read again: it may name a winner that was corrected.
  if (!reports.data || reports.isFetching || (split && sibling.isPending)) return <HQCard className="min-h-[30rem] sm:min-h-72 lg:min-h-48"><LoadingLine text="Loading highlights…" /></HQCard>

  const weeks = highlightWeeks(reports.data.matches)
  if (!weeks.length || !reports.data.picks.size) return null
  const teams = new Map([...played, ...(sibling.data?.teams ?? []), ...league.teams].map(t => [t.id, t]))
  const week = weeks.includes(chosen) ? chosen : weeks[0]
  const koScores = league.leagueType !== 'knockout'
  const { koLeader, mostFaints, biggestWin, closestMatch } = weekHighlights(reports.data, [...teams.values()], week, koScores)

  return (
    <HQCard aria-labelledby="weekly-highlights" className="space-y-3">
      <SectionHeader as="h3" id="weekly-highlights" icon={Sparkles} title={`Week ${week} highlights`} action={weeks.length > 1 && (
        <select aria-label="Highlights week" className={HQ_SELECT} value={week} onChange={e => choose(Number(e.target.value))}>
          {weeks.map(w => <option key={w} value={w}>Week {w}</option>)}
        </select>
      )} />
      {koLeader || mostFaints || biggestWin || closestMatch ? (
        <dl className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
          {koLeader && <MonTile label="KO leader" unit="KO" value={koLeader} />}
          {biggestWin && <MatchTile label="Biggest win" leagueId={league.id} value={biggestWin} />}
          {closestMatch && <MatchTile label="Closest match" leagueId={league.id} value={closestMatch} />}
          {mostFaints && <MonTile label="Fainted most" unit="faint" value={mostFaints} />}
        </dl>
      ) : <p className="text-sm text-muted-foreground">No highlights for Week {week}. They need {koScores ? 'a winner and KO totals, or ' : ''}KOs by Pokémon.</p>}
    </HQCard>
  )
}
