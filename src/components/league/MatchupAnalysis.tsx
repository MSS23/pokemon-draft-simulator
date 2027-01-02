'use client'

import { useMemo } from 'react'
import dynamic from 'next/dynamic'
import { loadFailed } from '@/components/ui/load-failed'
import { Zap } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MatchupDetails } from '@/components/league/MatchupDetails'
import { MatchupStatTable } from '@/components/league/MatchupStatTable'
import { MatchupTypeChart } from '@/components/league/MatchupTypeChart'
import { usePokemonIndexById } from '@/hooks/usePokemon'
// Type-only here: the two panels below load @smogon/calc in their own chunk.
import type { MatchupMon, MatchupTeams } from '@/lib/matchup-calc'
import type { Pick, Team } from '@/types'
import { TYPE_COLORS } from '@/utils/pokemon'

const MatchupSpeedTiers = dynamic(
  () => import('@/components/league/MatchupSpeedTiers').then(m => m.MatchupSpeedTiers, loadFailed),
  { ssr: false }
)
const MatchupDamageCalc = dynamic(
  () => import('@/components/league/MatchupDamageCalc').then(m => m.MatchupDamageCalc, loadFailed),
  { ssr: false }
)

// All 18 Pokemon types
const ALL_TYPES = [
  'normal', 'fire', 'water', 'electric', 'grass', 'ice',
  'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug',
  'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy',
]

// Type effectiveness chart (attacking type -> defending type -> multiplier)
const TYPE_EFFECTIVENESS: Record<string, Record<string, number>> = {
  normal: { rock: 0.5, ghost: 0, steel: 0.5 },
  fire: { fire: 0.5, water: 0.5, grass: 2, ice: 2, bug: 2, rock: 0.5, dragon: 0.5, steel: 2 },
  water: { fire: 2, water: 0.5, grass: 0.5, ground: 2, rock: 2, dragon: 0.5 },
  electric: { water: 2, electric: 0.5, grass: 0.5, ground: 0, flying: 2, dragon: 0.5 },
  grass: { fire: 0.5, water: 2, grass: 0.5, poison: 0.5, ground: 2, flying: 0.5, bug: 0.5, rock: 2, dragon: 0.5, steel: 0.5 },
  ice: { fire: 0.5, water: 0.5, grass: 2, ice: 0.5, ground: 2, flying: 2, dragon: 2, steel: 0.5 },
  fighting: { normal: 2, ice: 2, poison: 0.5, flying: 0.5, psychic: 0.5, bug: 0.5, rock: 2, ghost: 0, dark: 2, steel: 2, fairy: 0.5 },
  poison: { grass: 2, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0, fairy: 2 },
  ground: { fire: 2, electric: 2, grass: 0.5, poison: 2, flying: 0, bug: 0.5, rock: 2, steel: 2 },
  flying: { electric: 0.5, grass: 2, fighting: 2, bug: 2, rock: 0.5, steel: 0.5 },
  psychic: { fighting: 2, poison: 2, psychic: 0.5, dark: 0, steel: 0.5 },
  bug: { fire: 0.5, grass: 2, fighting: 0.5, poison: 0.5, flying: 0.5, psychic: 2, ghost: 0.5, dark: 2, steel: 0.5, fairy: 0.5 },
  rock: { fire: 2, ice: 2, fighting: 0.5, ground: 0.5, flying: 2, bug: 2, steel: 0.5 },
  ghost: { normal: 0, psychic: 2, ghost: 2, dark: 0.5 },
  dragon: { dragon: 2, steel: 0.5, fairy: 0 },
  dark: { fighting: 0.5, psychic: 2, ghost: 2, dark: 0.5, fairy: 0.5 },
  steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 2, rock: 2, steel: 0.5, fairy: 2 },
  fairy: { fire: 0.5, fighting: 2, poison: 0.5, dragon: 2, dark: 2, steel: 0.5 },
}

function getTypeCoverage(mons: MatchupMon[]): Map<string, number> {
  const coverage = new Map<string, number>()
  for (const mon of mons) {
    for (const atkType of mon.types) {
      const chart = TYPE_EFFECTIVENESS[atkType] || {}
      for (const [defType, mult] of Object.entries(chart)) {
        const existing = coverage.get(defType)
        // Keep the best (highest) multiplier for SE, or worst (lowest) for NVE.
        // NB: a stored 0 (immunity) is falsy — compare against undefined.
        if (mult >= 2) {
          if (existing === undefined || mult > existing) coverage.set(defType, mult)
        } else if (mult < 1 && (existing === undefined || existing < 1)) {
          // Only store NVE/immune if no SE coverage exists for this type
          if (existing === undefined || mult < existing) coverage.set(defType, mult)
        }
      }
    }
  }
  return coverage
}

