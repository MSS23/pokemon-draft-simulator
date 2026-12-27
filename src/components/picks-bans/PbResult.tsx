'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { notify } from '@/lib/notifications'
import { formatPokemonName } from '@/utils/pokemon'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import { showdownPaste } from '@/lib/picks-bans/catalog'
import {
  currentGame, gameStage, other, seriesScore, seriesWinner, teamOf,
  type PbCommand, type PbGame, type Seat, type SeriesState,
} from '@/lib/picks-bans/engine'

const label = (state: SeriesState, seat: Seat) => state.players[seat].name || 'Opponent'

/** `compact`: always 3 x 2, for the narrow series sidebar where 6 across made the names collide. */
function Team({ state, game, seat, viewer, byId, compact = false }: { state: SeriesState; game: PbGame; seat: Seat; viewer: Seat | null; byId: Map<string, MockPokemon>; compact?: boolean }) {
  const mons = teamOf(game, seat).map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p)
  return (
    <div className="min-w-0">
      <p className="text-sm font-semibold">{seat === viewer && label(state, seat) !== 'You' ? `You (${label(state, seat)})` : label(state, seat)}</p>
      <ul className={compact ? 'mt-1 grid grid-cols-3 gap-x-1 gap-y-2' : 'mt-1 grid grid-cols-3 gap-1 sm:grid-cols-6'}>
        {mons.map((p) => (
          <li key={p.id} className="flex min-w-0 flex-col items-center text-center">
            <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="h-10 w-10 object-contain" />
            <span className="line-clamp-2 break-words text-[11px] leading-tight">{formatPokemonName(p.name)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Winner reporting, next game / rematch and the end-of-draft export for the current game. */
export function PbResult({ state, seat, byId, onCommand, busy }: {
  state: SeriesState
  seat: Seat | null
  byId: Map<string, MockPokemon>
  onCommand: (cmd: PbCommand) => void
  busy: boolean
}) {
  const game = currentGame(state)
  const stage = gameStage(state)
  const n = state.games.length
  const winner = seriesWinner(state)
  const score = seriesScore(state)
  const mine = seat !== null ? game.reports[seat] : null
  const theirs = seat !== null ? game.reports[other(seat)] : null

  const copyPaste = async () => {
    if (seat === null) return
    const names = teamOf(game, seat).map((id) => byId.get(id)?.name).filter((x): x is string => !!x)
    try {
      await navigator.clipboard.writeText(showdownPaste(names))
      notify.success('Showdown paste copied')
    } catch {
      notify.error('Could not copy', 'Your browser blocked clipboard access.')
    }
  }

  return (
    <section aria-label={`Game ${n} result`} className="space-y-3 rounded-xl border border-primary/60 p-3 sm:p-4">
      {stage === 'reporting' && (
        <div className="space-y-2">
          <h2 className="font-semibold">Who won Game {n}?</h2>
          {seat !== null && (
            <div className="grid grid-cols-2 gap-2">
              {([seat, other(seat)] as Seat[]).map((s) => (
                <Button key={s} className="h-11" variant={mine === s ? 'default' : 'outline'} disabled={busy} aria-pressed={mine === s}
                  onClick={() => onCommand({ type: 'reportWinner', seat, winner: s })}>
                  {s === seat ? 'I won' : `${label(state, s)} won`}
                </Button>
              ))}
            </div>
          )}
          <p className="text-sm text-muted-foreground" role="status">
            {seat === null ? 'Waiting for both players to report the winner.'
              : mine === null ? 'Both players report; the result counts when you agree.'
                : theirs === null || theirs !== mine ? 'Waiting for opponent to confirm.' : null}
            {seat !== null && mine !== null && theirs !== null && theirs !== mine &&
              ` ${label(state, other(seat))} reported ${theirs === seat ? 'you' : label(state, theirs)} as the winner.`}
          </p>
        </div>
      )}

      {stage === 'decided' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{label(state, game.winner!)} won Game {n}. Series {score[0]}–{score[1]}.</p>
          {seat !== null && (
            <Button className="h-11" disabled={busy} onClick={() => onCommand({ type: 'nextGame', seat })}>
              Next game{state.config.mode === 'fearless' ? ' (Fearless)' : ''}
            </Button>
          )}
          {state.config.mode === 'fearless' && (
            <p className="w-full text-xs text-muted-foreground">Every Pokémon picked so far is locked out for both players in the next game.</p>
          )}
        </div>
      )}

      {stage === 'series_over' && winner !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{winner === seat ? 'You win' : `${label(state, winner)} wins`} the series {Math.max(...score)}–{Math.min(...score)}.</p>
          {seat !== null && <Button className="h-11" disabled={busy} onClick={() => onCommand({ type: 'nextGame', seat })}>Rematch</Button>}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {((seat === 1 ? [1, 0] : [0, 1]) as Seat[]).map((s) => <Team key={s} state={state} game={game} seat={s} viewer={seat} byId={byId} />)}
      </div>

      <div className="flex flex-wrap gap-2">
        {seat !== null && <Button variant="outline" className="h-11" onClick={copyPaste}>Copy Showdown paste</Button>}
        <Button asChild variant="ghost" className="h-11"><Link href="/mock-draft">Practice a snake draft</Link></Button>
        <Button asChild variant="ghost" className="h-11"><Link href={`/create-draft?format=${encodeURIComponent(state.config.formatId)}`}>Turn this into a league</Link></Button>
      </div>
    </section>
  )
}

/** Earlier games of the series: winner and both teams. */
export function PbSeriesHistory({ state, seat, byId }: { state: SeriesState; seat: Seat | null; byId: Map<string, MockPokemon> }) {
  const done = state.games.slice(0, -1)
  if (!done.length) return null
  return (
    <section aria-label="Series so far" className="space-y-3 rounded-xl border p-3">
      <h2 className="text-sm font-semibold">Series so far</h2>
      {done.map((game, i) => (
        <div key={i} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
          <p className="text-xs text-muted-foreground">Game {i + 1}{game.winner !== null && ` · ${game.winner === seat ? 'You' : label(state, game.winner)} won`}</p>
          {((seat === 1 ? [1, 0] : [0, 1]) as Seat[]).map((s) => <Team key={s} state={state} game={game} seat={s} viewer={seat} byId={byId} compact />)}
        </div>
      ))}
    </section>
  )
}
