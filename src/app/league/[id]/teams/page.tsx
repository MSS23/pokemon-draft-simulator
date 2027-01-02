'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { LeagueNav } from '@/components/league/LeagueNav'
import { TeamIcon } from '@/components/league/TeamIcon'
import { SlantedRoster } from '@/components/pokemon/SlantedTypePanel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingScreen } from '@/components/ui/loading-states'
import { useViewerId } from '@/hooks/useViewerId'
import { normalizePokemonName } from '@/lib/pokemon-key'
import { LeagueService } from '@/lib/league-service'
import { rankStandings, readStandingsTiebreak, seasonRecord } from '@/lib/league-standings'
import { supabase } from '@/lib/supabase'
import { pickPrice } from '@/lib/trade-rules'
import { formatPokemonName } from '@/utils/pokemon'
import { getTeamColor } from '@/utils/team-colors'

async function loadTeams(leagueId: string) {
  if (!supabase) throw new Error('Supabase not available')
  const leagueRead = LeagueService.getLeague(leagueId)
  const standingsRead = LeagueService.getStandings(leagueId, null)
  // Awaited below; until then a failure must not count as unhandled.
  standingsRead.catch(() => {})
  const league = await leagueRead
  if (!league) return null
  const tiebreak = readStandingsTiebreak(league.settings)
  const [standings, results, picks] = await Promise.all([
    standingsRead,
    // The default order is the saved one; only the other needs the matches.
    tiebreak === 'ko_diff' ? { matches: [], games: [] } : LeagueService.getStandingsMatchData(leagueId),
    supabase.from('picks').select('id, team_id, pokemon_id, pokemon_name, cost, tier_name').in('team_id', league.teams.map(t => t.id)).order('pick_order'),
  ])
  if (picks.error) throw picks.error
  const ranked = rankStandings(standings, results.matches, tiebreak, results.games)
  // Table order; a team without a standings row yet keeps its draft order at the end.
  const teams = league.teams.map((team, index) => {
    const at = ranked.findIndex(r => r.row.teamId === team.id)
    const roster = picks.data.filter(p => p.team_id === team.id)
    return { team, index, place: at < 0 ? null : at + 1, row: ranked[at]?.row, picks: roster, spent: roster.reduce((sum, p) => sum + p.cost, 0) }
  }).sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity) || a.index - b.index)
  // Tiered drafts have no points to show or sort by.
  return { league, teams, hasPoints: picks.data.length > 0 && picks.data.every(p => !p.tier_name) }
}

type Sort = 'standings' | 'draft' | 'points'
const fieldClass = 'h-11 w-full text-base sm:text-sm'

/** Every team of the league with its full roster: sort them, or find who has a Pokemon. */
export default function LeagueTeamsPage() {
  const leagueId = useParams().id as string
  const viewerId = useViewerId()
  // Always stale: a trade, claim or result on another page changes the rosters and the table.
  const { data, isPending, isError, refetch } = useQuery({ queryKey: ['league-teams', leagueId], queryFn: () => loadTeams(leagueId), staleTime: 0 })
  const [sort, setSort] = useState<Sort>('standings')
  const [search, setSearch] = useState('')

  if (isPending) return <LoadingScreen title="Loading teams..." description="Fetching every roster." />
  if (!data) {
    return (
      <div className="page-reading text-center">
        <h1 className="font-sans text-sm tracking-normal text-muted-foreground">{isError ? 'Could not load the teams.' : 'League not found.'}</h1>
        {isError && <Button variant="outline" className="mt-3 min-h-11" onClick={() => void refetch()}>Try again</Button>}
      </div>
    )
  }
  const { league, teams, hasPoints } = data
  const wanted = normalizePokemonName(search)
  const isWanted = (name: string) => [name, formatPokemonName(name)].some(n => normalizePokemonName(n).includes(wanted))
  const shown = teams
    .map(entry => ({ ...entry, found: wanted ? entry.picks.filter(p => isWanted(p.pokemon_name)) : [] }))
    .filter(entry => !wanted || entry.found.length > 0)
    // Stable sorts on table order, so ties keep it.
    .sort((a, b) => sort === 'draft' ? a.team.draftOrder - b.team.draftOrder : sort === 'points' ? b.spent - a.spent : 0)
  const myTeamId = league.teams.find(t => !!viewerId && t.ownerId === viewerId)?.id

  return (
    <div className="min-h-screen bg-background">
      <LeagueNav settings={league.settings} draftId={league.draftId} leagueName={league.name} currentWeek={league.currentWeek} totalWeeks={league.totalWeeks}
        teamCount={league.teams.length} myTeamId={myTeamId} />
      <div className="page-wide">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <h2 className="section-heading sm:mr-auto">Teams</h2>
          <label className="block text-sm font-medium sm:w-64">Find a Pokémon
            <Input type="search" name="find-pokemon" autoComplete="off" placeholder="e.g. Garchomp" className={`${fieldClass} mt-1 bg-card`} value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <label className="block text-sm font-medium sm:w-44">Sort by
            <select name="sort-teams" className={`${fieldClass} mt-1 rounded-md border border-input bg-card px-3`} value={sort} onChange={e => setSort(e.target.value as Sort)}>
              <option value="standings">Standings</option>
              <option value="draft">Draft order</option>
              {hasPoints && <option value="points">Points spent</option>}
            </select>
          </label>
        </div>
        <p role="status" className={wanted ? 'mb-3 text-sm text-muted-foreground' : 'sr-only'}>
          {wanted && (shown.length ? `${shown.length} of ${teams.length} teams ${shown.length === 1 ? 'has' : 'have'} a match.` : `No team has a Pokémon called “${search.trim()}”.`)}
        </p>
        <ul className="space-y-5">
          {shown.map(({ team, index, place, row, picks, spent, found }) => (
            <li key={team.id} data-team-card
              className="relative overflow-hidden rounded-xl border border-l-4 bg-card transition-shadow hover:shadow-md"
              style={{ borderLeftColor: getTeamColor(index).hex }}>
              <div className="flex items-center gap-3 p-3 sm:p-4">
                <TeamIcon teamName={team.name} teamIndex={index} size="lg" />
                <div className="min-w-0 flex-1">
                  <h3 className="break-words font-display text-lg font-extrabold leading-tight tracking-tight sm:text-xl">{team.name}{team.id === myTeamId && <span className="font-sans text-sm font-medium text-muted-foreground"> (you)</span>}</h3>
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {[place && `#${place}`, row && seasonRecord(row), team.coachDisplayName, hasPoints && `${spent} pts spent`].filter(Boolean).join(' · ')}
                  </p>
                  {found.length > 0 && <p className="text-sm font-semibold">Has {found.map(p => formatPokemonName(p.pokemon_name)).join(', ')}</p>}
                </div>
                {/* The link covers the whole card. */}
                <Link href={`/league/${leagueId}/team/${team.id}`}
                  aria-label={team.id === myTeamId ? 'Open my team' : `Scout ${team.name}`}
                  className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-primary after:absolute after:inset-0 after:z-10 after:rounded-xl hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
                  {team.id === myTeamId ? 'Open my team' : 'Scout'}<span aria-hidden>&nbsp;›</span>
                </Link>
              </div>
              {picks.length > 0
                ? <SlantedRoster label={`${team.name} roster`} mons={picks.map(p => ({
                    id: p.id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name, meta: pickPrice({ cost: p.cost, tierName: p.tier_name }),
                    faded: wanted !== '' && !found.includes(p),
                  }))} />
                : <p className="px-4 pb-4 text-sm text-muted-foreground">No Pokémon drafted yet.</p>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
