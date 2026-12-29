'use client'

import { useEffect, useState } from 'react'
import { LeagueIcon } from '@/components/ui/LeagueIcon'
import { formatPokemonName } from '@/utils/pokemon'
import { LeagueService } from '@/lib/league-service'
import { keyName, scoutGames } from '@/lib/scouting'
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

/** "Pokémon brought": from each completed match report (its bring list, or who scored or fainted in older reports), then the viewer's own game notes. */
export function TeamBrings({ fixtures, picks, teamId, leagueId, userId }: {
  fixtures: Fixture[]; picks: Mon[]; teamId: string; leagueId: string; userId?: string | null
}) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [index, select] = useState(0)
  const [reportsFailed, setReportsFailed] = useState(false)
  useEffect(() => {
    let active = true
    setEntries(null)
    setReportsFailed(false)
    select(0)
    async function read() {
      if (!fixtures.length) return []
      // The viewer's own notes are in this browser: a failed report read must not hide them.
      const data = await LeagueService.getTeamScoutingData(teamId, fixtures.map(f => f.matchId)).catch(() => null)
      if (active && !data) setReportsFailed(true)
      const games = data ? scoutGames(data.matches, teamId, data.legacy) : []
      const roster = new Map(picks.map(p => [p.id, p]))
      const monFor = (key: string): Mon => roster.get(key) ?? {
        id: key,
        pokemonName: keyName(key, data?.picks ?? new Map()),
        pokemonId: data?.picks.get(key)?.pokemonId ?? '0',
      }
      return fixtures.flatMap(f => {
        const prefix = 'Week ' + f.weekNumber + ' vs ' + f.opponentName
        const key = 'prep:' + leagueId + ':' + userId + ':games:'
        const local = userId ? [
          ...notes(key + teamId + ':' + f.opponentId + ':' + f.matchId, 'mine', picks),
          ...notes(key + f.opponentId + ':' + teamId + ':' + f.matchId, 'theirs', picks)
        ] : []
        const reported = games.filter(g => g.matchId === f.matchId && g.mons.length).map(g => ({
          label: g.gameNumber ? prefix + ' · Game ' + g.gameNumber : prefix,
          mons: g.mons.map(k => ({ ...monFor(k), role: g.leads.includes(k) ? 'Lead' : undefined })),
          source: g.source === 'brought' ? 'Brought, from the match report' : 'Seen scoring or fainting' + (g.gameNumber ? '' : ' across the series'),
        }))
        return [...reported, ...local.map(e => ({ ...e, label: prefix + ' · ' + e.label }))]
      })
    }
    read().then(data => { if (active) setEntries(data) }).catch(() => { if (active) setEntries([]) })
    return () => { active = false }
  }, [fixtures, picks, teamId, leagueId, userId])

  const entry = entries?.[index]
  if (!fixtures.length || !entries) return null
  const warning = reportsFailed && (
    <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
      Match reports could not be loaded{entry ? ', so only your own game notes are shown' : ''}. Reload the page to try again.
    </p>
  )
  if (!entry) return warning || <p className="text-sm text-muted-foreground">No confirmed brings available.</p>
  return <section className="rounded-xl border bg-card p-4 space-y-3" aria-label="Pokémon brought">
    <h2 className="section-heading">Pokémon brought</h2>
    {warning}
    {entries.length > 1 ?
      <select id={'brings-' + teamId} name="brings-game" aria-label="Match or game" className="block w-full min-w-0 truncate rounded-md border bg-background px-2 h-11 text-sm" value={index} onChange={e => select(Number(e.target.value))}>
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
