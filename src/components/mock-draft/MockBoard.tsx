'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName, getTypeColor, getTypeTextColor } from '@/utils/pokemon'
import { getPokemonTier } from '@/lib/tier-utils'
import { applyPick, currentSeat, isComplete, legalPicks, rngForTurn, type MockDraftState, type MockPokemon } from '@/lib/mock-draft/engine'
import { choosePick } from '@/lib/mock-draft/bot-strategy'
import { cn } from '@/lib/utils'

const PAGE = 60
/** Bots "think" for 400-800 ms so picks are readable. */
export const botDelayMs = () => 400 + Math.floor(Math.random() * 401)

interface MockBoardProps {
  state: MockDraftState
  onStateChange: (next: MockDraftState) => void
  /** Optional note shown above the board (e.g. a raised budget). */
  notice?: string | null
  onQuit?: () => void
}

export function MockBoard({ state, onStateChange, notice, onQuit }: MockBoardProps) {
  const board = useRef<HTMLDivElement>(null)
  const [panel, setPanel] = useState<'pool' | 'team' | 'feed'>('pool')
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const seat = currentSeat(state)
  const userSeat = state.config.userSeat
  const userTurn = seat === userSeat
  const done = isComplete(state)
  const timer = state.config.timerSeconds ?? 0
  const [secondsLeft, setSecondsLeft] = useState(timer)

  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool])
  const drafted = useMemo(() => new Set(state.picks.map((p) => p.pokemonId)), [state.picks])
  const legalIds = useMemo(() => new Set(legalPicks(state, userSeat).map((p) => p.id)), [state, userSeat])
  const types = useMemo(() => [...new Set(state.pool.flatMap((p) => p.types))].sort(), [state.pool])

  // Bots pick after a short delay; picks are deterministic per seed + turn.
  useEffect(() => {
    if (done || seat == null || seat === userSeat) return
    const id = setTimeout(() => {
      const pick = choosePick(state, seat, rngForTurn(state), state.config.difficulty)
      if (pick) onStateChange(applyPick(state, pick.id))
    }, botDelayMs())
    return () => clearTimeout(id)
  }, [state, seat, userSeat, done, onStateChange])

  // Optional pick timer: on expiry the user's best legal pick is made for them.
  useEffect(() => {
    if (!userTurn || timer <= 0) return
    setSecondsLeft(timer)
    const started = Date.now()
    const id = setInterval(() => {
      const left = timer - Math.floor((Date.now() - started) / 1000)
      setSecondsLeft(Math.max(0, left))
      if (left <= 0) {
        clearInterval(id)
        const pick = choosePick(state, userSeat, rngForTurn(state), 'normal')
        if (pick) onStateChange(applyPick(state, pick.id))
      }
    }, 250)
    return () => clearInterval(id)
  }, [userTurn, timer, state, userSeat, onStateChange])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return state.pool
      .filter((p) => !drafted.has(p.id))
      .filter((p) => (!q || p.name.toLowerCase().includes(q) || formatPokemonName(p.name).toLowerCase().includes(q)) && (!type || p.types.includes(type)))
      .sort((a, b) => Number(legalIds.has(b.id)) - Number(legalIds.has(a.id)) || b.cost - a.cost || b.bst - a.bst)
  }, [state.pool, drafted, query, type, legalIds])

  const userTeam = state.teams[userSeat]
  const roster = userTeam.picks.map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p)
  const onClock = seat == null ? null : state.teams[seat]
  const round = Math.ceil(state.currentTurn / state.teams.length)
  const totalRounds = state.config.rosterSize

  const pick = (id: string) => {
    if (!userTurn || !legalIds.has(id)) return
    onStateChange(applyPick(state, id))
  }

  const tierLabel = (cost: number) => (state.tiers ? getPokemonTier(cost, state.tiers)?.name ?? '' : null)

  return (
    <div ref={board} data-mock-board className="space-y-3">
      {notice && <p className="rounded-xl border bg-muted/50 px-4 py-2 text-sm">{notice}</p>}

      <div className="sticky top-[var(--app-header-height,51px)] z-20 space-y-2 bg-background py-2">
        <div
          role="status"
          aria-live="polite"
          data-user-turn={userTurn || undefined}
          className={cn(
            'flex items-center justify-between gap-1 rounded-xl border px-3 py-2 sm:gap-3 sm:px-4 sm:py-3',
            userTurn && 'ring-2 ring-primary border-primary',
          )}
        >
          <div>
            <p className="text-xs text-muted-foreground">Round {Math.min(round, totalRounds)} of {totalRounds} · Pick {Math.min(state.currentTurn, state.teams.length * totalRounds)}</p>
            <p className="font-semibold">
              {done ? 'Draft complete' : userTurn ? 'Your pick' : `${onClock?.name} is picking…`}
            </p>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            {!state.tiers && <span className="text-sm tabular-nums lg:hidden">{userTeam.budgetRemaining} pts</span>}
            {userTurn && timer > 0 && <Badge variant="outline" aria-label="Seconds left">{secondsLeft}s</Badge>}
            {onQuit && <Button variant="ghost" size="sm" className="h-11 px-2" onClick={onQuit}>Quit</Button>}
          </div>
        </div>
        <div role="group" aria-label="Mock draft views" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 lg:hidden">
          {(['pool', 'team', 'feed'] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={panel === view}
              className={cn(
                'min-h-11 rounded-lg text-sm font-medium',
                panel === view ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground',
              )}
              onClick={() => {
                setPanel(view)
                board.current?.scrollIntoView?.({ block: 'start' })
              }}
            >
              {view === 'pool' ? 'Pool' : view === 'team' ? 'Team (' + roster.length + ')' : 'Feed'}
            </button>
          ))}
        </div>
      </div>

      <div className={cn('grid-cols-1 gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_320px]', panel === 'feed' ? 'hidden' : 'grid')}>
        <Card className={cn('min-w-0 lg:order-2', panel !== 'team' && 'hidden lg:block')}>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap justify-between gap-1 text-base">
              <span>Your team ({roster.length}/{totalRounds})</span>
              {!state.tiers && <span data-testid="mock-budget">{userTeam.budgetRemaining} pts left</span>}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {roster.length === 0 ? (
              <p className="text-sm text-muted-foreground">Your picks will show here.</p>
            ) : (
              <ul className="space-y-1">
                {roster.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-sm">
                    <PokemonSprite pokemonId={p.id} pokemonName={p.name} />
                    <span className="flex-1">{formatPokemonName(p.name)}</span>
                    <span className="text-muted-foreground">{tierLabel(p.cost) ?? `${p.cost} pts`}</span>
                  </li>
                ))}
              </ul>
            )}
            {state.tiers && (
              <p className="mt-3 text-xs text-muted-foreground">
                Slots: {state.tiers.filter((t) => t.slotsPerTeam > 0).map((t) => `${t.name} x${t.slotsPerTeam}`).join(' · ')}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className={cn('min-w-0 lg:order-1', panel !== 'pool' && 'hidden lg:block')}>
          <CardHeader className="pb-2 space-y-2">
            <CardTitle className="text-base">Available Pokémon</CardTitle>
            <div className="flex gap-2">
              <Input aria-label="Search Pokémon" placeholder="Search" className="h-11 min-w-0 flex-1 text-base md:text-sm" value={query}
                onChange={(e) => { setQuery(e.target.value); setLimit(PAGE) }} />
              <select
                aria-label="Filter by type"
                value={type}
                onChange={(e) => { setType(e.target.value); setLimit(PAGE) }}
                className="h-11 w-28 shrink-0 rounded-md border bg-background px-2 text-base capitalize md:text-sm"
              >
                <option value="">All types</option>
                {types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {visible.slice(0, limit).map((p) => {
                const legal = legalIds.has(p.id)
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => pick(p.id)}
                      disabled={!userTurn || !legal}
                      aria-label={`Draft ${p.name}`}
                      className={cn(
                        'flex w-full items-center gap-3 py-2 text-left rounded-lg px-1',
                        userTurn && legal ? 'hover:bg-muted' : 'cursor-default',
                        !legal && 'opacity-50',
                      )}
                    >
                      <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="w-10 h-10 object-contain" />
                      <span className="flex-1 min-w-0">
                        <span className="block break-words text-sm font-medium sm:text-base">{formatPokemonName(p.name)}</span>
                        <span className="flex flex-wrap gap-1">
                          {p.types.map((t) => (
                            <span key={t} className="rounded px-1.5 text-[10px] uppercase" style={{ backgroundColor: getTypeColor(t), color: getTypeTextColor(t) }}>{t}</span>
                          ))}
                        </span>
                      </span>
                      <span className="text-sm tabular-nums">{tierLabel(p.cost) ?? `${p.cost} pts`}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {visible.length === 0 && (
              <div className="py-4 text-center text-sm text-muted-foreground">
                <p>No Pokémon match.</p>
                {(query || type) && (
                  <Button variant="link" className="min-h-11" onClick={() => { setQuery(''); setType(''); setLimit(PAGE) }}>
                    Clear filters
                  </Button>
                )}
              </div>
            )}
            {visible.length > limit && (
              <Button variant="outline" className="w-full mt-2" onClick={() => setLimit((n) => n + PAGE)}>
                Show more ({visible.length - limit})
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className={cn(panel !== 'feed' && 'hidden lg:block')}>
        <CardHeader className="pb-2"><CardTitle className="text-base">Pick feed</CardTitle></CardHeader>
        <CardContent>
          {state.picks.length === 0 ? (
            <p className="text-sm text-muted-foreground">No picks yet.</p>
          ) : (
            <ol className="space-y-1 text-sm" aria-label="Pick feed">
              {[...state.picks].reverse().slice(0, 12).map((p) => (
                <li key={p.turn} className={cn('flex gap-2', p.seat === userSeat && 'font-semibold')}>
                  <span className="w-8 text-muted-foreground tabular-nums">#{p.turn}</span>
                  <span className="w-16 truncate">{state.teams[p.seat].name}</span>
                  <span className="flex-1 truncate">{formatPokemonName(byId.get(p.pokemonId)?.name ?? '')}</span>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
