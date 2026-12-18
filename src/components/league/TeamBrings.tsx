'use client'

import { useEffect, useState } from 'react'
import { LeagueIcon } from '@/components/ui/LeagueIcon'
import { formatPokemonName } from '@/utils/pokemon'
import { supabase } from '@/lib/supabase'
import { mergeSeriesTotals } from '@/lib/season-baseline'
import type { Game } from '@/components/prep/GameNotebook'

export type Fixture = { matchId: string; opponentId: string; weekNumber: number; opponentName: string }
type Mon = { id: string; pokemonName: string; pokemonId: string }
type Bring = Mon & { role?: string }
type Entry = { label: string; mons: Bring[]; source: string }

function notes(key: string, side: 'mine' | 'theirs', picks: Mon[]): Entry[] {
  try {
    const book = JSON.parse(localStorage.getItem(key) || 'null')
    if (!book) return []
    const games: Game[] = book.games
    const end = book.format === 1 ? 1 : games[0].result && games[0].result === games[1]?.result ? 2 : 3
    return games.slice(0, end).flatMap((g, index) => {
      const mons = picks.flatMap(p => {
        const role = g[side]?.[p.id]?.role
        return role === 'lead' || role === 'back' ? [{ ...p, role: role === 'lead' ? 'Lead' : 'Backup' }] : []
      }).sort((a,b) => b.role.localeCompare(a.role))
      return mons.length ? [{ label: 'Game ' + (index + 1), mons, source: 'Your game notes' }] : []
    })
  } catch { return [] }
}

export function TeamBrings({ fixtures, picks, teamId, leagueId, userId }: {
  fixtures: Fixture[]; picks: Mon[]; teamId: string; leagueId: string; userId?: string | null
}) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [index, select] = useState(0)
  useEffect(() => {
    let active = true
    setEntries(null)
    select(0)
    async function read() {
      if (!supabase || !fixtures.length) return []
      const [league, events] = await Promise.all([
        supabase.from('leagues').select('settings').eq('id', leagueId).maybeSingle(),
        supabase.from('match_pokemon_kos').select('match_id, pick_id, scorer_pick_id, ko_count').in('match_id', fixtures.map(f => f.matchId))
      ])
      return fixtures.flatMap(f => {
        const prefix = 'Week ' + f.weekNumber + ' vs ' + f.opponentName
        const key = 'prep:' + leagueId + ':' + userId + ':games:'
        const local = userId ? [
          ...notes(key + teamId + ':' + f.opponentId + ':' + f.matchId, 'mine', picks),
          ...notes(key + f.opponentId + ':' + teamId + ':' + f.matchId, 'theirs', picks)
        ] : []
        const rows = events.data?.filter(r => r.match_id === f.matchId) ?? []
        const ids = new Set(rows.filter(r => r.ko_count > 0).flatMap(r => [r.pick_id, r.scorer_pick_id]))
        if (!rows.length && !events.error) {
          const kills = new Map<string, number>(), deaths = new Map<string, number>()
          mergeSeriesTotals(league.data?.settings, [f.matchId], new Set(), kills, deaths)
          kills.forEach((n,id) => { if (n || deaths.get(id)) ids.add(id) })
        }
        const mons = picks.filter(p => ids.has(p.id))
        const series = mons.length ? [{ label: prefix, mons, source: 'Confirmed by KOs or faints across the series' }] : []
        return [...series, ...local.map(e => ({ ...e, label: prefix + ' · ' + e.label }))]
      })
    }
    read().then(data => { if (active) setEntries(data) }).catch(() => { if (active) setEntries([]) })
    return () => { active = false }
  }, [fixtures, picks, teamId, leagueId, userId])

  const entry = entries?.[index]
  if (!fixtures.length || !entries) return null
  if (!entry) return <p className="text-sm text-muted-foreground">No confirmed brings available.</p>
  return <section className="rounded-xl border bg-card p-4 space-y-3" aria-label="Pokémon brought">
    <h2 className="font-semibold">Pokémon brought</h2>
    {entries.length > 1 ?
      <select aria-label="Match or game" className="block w-full min-w-0 truncate rounded-md border bg-background px-2 h-11 text-sm" value={index} onChange={e => select(Number(e.target.value))}>
        {entries.map((e,i) => <option key={i} value={i}>{e.label}</option>)}
      </select> : <p className="text-sm">{entry.label}</p>}
    <ul className={'grid gap-x-2 gap-y-3 ' + (entry.mons.length <= 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3 sm:grid-cols-6')}>
      {entry.mons.map(p => <li key={p.id} className="min-w-0 text-center text-[13px] leading-4 font-medium [overflow-wrap:anywhere]">
        <LeagueIcon pokemonId={p.pokemonId} pokemonName={p.pokemonName} className="mx-auto h-12 w-12 object-contain" />
        {formatPokemonName(p.pokemonName)}
        {p.role && <div className="text-muted-foreground">{p.role}</div>}
      </li>)}
    </ul>
    <p className="text-xs text-muted-foreground">{entry.source}</p>
  </section>
}
