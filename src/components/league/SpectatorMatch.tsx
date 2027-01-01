'use client'

import { useEffect, useState } from 'react'
import type { Match, Team } from '@/types'
import { LeagueIcon } from '@/components/ui/LeagueIcon'
import { formatPokemonName } from '@/utils/pokemon'
import { bestOf } from '@/lib/playoffs'
import { mergeSeriesTotals } from '@/lib/season-baseline'
import { supabase } from '@/lib/supabase'
import { loadPicksById, scorerKey, victimKey, type DroppedPick } from '@/lib/dropped-picks'

type Seen = { groups: Map<number, Set<string>>; pokemon: DroppedPick[] }
type Fixture = Match & { homeTeam: Team; awayTeam: Team }

function Roster({ picks }: { picks: DroppedPick[] }) {
  return <ul className="space-y-1">
    {picks.map(p => <li key={p.id} className="flex items-center gap-1 sm:gap-3 min-h-10 text-[13px] sm:text-sm font-medium leading-tight [overflow-wrap:anywhere]">
      <LeagueIcon pokemonId={p.pokemon_id} pokemonName={p.pokemon_name} className="size-10 shrink-0 object-contain" />
      {formatPokemonName(p.pokemon_name)}
    </li>)}
    {!picks.length && <li className="text-sm text-muted-foreground">None recorded</li>}
  </ul>
}

/** Who was seen in the games. The page itself shows the result and both full rosters. */
export function SpectatorMatch({ match, settings }: { match: Fixture; settings: unknown }) {
  const [seen, setSeen] = useState<Seen | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    async function read(): Promise<Seen> {
      if (!supabase) throw Error()
      const { data, error } = await supabase.from('match_pokemon_kos').select('*').eq('match_id', match.id)
      if (error) throw error
      const groups = new Map<number, Set<string>>()
      const teamOf = new Map<string, string>()
      for (const row of data ?? []) {
        if (!(row.ko_count > 0)) continue
        const game = row.game_number || 0
        const ids = groups.get(game) ?? new Set<string>()
        for (const [id, team] of [[victimKey(row), row.team_id], [scorerKey(row), row.scorer_team_id]]) {
          if (!id) continue
          ids.add(id)
          if (team) teamOf.set(id, team)
        }
        groups.set(game, ids)
      }
      if (!data?.length) {
        const kills = new Map<string, number>(), deaths = new Map<string, number>()
        mergeSeriesTotals(settings, [match.id], new Set(), kills, deaths)
        const ids = new Set([...kills.keys()].filter(id => kills.get(id) || deaths.get(id)))
        if (ids.size) groups.set(0, ids)
      }
      // By id, not from the rosters: a Pokemon traded or dropped since still played for its team here.
      const found = await loadPicksById(supabase, [...groups.values()].flatMap(ids => [...ids]))
      return { groups, pokemon: [...found.values()].map(p => ({ ...p, team_id: teamOf.get(p.id) ?? p.team_id })) }
    }
    read().then(result => { if (active) setSeen(result) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [match.id, settings])

  const sides = [match.homeTeam, match.awayTeam]
  const complete = match.status === 'completed'
  const groups = seen?.groups ?? new Map<number, Set<string>>()
  if (match.status === 'cancelled' || (!complete && !groups.size && match.status !== 'in_progress')) return null
  return <section>
      <h2 className="section-heading">Pokémon brought</h2>
      {!groups.size && <p className="text-sm text-muted-foreground">{failed ? 'Could not load lineups.' : seen ? 'No lineups recorded.' : 'Loading lineups…'}</p>}
      {[...groups].sort(([a],[b]) => a-b).map(([game, ids]) => <section key={game} className="mt-3">
        <h3 className="text-sm text-muted-foreground">{game ? 'Game ' + game : bestOf(match) === 1 ? 'Game 1' : 'Across the series'} · Confirmed by KOs or faints</h3>
        <div className="grid grid-cols-2 divide-x mt-3">
          {sides.map(team => <div key={team.id} className="first:pr-2 last:pl-2 sm:first:pr-6 sm:last:pl-6">
            <h4 className="text-sm font-semibold mb-2">{team.coachDisplayName || team.name}</h4>
            <Roster picks={(seen?.pokemon ?? []).filter(p => p.team_id === team.id && ids.has(p.id))} />
          </div>)}
        </div>
      </section>)}
  </section>
}
