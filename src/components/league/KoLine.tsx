import { LeagueIcon } from '@/components/ui/LeagueIcon'
import type { MatchKOService } from '@/lib/match-ko-service'
import { formatPokemonName } from '@/utils/pokemon'

export type KOEvent = Awaited<ReturnType<typeof MatchKOService.listMatchKOEvents>>[number]

function Mon({ mon, className = '' }: { mon: KOEvent['scorer']; className?: string }) {
  return <>
    {mon && <LeagueIcon pokemonId={mon.pokemonId} pokemonName={mon.pokemonName} className="h-7 w-7 object-contain shrink-0" />}
    <span className={`font-semibold text-sm truncate ${className}`}>{mon ? formatPokemonName(mon.pokemonName) : 'Dropped Pokémon'}</span>
  </>
}

/**
 * One row of a KO list. Live scoring knows both Pokemon ("A KO'd B"); the match recorder saves totals, a
 * kill tally without a victim ("A: 3 KOs") and faints without a scorer ("B: 1 faint").
 */
export function KoLine({ event, scorerClassName }: { event: KOEvent; scorerClassName?: string }) {
  const { scorer, victim, scorerTeamId, koCount } = event
  const scored = !!(scorer || scorerTeamId)
  const total = (word: string) => <span className="flex-1 whitespace-nowrap text-sm">: {koCount} {word}{koCount === 1 ? '' : 's'}</span>
  if (!victim) return <div className="flex min-w-0 flex-1 items-center"><Mon mon={scorer} className={`ml-2 ${scorerClassName ?? ''}`} />{total('KO')}</div>
  if (!scored) return <div className="flex min-w-0 flex-1 items-center"><Mon mon={victim} className="ml-2" />{total('faint')}</div>
  return <>
    <Mon mon={scorer} className={scorerClassName} />
    <span className="text-xs text-muted-foreground shrink-0">KO&apos;d</span>
    <Mon mon={victim} className="flex-1" />
  </>
}
