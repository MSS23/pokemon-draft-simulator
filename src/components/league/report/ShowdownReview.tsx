'use client'

import { AlertTriangle, ArrowLeftRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { HQCard, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { formatPokemonName } from '@/utils/pokemon'
import { gameTally, survivors, type ReportGame, type RosterMon, type TeamSide } from '@/lib/match-report'
import type { KillType } from '@/lib/showdown-replay'

const CHIP: Record<KillType, { label: string; tone: 'good' | 'warn' | 'neutral' }> = {
  direct: { label: 'Direct', tone: 'good' },
  passive: { label: 'Passive', tone: 'warn' },
  none: { label: 'None', tone: 'neutral' },
}

/**
 * Review a parsed replay: score, winner, the KO timeline (tap a chip to cycle
 * Direct / Passive / None) and per-Pokemon K / D. Warnings sit on top.
 */
export function ShowdownReview({ game, names, rosters, bringSize, onCycle, onSwapSides }: {
  game: ReportGame
  names: Record<TeamSide, string>
  rosters: Record<TeamSide, RosterMon[]>
  bringSize: number
  onCycle?: (eventIndex: number) => void
  onSwapSides?: () => void
}) {
  const mon = (key: string) => [...rosters.home, ...rosters.away].find(r => r.pickId === key)
  const label = (key?: string) => (key ? formatPokemonName(mon(key)?.name ?? key.replace(/^species:/, '')) : 'No one')
  const score = survivors(game, bringSize)
  const tally = gameTally(game)
  const turns = [...new Set(game.events.map(e => e.turn ?? 0))]

  return (
    <div className="space-y-3">
      {game.warnings.length > 0 && (
        <div role="alert" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" /> Check before you submit</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-6 text-muted-foreground">
            {game.warnings.map(w => <li key={w}>{w}</li>)}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">Results with warnings wait for the commissioner.</p>
        </div>
      )}

      <HQCard>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs text-muted-foreground">Game {game.gameNumber} · Pokémon left standing</p>
            <p className="text-2xl font-bold tabular-nums">
              {names.home} {score.home}–{score.away} {names.away}
            </p>
            <p className="text-sm">
              {game.winner ? <><span className="font-semibold">{names[game.winner]}</span> won</> : 'Tie or unfinished: pick the winner below'}
            </p>
          </div>
          {onSwapSides && (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={onSwapSides}>
              <ArrowLeftRight className="mr-1.5 h-4 w-4" aria-hidden="true" /> Swap sides
            </Button>
          )}
        </div>
      </HQCard>

      <HQCard>
        <SectionHeader title="KO timeline" hint="Tap a chip to change its credit." />
        {game.events.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No Pokémon fainted.</p>
        ) : (
          <ol className="mt-2 space-y-3">
            {turns.map(turn => (
              <li key={turn}>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{turn ? `Turn ${turn}` : 'End of game'}</p>
                <ul className="mt-1 divide-y">
                  {game.events.map((e, i) => (e.turn ?? 0) !== turn ? null : (
                    <li key={i} className={'flex items-center gap-2 py-1.5 text-sm' + (e.undone ? ' opacity-50 line-through' : '')}>
                      <PokemonSprite pokemonId={mon(e.victim)?.pokemonId ?? '0'} pokemonName={mon(e.victim)?.name ?? e.victim.replace(/^species:/, '')} className="h-8 w-8 shrink-0 object-contain" lazy={false} />
                      <span className="min-w-0 flex-1 break-words">
                        {e.killer ? <><strong>{label(e.killer)}</strong>{e.detail ? ` (${e.detail})` : ''} KO&apos;d </> : null}
                        <strong>{label(e.victim)}</strong>
                        {!e.killer && e.detail ? ` fainted (${e.detail})` : !e.killer ? ' fainted' : ''}
                        <span className="text-muted-foreground"> · {names[e.victimTeam]}</span>
                        {e.undone && <span className="text-muted-foreground"> · revived</span>}
                      </span>
                      {onCycle && e.killer && !e.undone ? (
                        <button type="button" onClick={() => onCycle(i)} className="min-h-11 shrink-0 sm:min-h-0" aria-label={`Credit for ${label(e.victim)}: ${CHIP[e.credit].label}. Change`}>
                          <StatusPill tone={CHIP[e.credit].tone}>{CHIP[e.credit].label}</StatusPill>
                        </button>
                      ) : (
                        <StatusPill tone={CHIP[e.credit].tone}>{CHIP[e.credit].label}</StatusPill>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </HQCard>

      <HQCard>
        <SectionHeader title="Pokémon" hint="K = direct + passive KOs, D = faints." />
        <div className="mt-2 grid gap-4 md:grid-cols-2">
          {(['home', 'away'] as const).map(team => (
            <table key={team} className="w-full text-sm tabular-nums">
              <caption className="pb-1 text-left font-semibold">{names[team]}</caption>
              <thead className="text-xs text-muted-foreground">
                <tr><th className="text-left font-medium">Pokémon</th><th className="w-10 font-medium">K</th><th className="w-10 font-medium">D</th><th className="w-12 font-medium">+/−</th></tr>
              </thead>
              <tbody>
                {game.brought[team].map(key => {
                  const t = tally[team].find(m => m.pickId === key)
                  const k = t?.koCount ?? 0
                  const d = t?.faintedCount ?? 0
                  return (
                    <tr key={key} className="border-t">
                      <td className="py-1">
                        <span className="flex items-center gap-1.5">
                          <PokemonSprite pokemonId={mon(key)?.pokemonId ?? '0'} pokemonName={mon(key)?.name ?? key.replace(/^species:/, '')} className="h-7 w-7 shrink-0 object-contain" lazy={false} />
                          <span className="min-w-0 break-words">{label(key)}</span>
                        </span>
                      </td>
                      <td className="text-center">{k}{t && t.passive > 0 ? <span className="text-xs text-muted-foreground"> ({t.passive}p)</span> : null}</td>
                      <td className="text-center">{d}</td>
                      <td className="text-center">{k - d > 0 ? `+${k - d}` : k - d}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {names.home} {tally.home.reduce((n, m) => n + m.koCount, 0)} KOs · {names.away} {tally.away.reduce((n, m) => n + m.koCount, 0)} KOs · {game.source === 'showdown' ? 'From the replay log' : 'Entered by hand'}
        </p>
      </HQCard>
    </div>
  )
}
