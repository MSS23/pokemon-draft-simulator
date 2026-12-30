'use client'

import { useId, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { HQCard, SectionHeader } from '@/components/team-hq/ui'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import {
  gameTally, otherTeam, quickStep, setCredit, survivors, tapMatrix, toggleRevival,
  type ReportGame, type RosterMon, type TeamSide,
} from '@/lib/match-report'

const SIDES: TeamSide[] = ['home', 'away']

/**
 * Switch / VOD game entry: bring selector, a tap-to-assign KO matrix per side
 * (tap a cell: Direct, again: Passive, again: clear) with a No credit column
 * and a Revival toggle, or a quick K/D stepper mode. Winner and live score on top.
 */
export function KOMatrix({ game, names, rosters, bringSize, onChange }: {
  game: ReportGame
  names: Record<TeamSide, string>
  rosters: Record<TeamSide, RosterMon[]>
  bringSize: number
  onChange: (game: ReportGame) => void
}) {
  const uid = useId()
  const [mode, setMode] = useState<'matrix' | 'quick'>(game.quick ? 'quick' : 'matrix')
  const [error, setError] = useState<string | null>(null)
  const mon = (team: TeamSide, id: string) => rosters[team].find(r => r.pickId === id)
  const name = (team: TeamSide, id: string) => formatPokemonName(mon(team, id)?.name ?? id)
  const score = survivors(game, bringSize)
  const tally = gameTally(game)
  const ready = game.brought.home.length > 0 && game.brought.away.length > 0

  const toggleBring = (team: TeamSide, id: string) => {
    const has = game.brought[team].includes(id)
    if (!has && game.brought[team].length >= bringSize) {
      setError(`Each side brings ${bringSize}. Remove one first.`)
      return
    }
    setError(null)
    const brought = { ...game.brought, [team]: has ? game.brought[team].filter(x => x !== id) : [...game.brought[team], id] }
    // Removing a Pokemon drops the KOs it was part of.
    const events = has ? game.events.filter(e => e.victim !== id && e.killer !== id) : game.events
    onChange({ ...game, brought, events })
  }

  const tapCell = (victimTeam: TeamSide, victim: string, killer: string | null) => {
    const cell = game.events.find(e => !e.undone && e.victim === victim && (e.killer ?? null) === killer)
    if (cell && killer && cell.credit === 'direct') {
      setError(null)
      onChange(setCredit(game, victim, killer, 'passive'))
      return
    }
    const res = tapMatrix(game, victim, victimTeam, killer)
    setError(res.error ?? null)
    onChange(res.game)
  }

  return (
    <div className="space-y-3">
      <HQCard className="sticky top-[var(--app-header-height)] z-10 md:static">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-lg font-bold tabular-nums sm:text-xl" aria-live="polite">
            <span className="sr-only">Pokémon left: </span>
            {names.home} {score.home}–{score.away} {names.away}
          </p>
          <div role="radiogroup" aria-label="Winner" className="flex gap-1.5">
            {SIDES.map(team => (
              <Button
                key={team}
                role="radio"
                aria-checked={game.winner === team}
                size="sm"
                variant={game.winner === team ? 'default' : 'outline'}
                className="min-h-11 max-w-[10rem] truncate sm:min-h-8"
                onClick={() => onChange({ ...game, winner: game.winner === team ? null : team })}
              >
                {names[team]} won
              </Button>
            ))}
          </div>
        </div>
      </HQCard>

      {/* pt-5 on phones: clearance under the sticky score bar above. */}
      <HQCard className="pt-5">
        <SectionHeader title="Who did each side bring?" hint={`Tap up to ${bringSize} per side.`} />
        <div className="mt-2 space-y-3">
          {SIDES.map(team => (
            <div key={team}>
              <p className="text-xs font-semibold text-muted-foreground">{names[team]} · {game.brought[team].length}/{bringSize}</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {rosters[team].map(r => {
                  const on = game.brought[team].includes(r.pickId)
                  return (
                    <button
                      key={r.pickId}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleBring(team, r.pickId)}
                      className={cn('flex min-h-11 items-center gap-1 rounded-full border py-0.5 pl-1 pr-2.5 text-xs sm:min-h-8',
                        on ? 'border-primary bg-primary/10 font-semibold' : 'text-muted-foreground')}
                    >
                      <PokemonSprite pokemonId={r.pokemonId} pokemonName={r.name} className="h-6 w-6 object-contain" lazy={false} />
                      {formatPokemonName(r.name)}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </HQCard>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {ready && (
        <HQCard>
          <SectionHeader
            title="KOs"
            hint={mode === 'matrix' ? 'Tap who KO’d whom. Tap again for Passive, a third time to clear.' : 'Just the totals for each Pokémon.'}
            action={
              <div role="tablist" aria-label="Entry mode" className="flex gap-1">
                {(['matrix', 'quick'] as const).map(m => (
                  <Button key={m} role="tab" aria-selected={mode === m} size="sm" variant={mode === m ? 'secondary' : 'ghost'} className="min-h-11 sm:min-h-8" onClick={() => setMode(m)}>
                    {m === 'matrix' ? 'Matrix' : 'Quick K/D'}
                  </Button>
                ))}
              </div>
            }
          />
          {mode === 'matrix' ? (
            <div className="mt-2 space-y-4">
              {SIDES.map(victimTeam => {
                const killerTeam = otherTeam(victimTeam)
                return (
                  // Sprite-only KO-by headers keep each column 44px; the sticky name column scrolls the rest into view at 390px.
                  // The heading sits outside the scroller so it never scrolls away with the columns.
                  <div key={victimTeam}>
                    <h4 id={`${uid}-fainted-${victimTeam}`} className="pb-1 text-sm font-semibold">Fainted on {names[victimTeam]}</h4>
                    <div className="overflow-x-auto">
                    <table aria-labelledby={`${uid}-fainted-${victimTeam}`} className="w-full border-separate border-spacing-1 text-xs">
                      <thead>
                        <tr>
                          <th className="sticky left-0 z-[1] bg-card text-left font-medium text-muted-foreground">Fainted ↓ / KO by →</th>
                          {game.brought[killerTeam].map(k => (
                            <th key={k} scope="col" title={name(killerTeam, k)} aria-label={name(killerTeam, k)} className="w-11 font-medium">
                              <PokemonSprite pokemonId={mon(killerTeam, k)?.pokemonId ?? '0'} pokemonName={mon(killerTeam, k)?.name ?? k} className="mx-auto h-8 w-8 object-contain" lazy={false} />
                            </th>
                          ))}
                          <th scope="col" className="w-11 text-[11px] font-medium leading-tight text-muted-foreground">No credit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {game.brought[victimTeam].map(v => {
                          const revived = game.revived?.includes(v)
                          return (
                            <tr key={v}>
                              <th scope="row" className="sticky left-0 z-[1] bg-card text-left font-medium">
                                <span className="flex items-center gap-1">
                                  <PokemonSprite pokemonId={mon(victimTeam, v)?.pokemonId ?? '0'} pokemonName={mon(victimTeam, v)?.name ?? v} className="h-7 w-7 shrink-0 object-contain" lazy={false} />
                                  <span className="break-normal">{name(victimTeam, v)}</span>
                                </span>
                                <button type="button" aria-pressed={revived} onClick={() => onChange(toggleRevival(game, v))} className={cn('mt-0.5 text-[11px] underline-offset-2 hover:underline', revived ? 'font-semibold text-primary' : 'text-muted-foreground')}>
                                  {revived ? 'Revived ✓' : 'Revival?'}
                                </button>
                              </th>
                              {[...game.brought[killerTeam], null].map(k => {
                                const cell = game.events.find(e => !e.undone && e.victim === v && (e.killer ?? null) === k)
                                const label = cell ? (k ? (cell.credit === 'passive' ? 'P' : 'D') : '✕') : ''
                                const who = k ? name(killerTeam, k) : 'no one'
                                return (
                                  <td key={k ?? 'none'} className="text-center">
                                    <button
                                      type="button"
                                      onClick={() => tapCell(victimTeam, v, k)}
                                      aria-label={`${name(victimTeam, v)} KO'd by ${who}: ${cell ? (cell.credit === 'passive' ? 'passive' : cell.credit === 'none' ? 'no credit' : 'direct') : 'not set'}`}
                                      className={cn('h-11 w-11 rounded-md border text-sm font-bold sm:h-9 sm:w-9',
                                        !cell && 'border-dashed text-muted-foreground hover:bg-muted',
                                        cell?.credit === 'direct' && 'border-green-600 bg-green-600 text-white',
                                        cell?.credit === 'passive' && 'border-yellow-700 bg-yellow-700 text-white',
                                        cell?.credit === 'none' && 'bg-muted text-foreground')}
                                    >
                                      {label}
                                    </button>
                                  </td>
                                )
                              })}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )
              })}
              <p className="text-xs text-muted-foreground sm:hidden">Swipe a table sideways to reach every column, including No credit. Hold a sprite to see its name.</p>
              <p className="text-xs text-muted-foreground">D = direct KO, P = passive (hazards, status, weather). No credit = self-KO, recoil or forfeit.</p>
            </div>
          ) : (
            <div className="mt-2 grid gap-4 md:grid-cols-2">
              {SIDES.map(team => (
                <div key={team}>
                  <p className="pb-1 text-sm font-semibold">{names[team]}</p>
                  <ul className="divide-y">
                    {game.brought[team].map(id => {
                      const t = tally[team].find(m => m.pickId === id)
                      return (
                        <li key={id} className="flex items-center gap-2 py-1.5 text-sm">
                          <PokemonSprite pokemonId={mon(team, id)?.pokemonId ?? '0'} pokemonName={mon(team, id)?.name ?? id} className="h-7 w-7 shrink-0 object-contain" lazy={false} />
                          <span className="min-w-0 flex-1 break-words">{name(team, id)}</span>
                          {(['k', 'd'] as const).map(field => (
                            <span key={field} className="flex items-center gap-0.5">
                              <span className="w-3 text-xs text-muted-foreground">{field.toUpperCase()}</span>
                              <Button size="icon" variant="outline" className="h-11 w-11 sm:h-8 sm:w-8" aria-label={`${name(team, id)} ${field === 'k' ? 'kills' : 'faints'} minus one`} onClick={() => onChange(quickStep(game, team, id, field, -1))}><Minus className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                              <span className="w-5 text-center tabular-nums">{field === 'k' ? t?.koCount ?? 0 : t?.faintedCount ?? 0}</span>
                              <Button size="icon" variant="outline" className="h-11 w-11 sm:h-8 sm:w-8" aria-label={`${name(team, id)} ${field === 'k' ? 'kills' : 'faints'} plus one`} onClick={() => onChange(quickStep(game, team, id, field, 1))}><Plus className="h-3.5 w-3.5" aria-hidden="true" /></Button>
                            </span>
                          ))}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
              <p className="text-xs text-muted-foreground md:col-span-2">Kills entered here are recorded as direct KOs. A side&apos;s kills can&apos;t exceed the other side&apos;s faints. Switching back to the matrix keeps these totals until you tap a cell.</p>
            </div>
          )}
        </HQCard>
      )}
    </div>
  )
}
