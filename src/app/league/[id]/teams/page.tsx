'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { LeagueNav } from '@/components/league/LeagueNav'
import { TeamIcon } from '@/components/league/TeamIcon'
import { cn } from '@/lib/utils'
import { SlantedTypePanel } from '@/components/pokemon/SlantedTypePanel'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { useViewerId } from '@/hooks/useViewerId'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { LeagueService } from '@/lib/league-service'
import { rankStandings, readStandingsTiebreak, seasonRecord } from '@/lib/league-standings'
import { supabase } from '@/lib/supabase'
import { getTeamColor } from '@/utils/team-colors'

async function loadTeams(leagueId: string) {
  if (!supabase) throw new Error('Supabase not available')
  const league = await LeagueService.getLeague(leagueId)
  if (!league) return null
  const [standings, results, picks] = await Promise.all([
    LeagueService.getStandings(leagueId),
    LeagueService.getStandingsMatchData(leagueId),
    supabase.from('picks').select('id, team_id, pokemon_id, pokemon_name').in('team_id', league.teams.map(t => t.id)).order('pick_order'),
  ])
  if (picks.error) throw picks.error
  const ranked = rankStandings(standings, results.matches, readStandingsTiebreak(league.settings), results.games)
  // Table order; a team without a standings row yet keeps its draft order at the end.
  const teams = league.teams.map((team, index) => {
    const at = ranked.findIndex(r => r.row.teamId === team.id)
    return { team, index, place: at < 0 ? null : at + 1, row: ranked[at]?.row, picks: picks.data.filter(p => p.team_id === team.id) }
  }).sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity) || a.index - b.index)
  return { league, teams }
}

/** Every team of the league at a glance: place, record and drafted roster. */
export default function LeagueTeamsPage() {
  const leagueId = useParams().id as string
  const viewerId = useViewerId()
  const { data, isPending, isError, refetch } = useQuery({ queryKey: ['league-teams', leagueId], queryFn: () => loadTeams(leagueId) })
  const { data: pokemonById } = usePokemonIndexById()

  if (isPending) return <LoadingScreen title="Loading teams..." description="Fetching every roster." />
  if (isError || !data) {
    return (
      <div className="page-reading text-center">
        <p className="text-sm text-muted-foreground">{isError ? 'Could not load the teams.' : 'League not found.'}</p>
        {isError && <Button variant="outline" className="mt-3 min-h-11" onClick={() => void refetch()}>Try again</Button>}
      </div>
    )
  }
  const { league, teams } = data
  const myTeamId = league.teams.find(t => !!viewerId && t.ownerId === viewerId)?.id

  return (
    <div className="min-h-screen bg-background">
      <LeagueNav settings={league.settings} leagueName={league.name} currentWeek={league.currentWeek} totalWeeks={league.totalWeeks}
        teamCount={league.teams.length} myTeamId={myTeamId} />
      <div className="page-wide">
        <h2 className="section-heading mb-3">Teams</h2>
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {teams.map(({ team, index, place, row, picks }) => (
            <li key={team.id}>
              <Link href={`/league/${leagueId}/team/${team.id}`}
                className="block h-full rounded-xl border border-l-4 bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ borderLeftColor: getTeamColor(index).hex }}>
                <span className="flex items-center gap-3">
                  <TeamIcon teamName={team.name} teamIndex={index} size="lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-display font-bold leading-tight">{team.name}{team.id === myTeamId && <span className="font-sans text-sm font-medium text-muted-foreground"> (you)</span>}</span>
                    <span className="block text-sm text-muted-foreground tabular-nums">
                      {[place && `#${place}`, row && seasonRecord(row), team.coachDisplayName].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </span>
                {picks.length > 0 ? (
                  <span role="list" aria-label={`${team.name} roster`} className={cn('mt-3 grid gap-1', picks.length === 6 ? 'grid-cols-6' : 'grid-cols-5')}>
                    {picks.map(p => (
                      <span role="listitem" key={p.id} className="overflow-hidden rounded-lg">
                        <SlantedTypePanel compact pokemonId={p.pokemon_id} pokemonName={p.pokemon_name} types={pokemonById?.get(p.pokemon_id)?.types.map(t => t.name)} />
                      </span>
                    ))}
                  </span>
                ) : <span className="mt-3 block text-sm text-muted-foreground">No Pokémon drafted yet.</span>}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
