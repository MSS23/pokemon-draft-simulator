'use client'

import { useEffect, useState } from 'react'
import type { Match, Pick, Team } from '@/types'
import { LeagueIcon } from '@/components/ui/LeagueIcon'
import { formatPokemonName } from '@/utils/pokemon'
import { reportedSeries } from '@/lib/league-standings'
import { mergeSeriesTotals } from '@/lib/season-baseline'
import { supabase } from '@/lib/supabase'

type Game = { gameNumber: number; winnerTeamId: string | null }
type Event = { game_number: number; scorer_pick_id: string | null; pick_id: string | null; ko_count: number }
type Fixture = Match & { homeTeam: Team; awayTeam: Team }

function Roster({ picks }: { picks: Pick[] }) {
  return <ul className="space-y-1">
    {picks.map(p => <li key={p.id} className="flex items-center gap-1 sm:gap-3 min-h-10 text-[13px] sm:text-sm font-medium leading-tight [overflow-wrap:anywhere]">
      <LeagueIcon pokemonId={p.pokemonId} pokemonName={p.pokemonName} className="size-10 shrink-0 object-contain" />
      {formatPokemonName(p.pokemonName)}
    </li>)}
    {!picks.length && <li className="text-sm text-muted-foreground">None recorded</li>}
  </ul>
}

export function SpectatorMatch({ match, home, away, games, settings }: {
  match: Fixture; home: Pick[]; away: Pick[]; games: Game[]; settings: unknown
}) {
  const [events, setEvents] = useState<Event[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    async function read() {
      if (!supabase) throw Error()
      const { data, error } = await supabase.from('match_pokemon_kos')
        .select('game_number, scorer_pick_id, pick_id, ko_count').eq('match_id', match.id)
      if (error) throw error
      return data ?? []
    }
    read().then(rows => { if (active) setEvents(rows) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [match.id])

  const sides = [{ team: match.homeTeam, picks: home }, { team: match.awayTeam, picks: away }]
  const bestOf = Number(match.battleFormat.match(/(1|3|5)$/)?.[1] || 3)
  const wins = sides.map(s => games.filter(g => g.winnerTeamId === s.team.id).length)
  const complete = match.status === 'completed'
  const result = reportedSeries(match) ?? (wins.some(n => n > bestOf / 2) ? wins :
    complete && bestOf === 1 && match.winnerTeamId ? sides.map(s => Number(s.team.id === match.winnerTeamId)) : null)
  const count = result ? result[0] + result[1] : games.filter(g => g.winnerTeamId).length
  const winner = sides.find(s => s.team.id === match.winnerTeamId)?.team
  const groups = new Map<number, Set<string>>()
  for (const row of events ?? []) {
    if (!(row.ko_count > 0)) continue
    const game = row.game_number || 0
    const ids = groups.get(game) ?? new Set<string>()
    if (row.pick_id) ids.add(row.pick_id)
    if (row.scorer_pick_id) ids.add(row.scorer_pick_id)
    groups.set(game, ids)
  }
  if (events && !events.length) {
    const kills = new Map<string, number>(), deaths = new Map<string, number>()
    mergeSeriesTotals(settings, [match.id], new Set(), kills, deaths)
    const ids = new Set([...kills.keys()].filter(id => kills.get(id) || deaths.get(id)))
    if (ids.size) groups.set(0, ids)
  }
  return <article className="mx-auto max-w-3xl">
    <div className="grid grid-cols-2 divide-x">
      {sides.map(({ team, picks }) => <section key={team.id} className="grid grid-rows-subgrid row-span-2 first:pr-2 last:pl-2 sm:first:pr-6 sm:last:pl-6">
        <header className="border-b pb-3 mb-2">
          <h2 className="font-bold leading-tight sm:text-lg [overflow-wrap:anywhere]">{team.name}</h2>
          {team.coachDisplayName && <p className="text-sm text-muted-foreground mt-1">{team.coachDisplayName}</p>}
        </header>
        <Roster picks={picks} />
      </section>)}
    </div>
    <section aria-label="Result" className="my-5 border-y bg-muted/40 py-4 text-center">
      <p className="text-sm text-muted-foreground">Best of {bestOf}{count > 0 && ' · ' + count + (count === 1 ? ' game' : ' games')}</p>
      {result && <p className="text-3xl font-bold tracking-tight tabular-nums">{result.join(' – ')}</p>}
      <p className="font-semibold">{complete ? winner ? (winner.coachDisplayName || winner.name) + ' won' : 'Match complete' :
        match.status === 'cancelled' ? 'Cancelled' : match.status === 'in_progress' ? 'In progress' : 'Upcoming'}</p>
      {complete && !result && <p className="text-sm text-muted-foreground">Series score unavailable</p>}
    </section>
    {match.status !== 'cancelled' && (complete || groups.size > 0 || match.status === 'in_progress') && <section>
      <h2 className="font-bold text-lg">Pokémon brought</h2>
      {!groups.size && <p className="text-sm text-muted-foreground">{failed ? 'Could not load lineups.' : events ? 'No lineups recorded.' : 'Loading lineups…'}</p>}
      {[...groups].sort(([a],[b]) => a-b).map(([game, ids]) => <section key={game} className="mt-3">
        <h3 className="text-sm text-muted-foreground">{game ? 'Game ' + game : bestOf === 1 ? 'Game 1' : 'Across the series'} · Confirmed by KOs or faints</h3>
        <div className="grid grid-cols-2 divide-x mt-3">
          {sides.map(({ team, picks }) => <div key={team.id} className="first:pr-2 last:pl-2 sm:first:pr-6 sm:last:pl-6">
            <h4 className="text-sm font-semibold mb-2">{team.coachDisplayName || team.name}</h4>
            <Roster picks={picks.filter(p => ids.has(p.id))} />
          </div>)}
        </div>
      </section>)}
    </section>}
  </article>
}
