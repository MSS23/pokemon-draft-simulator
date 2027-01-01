'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { formatPokemonName, getTypeColor, getTypeTextColor } from '@/utils/pokemon'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import {
  availability, currentGame, currentTurn, gameStage, lockouts, other, seriesScore, seriesWinner, turnsUntilNextPick, turnTrack,
  type Availability, type PbCommand, type Seat, type SeriesState,
} from '@/lib/picks-bans/engine'
import { PbResult, PbSeriesHistory } from './PbResult'

const PAGE = 60
const EAGER = 18
const SELECT = 'h-11 min-w-[104px] rounded-md border bg-background px-2 text-base md:text-sm'

export interface PbBoardProps {
  state: SeriesState
  pool: MockPokemon[]
  /** The viewer's seat; null = watching. */
  seat: Seat | null
  onCommand: (cmd: PbCommand) => void
  /** A command is in flight (online rooms). */
  busy?: boolean
  /** No actions yet (online room waiting for its second player). */
  locked?: boolean
  /** localStorage key for the personal queue. */
  queueKey: string
  /** Shown above the board (invite panel, errors). */
  notice?: ReactNode
  /** Leave the board; `confirm` asks first (practice discards the series). */
  onQuit?: { label: string; confirm?: string; run: () => void }
}

export const playerLabel = (state: SeriesState, seat: Seat) => state.players[seat].name || 'Opponent'

export function reasonText(status: Availability, state: SeriesState, viewer: Seat | null): string | null {
  const who = (s: Seat) => (s === viewer ? 'you' : playerLabel(state, s))
  if (status.kind === 'banned') return `Banned by ${who(status.seat)}`
  if (status.kind === 'picked') return `Picked by ${who(status.seat)}`
  if (status.kind === 'locked') return `Used in Game ${status.game} by ${status.byName}`
  return null
}

function readQueue(key: string): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string').slice(0, 50) : []
  } catch {
    return []
  }
}

function TypeChips({ types, size = 'sm' }: { types: string[]; size?: 'sm' | 'xs' }) {
  return (
    <span className="flex flex-wrap justify-center gap-0.5">
      {types.map((t) => (
        <span key={t} className={cn('rounded px-1 uppercase', size === 'xs' ? 'text-[9px]' : 'text-[10px]')}
          style={{ backgroundColor: getTypeColor(t), color: getTypeTextColor(t) }}>{t}</span>
      ))}
    </span>
  )
}

function TurnTrack({ state, viewer, byId }: { state: SeriesState; viewer: Seat | null; byId: Map<string, MockPokemon> }) {
  const track = turnTrack(state)
  const top: Seat = viewer ?? 0
  const counts = { ban: 0, pick: 0 }
  const labels = track.map((g) => `${g.phase === 'ban' ? 'Bans' : 'Picks'} ${++counts[g.phase]}`)
  return (
    <section aria-label="Turn track" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {track.map((group, gi) => (
        <div key={gi} className={cn('rounded-lg border p-1.5', group.turns.some((t) => t.current) && 'border-primary')}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{labels[gi]}</p>
          {/* Each row holds only that player's turns, so both rows share the same columns; the numbers keep the order. */}
          {[top, other(top)].map((rowSeat) => (
            <div key={rowSeat} className="mt-1 grid auto-cols-fr grid-flow-col grid-cols-[3.5rem] items-center gap-0.5">
              <span className="break-words pr-1 text-[11px] font-medium leading-tight">
                {rowSeat === viewer ? 'You' : playerLabel(state, rowSeat)}
              </span>
              {group.turns.filter((t) => t.seat === rowSeat).map((t) => {
                const mon = t.action ? byId.get(t.action.pokemonId) : undefined
                const label = `Turn ${t.index + 1}: ${playerLabel(state, t.seat)} ${group.phase}${mon ? ` ${formatPokemonName(mon.name)}` : ''}${t.current ? ' (now)' : ''}`
                return (
                  <span key={t.index} role="img" aria-label={label} title={label}
                    className={cn('grid h-7 min-w-0 place-items-center rounded border bg-muted/40 text-[11px] tabular-nums text-muted-foreground',
                      t.current && 'ring-2 ring-primary',
                      group.phase === 'ban' && t.action && 'bg-destructive/15')}>
                    {!mon ? t.index + 1 : (
                      <PokemonSprite pokemonId={mon.id} pokemonName={mon.name} lazy={false}
                        className={cn('h-5 w-5 object-contain sm:h-6 sm:w-6', group.phase === 'ban' && 'grayscale')} />
                    )}
                  </span>
                )
              })}
            </div>
          ))}
        </div>
      ))}
    </section>
  )
}

