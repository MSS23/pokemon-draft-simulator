'use client'

import { useMemo, useState, memo } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Crown, User, Layers, Grid2x2 } from 'lucide-react'
import { Pokemon, TierDefinition } from '@/types'
import { cn } from '@/lib/utils'
import { formatPokemonName, getPokemonAnimatedUrl, getTypeColor, getTypeTextColor, advancePokemonImage } from '@/utils/pokemon'
import { PokeballIcon } from '@/components/ui/pokeball-icon'
import { getTeamColor, readableTextColor } from '@/utils/team-colors'
import { getPokemonTier, getTierUsage } from '@/lib/tier-utils'
import RosterCardStack from './RosterCardStack'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { useQuery } from '@tanstack/react-query'
import { loadPokemonFormsById } from '@/lib/pokemon-api'

interface TeamRosterProps {
  team: {
    id: string
    name: string
    userName: string
    draftOrder: number
    picks: string[]
    budgetRemaining?: number
    pickCosts?: number[]
    pickTiers?: Array<string | null>
  }
  isCurrentTeam?: boolean
  isUserTeam?: boolean
  showTurnIndicator?: boolean
  maxPokemonPerTeam?: number
  scoringSystem?: 'budget' | 'tiered'
  tierConfig?: { tiers: TierDefinition[] }
}

