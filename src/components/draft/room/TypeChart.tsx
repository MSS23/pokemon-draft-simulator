'use client'

import { useMemo, useState } from 'react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { getTypeColor, getTypeTextColor } from '@/utils/pokemon'
import { teamTypeChart, type RoomTeam } from './room-logic'

interface TypeChartProps {
  teams: RoomTeam[]
  pokemonById: Map<string, Pokemon>
  defaultTeamId?: string | null
  className?: string
}

/** Defensive type chart for any team: how many members are weak / resist / immune per attacking type. */
export function TypeChart({ teams, pokemonById, defaultTeamId, className }: TypeChartProps) {
  const [teamId, setTeamId] = useState<string>(defaultTeamId ?? teams[0]?.id ?? '')
  const team = teams.find(t => t.id === teamId) ?? teams[0]
  const roster = useMemo(
    () => (team?.picks ?? []).map(id => pokemonById.get(id)).filter((p): p is Pokemon => !!p),
    [team, pokemonById]
  )
  const rows = useMemo(() => teamTypeChart(roster), [roster])
  if (!team) return null

  return (
    <section aria-label="Type chart" className={cn('rounded-lg border bg-card p-3', className)}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Type chart</h3>
        <label className="sr-only" htmlFor="type-chart-team">Team</label>
        <select
          id="type-chart-team"
          value={team.id}
          onChange={e => setTeamId(e.target.value)}
          className="h-11 md:h-8 rounded-md border bg-background px-2 text-sm max-w-[60%]"
        >
          {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      {roster.length === 0 ? (
        <p className="text-sm text-muted-foreground">No picks yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="text-left font-semibold py-1">Attack</th>
                <th scope="col" className="font-semibold">Weak</th>
                <th scope="col" className="font-semibold">Resist</th>
                <th scope="col" className="font-semibold">Immune</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.type} className="border-t border-border/60">
                  <th scope="row" className="py-0.5 text-left">
                    <span className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase" style={{ background: getTypeColor(r.type), color: getTypeTextColor(r.type) }}>
                      {r.type}
                    </span>
                  </th>
                  <td className={cn('text-center', r.weak >= 3 ? 'text-red-600 dark:text-red-400 font-bold' : r.weak > 0 && 'text-red-600/80 dark:text-red-400/80')}>{r.weak || '–'}</td>
                  <td className={cn('text-center', r.resist > 0 && 'text-green-700 dark:text-green-400')}>{r.resist || '–'}</td>
                  <td className={cn('text-center', r.immune > 0 && 'text-blue-700 dark:text-blue-400 font-semibold')}>{r.immune || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