function formatMultiplier(mult: number): string {
  if (mult === 0) return 'x0'
  if (mult === 0.25) return 'x\u00BC'
  if (mult === 0.5) return 'x\u00BD'
  if (mult === 2) return 'x2'
  if (mult === 4) return 'x4'
  return `x${mult}`
}

function getMultiplierColor(mult: number): string {
  if (mult >= 4) return 'text-green-500 dark:text-green-400 font-bold'
  if (mult >= 2) return 'text-green-600 dark:text-green-400 font-bold'
  if (mult === 0) return 'text-gray-500'
  if (mult <= 0.25) return 'text-red-500 dark:text-red-400'
  if (mult <= 0.5) return 'text-orange-700 dark:text-orange-400'
  return 'text-muted-foreground'
}

interface AnalysisSide { team: Team; picks: Pick[] }

/** Read-only stats, speed, damage and type charts, for viewers who do not play this match: the two coaches have Matchup Prep. */
export function MatchupAnalysis({ home, away }: { home: AnalysisSide; away: AnalysisSide }) {
  const { data: pokemonById } = usePokemonIndexById()
  // Both rosters as one list. The static dex has every species, Mega and form, abilities included.
  const mons = useMemo(() => {
    const toMon = (side: MatchupMon['side']) => (pick: Pick) => {
      const entry = pokemonById?.get(pick.pokemonId)
      const st = entry?.stats
      return {
        pickId: pick.id, pokemonId: pick.pokemonId, name: pick.pokemonName, cost: pick.cost, side,
        types: entry?.types.map(t => t.name) ?? [],
        stats: st ? { hp: st.hp, atk: st.attack, def: st.defense, spa: st.specialAttack, spd: st.specialDefense, spe: st.speed } : null,
        abilities: entry?.abilities ?? [],
      }
    }
    return [...home.picks.map(toMon('home')), ...away.picks.map(toMon('away'))]
  }, [home.picks, away.picks, pokemonById])
  const homeCoverage = useMemo(() => getTypeCoverage(mons.filter(m => m.side === 'home')), [mons])
  const awayCoverage = useMemo(() => getTypeCoverage(mons.filter(m => m.side === 'away')), [mons])
  const teams: MatchupTeams = {
    home: { name: home.team.name, badge: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200' },
    away: { name: away.team.name, badge: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200' },
  }

  return (
    <section className="space-y-2" aria-labelledby="matchup-analysis">
      <h2 id="matchup-analysis" className="section-heading">Matchup analysis</h2>
      <MatchupDetails title="Base stats and speed tiers">
        <MatchupStatTable mons={mons} teams={teams} />
        <MatchupSpeedTiers mons={mons} teams={teams} />
      </MatchupDetails>
      <MatchupDetails title="Damage calculator">
        <MatchupDamageCalc mons={mons} teams={teams} />
      </MatchupDetails>
      <MatchupDetails title="Type matchups and coverage">
        <MatchupTypeChart mons={mons} teams={teams} mySide="home" />
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Zap className="h-4 w-4" />
              Type Coverage
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-[1fr_80px_80px] gap-1 text-sm">
              <div className="font-medium text-muted-foreground text-xs pb-1">Type</div>
              <div className="font-medium text-center text-xs pb-1 truncate">{home.team.name}</div>
              <div className="font-medium text-center text-xs pb-1 truncate">{away.team.name}</div>
              {ALL_TYPES.map(type => (
                <div key={type} className="contents">
                  <div className="flex items-center gap-2 py-0.5">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: TYPE_COLORS[type] }}
                    />
                    <span className="capitalize text-xs">{type}</span>
                  </div>
                  <div className="text-center py-0.5">
                    {homeCoverage.has(type) ? (
                      <span className={`text-xs ${getMultiplierColor(homeCoverage.get(type)!)}`}>
                        {formatMultiplier(homeCoverage.get(type)!)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-xs">-</span>
                    )}
                  </div>
                  <div className="text-center py-0.5">
                    {awayCoverage.has(type) ? (
                      <span className={`text-xs ${getMultiplierColor(awayCoverage.get(type)!)}`}>
                        {formatMultiplier(awayCoverage.get(type)!)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-xs">-</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-between mt-3 pt-3 border-t text-sm">
              <div>
                <span className="font-medium">{home.team.name}:</span>{' '}
                <span className="text-muted-foreground">{[...homeCoverage.values()].filter(m => m >= 2).length}/{ALL_TYPES.length} types SE</span>
              </div>
              <div>
                <span className="font-medium">{away.team.name}:</span>{' '}
                <span className="text-muted-foreground">{[...awayCoverage.values()].filter(m => m >= 2).length}/{ALL_TYPES.length} types SE</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </MatchupDetails>
    </section>
  )
}
