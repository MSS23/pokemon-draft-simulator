'use client'

import { useMemo } from 'react'
import { Gauge } from 'lucide-react'
import { formatPokemonName } from '@/utils/pokemon'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { cn } from '@/lib/utils'
import { hasStats, speedBenchmarks, type MatchupMon, type MatchupTeams } from '@/lib/matchup-calc'

/** Both teams in one list, fastest first, with level-50 Speed benchmarks. */
export function MatchupSpeedTiers({ mons, teams }: { mons: MatchupMon[]; teams: MatchupTeams }) {
  const rows = useMemo(
    () =>
      mons
        .filter(hasStats)
        .map(mon => ({ mon, ...speedBenchmarks(mon.stats.spe) }))
        .sort((a, b) => b.mon.stats.spe - a.mon.stats.spe),
    [mons]
  )

  if (rows.length === 0) return null

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Gauge className="h-4 w-4" />
          Speed Tiers
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Level 50, 31 IV. Max+ is 252 EV with a Speed-boosting nature, Max is 252 EV neutral, 0 EV is uninvested neutral.
          No items, abilities or Tailwind.
        </p>
      </CardHeader>
      <CardContent className="p-0 sm:px-6 sm:pb-6">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-semibold border-b border-r border-border">Pokemon</th>
                <th scope="col" className="px-2 py-2 text-left font-semibold border-b border-border">Team</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold border-b border-border">Base</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold border-b border-border">Max+</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold border-b border-border">Max</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold border-b border-border">0 EV</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ mon, max, neutral, uninvested }) => (
                <tr key={mon.pickId} className="border-b border-border last:border-b-0">
                  <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-1.5 text-left font-medium border-r border-border">
                    <span className="flex items-center gap-2">
                      <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className="w-7 h-7 object-contain shrink-0" />
                      <span className="max-w-[7rem] sm:max-w-none truncate">{formatPokemonName(mon.name)}</span>
                    </span>
                  </th>
                  <td className="px-2 py-1.5">
                    <span className={cn('inline-block max-w-[8rem] truncate rounded-full px-2 py-0.5 text-[11px] font-medium align-middle', teams[mon.side].badge)}>
                      {teams[mon.side].name}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums font-semibold">{mon.stats.spe}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{max}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{neutral}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{uninvested}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