const TeamRoster = memo(function TeamRoster({
  team,
  isCurrentTeam = false,
  isUserTeam = false,
  showTurnIndicator = true,
  maxPokemonPerTeam = 6,
  scoringSystem,
  tierConfig,
}: TeamRosterProps) {
  const { data: pokemonById } = usePokemonIndexById()
  // Megas and other forms are drafted under their PokeAPI id, which the species index lacks.
  const { data: formsById } = useQuery({
    queryKey: ['pokemon', 'forms-by-id'],
    queryFn: loadPokemonFormsById,
    staleTime: Infinity,
  })
  const teamColor = getTeamColor(team.draftOrder - 1)
  const isTiered = scoringSystem === 'tiered' && tierConfig?.tiers?.length
  const [viewMode, setViewMode] = useState<'grid' | 'cards'>('grid')
  const tierUsage = useMemo(() => getTierUsage(team.pickTiers || []), [team.pickTiers])

  const teamPokemon = useMemo(() => {
    if (!pokemonById || !team.picks.length) return []
    return team.picks
      .map((pickId, i) => {
        const p = pokemonById.get(pickId) ?? formsById?.get(pickId)
        // The index carries no format cost; show what the team actually paid. Unknown is never 0.
        const paid = team.pickCosts?.[i] ?? null
        return p && { ...p, cost: paid ?? 0, paid, tierName: team.pickTiers?.[i] }
      })
      .filter((p): p is Pokemon & { paid: number | null; tierName: string | null | undefined } => !!p)
  }, [pokemonById, formsById, team.picks, team.pickCosts, team.pickTiers])

  return (
    <Card className={cn(
      'w-full transition-all',
      isUserTeam && 'ring-2 ring-primary shadow-md',
      isCurrentTeam && !isUserTeam && 'border-t-2 border-t-yellow-400',
      isCurrentTeam && isUserTeam && 'ring-2 ring-yellow-400 shadow-lg',
      !isCurrentTeam && !isUserTeam && 'shadow-sm'
    )}>
      <CardContent className="p-3 sm:p-4">
        {/* Team header */}
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <PokeballIcon size="sm" color={teamColor.hex} className="flex-shrink-0" />
            {isCurrentTeam && showTurnIndicator && (
              // The span pulses, not the icon: an animated <svg> keeps the main thread busy on every frame.
              <span className="flex-shrink-0 animate-pulse"><Crown className="h-4 w-4 text-yellow-500" /></span>
            )}
            <span className="font-bold text-sm truncate">{team.name}</span>
            {isUserTeam && (
              <Badge variant="secondary" size="sm" className="h-4 flex-shrink-0 text-[10px]">You</Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {/* View toggle — only for user's team with picks */}
            {isUserTeam && teamPokemon.length >= 2 && (
              <button
                onClick={() => setViewMode(v => v === 'grid' ? 'cards' : 'grid')}
                className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                title={viewMode === 'grid' ? 'Card view' : 'Grid view'}
                aria-label={viewMode === 'grid' ? 'Switch to card view' : 'Switch to grid view'}
              >
                {viewMode === 'grid' ? <Layers className="h-3.5 w-3.5" /> : <Grid2x2 className="h-3.5 w-3.5" />}
              </button>
            )}
            {team.budgetRemaining !== undefined && !isTiered && (
              <Badge variant="outline" className="text-[10px] font-mono h-5 px-1.5">
                {team.budgetRemaining}pts
              </Badge>
            )}
          </div>
        </div>

        {/* Player name & pick count */}
        <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
          <span className="flex items-center gap-1 truncate">
            <User className="h-3 w-3" />
            {team.userName}
          </span>
          <span className="font-medium">{team.picks.length}/{maxPokemonPerTeam}</span>
        </div>

        {/* Progress bar */}
        <div className="w-full bg-muted rounded-full h-1.5 mb-3">
          <div
            className="h-1.5 rounded-full transition-all duration-500 ease-out"
            style={{ width: `${(team.picks.length / maxPokemonPerTeam) * 100}%`, backgroundColor: teamColor.hex }}
          />
        </div>

        {isTiered && tierConfig && (
          <div className="mb-3 flex flex-wrap gap-1.5" aria-label="Tier roster limits">
            {tierConfig.tiers.filter(tier => tier.slotsPerTeam > 0).map(tier => {
              const used = tierUsage[tier.name.toUpperCase()] || 0
              const isFull = used >= tier.slotsPerTeam
              return (
                <span
                  key={tier.name}
                  className={cn(
                    'inline-flex min-h-6 items-center rounded-full border px-2 text-[10px] font-semibold',
                    isFull ? 'bg-muted text-muted-foreground' : 'bg-background text-foreground',
                  )}
                  style={{ borderColor: `${tier.color}80` }}
                >
                  {tier.name} {used}/{tier.slotsPerTeam}
                </span>
              )
            })}
          </div>
        )}

        {/* Card stack view */}
        {viewMode === 'cards' && isUserTeam && teamPokemon.length >= 2 ? (
          <RosterCardStack pokemon={teamPokemon} />
        ) : (
          /* Grid view (default) */
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${maxPokemonPerTeam > 8 ? '56px' : '68px'}, 1fr))` }}>
            {teamPokemon.map((pokemon) => {
              const tier = isTiered && tierConfig
                ? tierConfig.tiers.find(item => item.name.toUpperCase() === pokemon.tierName?.toUpperCase()) || (pokemon.paid === null ? null : getPokemonTier(pokemon.paid, tierConfig.tiers))
                : null
              const primaryColor = getTypeColor(pokemon.types[0]?.name || 'normal')
              const secondaryColor = pokemon.types[1] ? getTypeColor(pokemon.types[1].name) : primaryColor
              return (
                <div
                  key={pokemon.id}
                  className="relative group flex flex-col items-center rounded-lg p-1 pt-1.5 transition-all duration-200 hover:scale-105 hover:shadow-md"
                  style={{
                    background: `linear-gradient(135deg, ${primaryColor}18, ${secondaryColor}18)`,
                    border: `1.5px solid ${primaryColor}30`,
                  }}
                  title={tier ? `${formatPokemonName(pokemon.name)} [${tier.name}]` : `${formatPokemonName(pokemon.name)} (${pokemon.paid === null ? 'price unavailable' : `${pokemon.paid}pts`})`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getPokemonAnimatedUrl(pokemon.id, pokemon.name)}
                    alt={formatPokemonName(pokemon.name)}
                    className="w-10 h-10 sm:w-11 sm:h-11 drop-shadow-sm"
                    loading="lazy"
                    onError={(e) => { advancePokemonImage(e.currentTarget, pokemon.id, pokemon.name) }}
                  />
                  {/* Type dots */}
                  <div className="flex items-center gap-0.5 mt-0.5">
                    {pokemon.types.map((t) => (
                      <span
                        key={t.name}
                        className="w-2 h-2 rounded-full shadow-sm"
                        style={{ backgroundColor: getTypeColor(t.name) }}
                        title={t.name}
                      />
                    ))}
                  </div>
                  {/* Name — up to two lines so forms (Mega X / Y) stay readable */}
                  <span className="text-[9px] leading-tight font-medium text-foreground/70 line-clamp-2 break-words w-full text-center mt-0.5">
                    {formatPokemonName(pokemon.name)}
                  </span>
                  {!tier && pokemon.paid === null && (
                    <span className="text-[9px] leading-tight text-muted-foreground text-center">price unavailable</span>
                  )}
                  {tier && (
                    <span
                      className="absolute -top-1 -right-1 text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center shadow-sm"
                      style={{ backgroundColor: tier.color, color: readableTextColor(tier.color) }}
                    >
                      {tier.name}
                    </span>
                  )}
                  {/* Cost badge */}
                  {!tier && pokemon.paid !== null && (
                    <span
                      className="absolute -top-1 -right-1 text-[10px] font-bold px-1 py-0.5 rounded-full shadow-sm leading-none"
                      style={{ backgroundColor: primaryColor, color: getTypeTextColor(pokemon.types[0]?.name || 'normal') }}
                    >
                      {pokemon.paid}
                    </span>
                  )}
                </div>
              )
            })}
            {Array.from({ length: Math.max(0, maxPokemonPerTeam - teamPokemon.length) }).map((_, i) => (
              <div
                key={`empty-${i}`}
                className="flex flex-col items-center justify-center rounded-lg border border-dashed border-muted-foreground/15 p-1 pt-1.5 opacity-30"
                style={{ minHeight: maxPokemonPerTeam > 8 ? '56px' : '68px' }}
              >
                <PokeballIcon size="sm" color={teamColor.hex} />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}, (prevProps, nextProps) => {
  return (
    prevProps.team.id === nextProps.team.id &&
    prevProps.team.picks.length === nextProps.team.picks.length &&
    prevProps.team.picks.join(',') === nextProps.team.picks.join(',') &&
    prevProps.team.budgetRemaining === nextProps.team.budgetRemaining &&
    prevProps.team.pickCosts?.join(',') === nextProps.team.pickCosts?.join(',') &&
    prevProps.team.pickTiers?.join(',') === nextProps.team.pickTiers?.join(',') &&
    prevProps.isCurrentTeam === nextProps.isCurrentTeam &&
    prevProps.isUserTeam === nextProps.isUserTeam
  )
})

export default TeamRoster