export function PbBoard({ state, pool, seat, onCommand, busy = false, locked = false, queueKey, notice, onQuit }: PbBoardProps) {
  const game = currentGame(state)
  const turn = currentTurn(state)
  const stage = gameStage(state)
  const locks = useMemo(() => lockouts(state), [state])
  const byId = useMemo(() => new Map(pool.map((p) => [p.id, p])), [pool])
  const statusOf = (id: string) => availability(state, id, locks)
  const yourTurn = seat !== null && !locked && !busy && turn?.seat === seat
  const until = seat === null || !turn ? null : turnsUntilNextPick(state, seat)
  const score = seriesScore(state)
  const winner = seriesWinner(state)

  const [queue, setQueue] = useState<string[]>(() => (typeof window === 'undefined' ? [] : readQueue(queueKey)))
  useEffect(() => {
    try { window.localStorage.setItem(queueKey, JSON.stringify(queue)) } catch { /* storage blocked: the queue still works this visit */ }
  }, [queueKey, queue])
  const liveQueue = queue.filter((id) => byId.has(id) && statusOf(id).kind === 'available')
  const topQueued = yourTurn ? liveQueue[0] : undefined
  const toggleQueue = (id: string) => setQueue((q) => (q.includes(id) ? q.filter((x) => x !== id) : [...q, id]))
  const moveQueued = (id: string, by: -1 | 1) => setQueue((q) => {
    const live = q.filter((x) => liveQueue.includes(x))
    const i = live.indexOf(id)
    const j = i + by
    if (i < 0 || j < 0 || j >= live.length) return q
    ;[live[i], live[j]] = [live[j], live[i]]
    return live
  })

  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const types = useMemo(() => [...new Set(pool.flatMap((p) => p.types))].sort(), [pool])
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return pool.filter((p) => (!type || p.types.includes(type)) && (!q ||
      formatPokemonName(p.name).toLowerCase().includes(q) || p.types.includes(q) ||
      !!p.abilities?.some((a) => a.toLowerCase().includes(q))))
  }, [pool, search, type])

  const [open, setOpen] = useState<string | null>(null)
  const [confirmQuit, setConfirmQuit] = useState(false)
  const openMon = open ? byId.get(open) : undefined
  const openStatus = open ? statusOf(open) : null
  const canAct = !!openMon && yourTurn && openStatus?.kind === 'available'

  const opponent = seat === null ? null : other(seat)
  const headline = winner !== null
    ? `${winner === seat ? 'You win' : `${playerLabel(state, winner)} wins`} the series ${Math.max(...score)}–${Math.min(...score)}`
    : stage === 'decided' ? `${playerLabel(state, game.winner!)} won Game ${state.games.length}`
      : stage === 'reporting' ? 'Draft complete · report the winner'
        : locked ? 'Waiting for your opponent to join'
          : yourTurn ? `Your ${turn!.phase}`
            : `${turn!.seat === seat ? 'You are' : `${playerLabel(state, turn!.seat)} is`} ${turn!.phase === 'ban' ? 'banning' : 'picking'}…`

  return (
    <div data-pb-board className="space-y-3">
      <div className="sticky top-[var(--app-header-height,56px)] z-20 bg-background py-2">
        <div role="status" aria-live="polite" data-your-turn={yourTurn || undefined}
          className={cn('flex items-center justify-between gap-2 rounded-xl border px-3 py-2 sm:px-4', yourTurn && 'border-primary ring-2 ring-primary')}>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              Game {state.games.length}{state.config.bestOf > 1 && ` of up to ${state.config.bestOf}`}{turn ? ` · ${turn.phase === 'ban' ? 'Ban' : 'Pick'} phase · Turn ${turn.index + 1}` : ''}
              {state.config.mode === 'fearless' && ' · Fearless'}
            </p>
            <p className="font-semibold">{headline}</p>
            {until != null && stage === 'drafting' && !(yourTurn && turn?.phase === 'pick') && (
              <p className="text-xs text-muted-foreground" data-testid="turns-until-pick">
                {until === 0 ? 'You pick next' : until === 1 ? '1 turn until your next pick' : `${until} turns until your next pick`}
              </p>
            )}
            {topQueued && (
              <button type="button" className="min-h-11 text-left text-xs font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setOpen(topQueued)}>
                Top of your queue: {formatPokemonName(byId.get(topQueued)!.name)}
              </button>
            )}
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] text-muted-foreground">Series</p>
            <p className="font-semibold tabular-nums" aria-label={`Series score ${playerLabel(state, 0)} ${score[0]}, ${playerLabel(state, 1)} ${score[1]}`}>
              {seat === 1 ? `${score[1]}–${score[0]}` : `${score[0]}–${score[1]}`}
            </p>
            {onQuit && (
              <Button variant="ghost" size="sm" className="h-11 px-2" aria-expanded={onQuit.confirm ? confirmQuit : undefined}
                onClick={() => (onQuit.confirm ? setConfirmQuit((v) => !v) : onQuit.run())}>{onQuit.label}</Button>
            )}
          </div>
        </div>
        {confirmQuit && onQuit?.confirm && (
          <div role="group" aria-label={onQuit.label} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/60 bg-background px-3 py-2">
            <p className="text-sm">{onQuit.confirm}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-11" onClick={() => setConfirmQuit(false)}>Keep playing</Button>
              <Button variant="destructive" size="sm" className="h-11" onClick={onQuit.run}>{onQuit.label}</Button>
            </div>
          </div>
        )}
      </div>

      {notice}

      <TurnTrack state={state} viewer={seat} byId={byId} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-3">
          {stage !== 'drafting' && <PbResult state={state} seat={seat} byId={byId} onCommand={onCommand} busy={busy} />}

          <section aria-label="Pokémon pool" className="space-y-2">
            <div className="flex gap-2">
              <Input id="pb-search" name="search" type="search" placeholder="Name, type or ability" aria-label="Search Pokémon"
                value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} className="h-11 text-base md:text-sm" />
              <select id="pb-type" name="type" aria-label="Filter by type" value={type} onChange={(e) => { setType(e.target.value); setLimit(PAGE) }} className={`${SELECT} pr-6`}>
                <option value="">All types</option>
                {types.map((t) => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
              </select>
            </div>
            <p className="text-xs text-muted-foreground">{visible.length} Pokémon · tap one to ban, pick or queue it</p>
            <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 xl:grid-cols-6">
              {visible.slice(0, limit).map((p, i) => {
                const status = statusOf(p.id)
                const reason = reasonText(status, state, seat)
                const name = formatPokemonName(p.name)
                return (
                  <li key={p.id} className="min-w-0">
                    <button type="button" onClick={() => setOpen(p.id)} aria-label={reason ? `${name}: ${reason}` : name}
                      data-status={status.kind}
                      className={cn('flex h-full min-h-28 w-full touch-manipulation flex-col items-center gap-1 rounded-xl border p-1.5 text-center',
                        status.kind === 'available' ? 'bg-card hover:border-primary' : 'bg-muted',
                        topQueued === p.id && 'ring-2 ring-primary')}>
                      <PokemonSprite pokemonId={p.id} pokemonName={p.name} lazy={i >= EAGER}
                        className={cn('h-12 w-12 object-contain', status.kind !== 'available' && 'opacity-40 grayscale')} />
                      <span className="line-clamp-2 break-words text-xs font-medium leading-snug">{name}</span>
                      <TypeChips types={p.types} size="xs" />
                      {reason && <span className="text-[10px] font-medium leading-tight">{reason}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
            {visible.length > limit && (
              <Button variant="outline" className="h-11 w-full" onClick={() => setLimit((n) => n + PAGE)}>Show more ({visible.length - limit})</Button>
            )}
          </section>
        </div>

        <aside className="space-y-3 lg:sticky lg:top-40 lg:self-start">
          {seat !== null && (
            <section aria-label="Your queue" className="rounded-xl border p-3">
              <h2 className="text-sm font-semibold">Your queue ({liveQueue.length})</h2>
              {liveQueue.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">Queue Pokémon during your opponent&apos;s turns. The top one still available is highlighted when it is your turn. Nothing is submitted for you.</p>
              ) : (
                <ol className="mt-2 space-y-1">
                  {liveQueue.map((id, i) => {
                    const p = byId.get(id)!
                    const name = formatPokemonName(p.name)
                    return (
                      <li key={id} className={cn('flex items-center gap-1 rounded-lg text-sm', topQueued === id && 'bg-primary/10')}>
                        <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-left" onClick={() => setOpen(id)}>
                          <span className="w-5 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                          <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="h-7 w-7 object-contain" />
                          <span className="min-w-0 flex-1 break-words">{name}</span>
                        </button>
                        <Button variant="ghost" size="icon" className="h-11 w-9" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => moveQueued(id, -1)}><ArrowUp className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" className="h-11 w-9" aria-label={`Move ${name} down`} disabled={i === liveQueue.length - 1} onClick={() => moveQueued(id, 1)}><ArrowDown className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" className="h-11 w-9" aria-label={`Remove ${name} from queue`} onClick={() => toggleQueue(id)}><X className="h-4 w-4" /></Button>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>
          )}
          <PbSeriesHistory state={state} seat={seat} byId={byId} />
        </aside>
      </div>

      <Sheet open={!!openMon} onOpenChange={(o) => { if (!o) setOpen(null) }}>
        <SheetContent side="bottom" className="mx-auto max-w-lg rounded-t-2xl pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          {openMon && (
            <>
              <SheetHeader>
                <SheetTitle>{formatPokemonName(openMon.name)}</SheetTitle>
                <SheetDescription>
                  BST {openMon.bst}{openMon.speed != null ? ` · Base Speed ${openMon.speed}` : ''}
                  {openMon.abilities?.length ? ` · ${openMon.abilities.join(' / ')}` : ''}
                </SheetDescription>
              </SheetHeader>
              <div className="my-3 flex items-center gap-3">
                <PokemonSprite pokemonId={openMon.id} pokemonName={openMon.name} lazy={false} className="h-16 w-16 object-contain" />
                <TypeChips types={openMon.types} />
              </div>
              {openStatus && reasonText(openStatus, state, seat) && (
                <p className="mb-2 text-sm font-medium">{reasonText(openStatus, state, seat)}</p>
              )}
              {seat !== null && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button className="h-11" disabled={!canAct}
                    onClick={() => { if (turn && seat !== null) onCommand({ type: turn.phase, seat, pokemonId: openMon.id }); setOpen(null) }}>
                    {turn ? `${turn.phase === 'ban' ? 'Ban' : 'Pick'} ${formatPokemonName(openMon.name)}` : 'Draft complete'}
                  </Button>
                  <Button variant="outline" className="h-11" onClick={() => toggleQueue(openMon.id)}>
                    {queue.includes(openMon.id) ? 'Remove from queue' : 'Add to queue'}
                  </Button>
                </div>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {seat === null ? 'You are watching this room.'
                  : stage !== 'drafting' ? 'This draft is over.'
                    : locked ? 'Waiting for your opponent to join.'
                      : !yourTurn && turn && opponent !== null ? `Waiting for ${playerLabel(state, turn.seat)}.`
                        : null}
              </p>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
