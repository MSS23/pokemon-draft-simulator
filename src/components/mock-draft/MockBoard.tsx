'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUp, ListPlus, SlidersHorizontal, Undo2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { HotkeyHelp } from '@/components/draft/room/HotkeyHelp'
import { TeamNeeds } from '@/components/draft/room/TeamNeeds'
import { usePoolKeyboard } from '@/hooks/useDraftHotkeys'
import { useTurnTitleFlash } from '@/hooks/useTurnTitleFlash'
import { autoPickNotice } from '@/lib/auto-pick-notice'
import { notify } from '@/lib/notifications'
import type { PrepData } from '@/lib/prep/types'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { formatPokemonName, getTypeColor, getTypeTextColor } from '@/utils/pokemon'
import { getPokemonTier } from '@/lib/tier-utils'
import { teamTypeChart } from '@/lib/prep/type-matchups'
import {
  applyPick, currentSeat, isComplete, legalPicks, picksUntilSeat, rngForTurn, undoLastUserPick,
  type MockDraftState, type MockPokemon,
} from '@/lib/mock-draft/engine'
import { choosePick } from '@/lib/mock-draft/bot-strategy'
import { cn } from '@/lib/utils'
import { snakeOrderForTurn } from '@/utils/draft'

const PAGE = 60
/** Bots "think" for 400-800 ms so picks are readable. */
export const botDelayMs = () => 400 + Math.floor(Math.random() * 401)

type Sort = 'best' | 'cost' | 'bst' | 'speed' | 'name'
type Speed = '' | 'fast' | 'mid' | 'slow'
type Role = '' | 'physical' | 'special' | 'bulky'

const SORTS: Array<[Sort, string]> = [['best', 'Best available'], ['cost', 'Cheapest first'], ['bst', 'Highest BST'], ['speed', 'Fastest'], ['name', 'Name']]
const SPEEDS: Array<[Speed, string]> = [['', 'Any speed'], ['fast', 'Fast (100+)'], ['mid', 'Mid (60-99)'], ['slow', 'Slow (59 or less)']]
const ROLES: Array<[Role, string]> = [['', 'Any role'], ['physical', 'Physical attacker'], ['special', 'Special attacker'], ['bulky', 'Bulky']]

const speedMatch = (p: MockPokemon, speed: Speed) => !speed || (p.speed != null &&
  (speed === 'fast' ? p.speed >= 100 : speed === 'mid' ? p.speed >= 60 && p.speed < 100 : p.speed < 60))
// Stat-based roles: 110+ in the attacking stat, or 300+ HP + Def + SpD.
const roleMatch = (p: MockPokemon, role: Role) => !role || (role === 'physical' ? (p.attack ?? 0) >= 110 && (p.attack ?? 0) >= (p.specialAttack ?? 0)
  : role === 'special' ? (p.specialAttack ?? 0) >= 110 && (p.specialAttack ?? 0) > (p.attack ?? 0)
  : (p.bulk ?? 0) >= 300)

const SELECT = 'h-11 min-w-0 rounded-md border bg-background px-2 text-base md:text-sm'

interface MockBoardProps {
  state: MockDraftState
  onStateChange: (next: MockDraftState) => void
  /** Optional note shown above the board (e.g. a raised budget). */
  notice?: string | null
  /** The format's movepools for the team needs roles; null while they load. */
  prepData?: PrepData | null
  onQuit?: () => void
}

const EAGER_POOL_ROWS = 12
const noChange = () => () => {}

export function MockBoard({ state, onStateChange, notice, prepData = null, onQuit }: MockBoardProps) {
  const board = useRef<HTMLDivElement>(null)
  const poolScroll = useRef<HTMLDivElement>(null)
  const confirmBox = useRef<HTMLDivElement>(null)
  const [panel, setPanel] = useState<'pool' | 'team' | 'feed'>('pool')
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [sort, setSort] = useState<Sort>('best')
  const [maxCost, setMaxCost] = useState('')
  const [tier, setTier] = useState('')
  const [speed, setSpeed] = useState<Speed>('')
  const [role, setRole] = useState<Role>('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [pending, setPending] = useState<string | null>(null)
  const [confirmQuit, setConfirmQuit] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const started = useSyncExternalStore(noChange, () => true, () => false) // false in the server's HTML only
  const seat = currentSeat(state)
  const userSeat = state.config.userSeat
  const userTurn = seat === userSeat
  const done = isComplete(state)
  const timer = state.config.timerSeconds ?? 0
  const [now, setNow] = useState(Date.now)
  const queue = useMemo(() => state.queue ?? [], [state.queue])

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

  useTurnTitleFlash(userTurn && !done)

  // Optional pick timer: on expiry the first legal queued Pokemon is drafted, else the highest-priced legal one, as in a real draft.
  // The deadline is saved with the draft, so queueing and reloading never give time back.
  const deadline = userTurn && timer > 0 && state.clock?.turn === state.currentTurn ? state.clock.deadline : null
  const secondsLeft = deadline == null ? timer : Math.min(timer, Math.max(0, Math.ceil((deadline - now) / 1000)))
  const latest = useRef(state)
  useEffect(() => { latest.current = state }, [state])
  useEffect(() => {
    if (!userTurn || timer <= 0) return
    // No deadline for this pick yet, or one further away than the timer allows (the device clock was set back).
    if (deadline == null || deadline - Date.now() > timer * 1000) {
      onStateChange({ ...latest.current, clock: { turn: latest.current.currentTurn, deadline: Date.now() + timer * 1000 } })
      return
    }
    const id = setInterval(() => {
      // One render per second shown, not one per check.
      setNow((prev) => (Math.ceil((deadline - prev) / 1000) === Math.ceil((deadline - Date.now()) / 1000) ? prev : Date.now()))
      if (Date.now() >= deadline) {
        clearInterval(id)
        const state = latest.current
        const legal = legalPicks(state, userSeat)
        const queued = (state.queue ?? []).map((q) => legal.find((p) => p.id === q)).find(Boolean)
        const pick = queued ?? [...legal].sort((a, b) => b.cost - a.cost || b.bst - a.bst)[0]
        if (!pick) return
        const { title, message } = autoPickNotice({ name: pick.name, source: queued ? 'queue' : 'best_available', own: true })
        notify.info(title, message, { duration: 10000 })
        onStateChange(applyPick(state, pick.id))
      }
    }, 250)
    return () => clearInterval(id)
  }, [userTurn, timer, deadline, userSeat, onStateChange])

  // A pending pick that is no longer legal (or no longer this user's turn) is dropped.
  useEffect(() => {
    if (pending && (!userTurn || !legalIds.has(pending))) setPending(null)
  }, [pending, userTurn, legalIds])

  const tierOf = (cost: number) => (state.tiers ? getPokemonTier(cost, state.tiers)?.name ?? '' : null)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const cap = maxCost === '' ? Infinity : Number(maxCost)
    const order: Record<Sort, (a: MockPokemon, b: MockPokemon) => number> = {
      best: (a, b) => b.cost - a.cost || b.bst - a.bst,
      cost: (a, b) => a.cost - b.cost || b.bst - a.bst,
      bst: (a, b) => b.bst - a.bst || b.cost - a.cost,
      speed: (a, b) => (b.speed ?? -1) - (a.speed ?? -1) || b.bst - a.bst,
      name: (a, b) => formatPokemonName(a.name).localeCompare(formatPokemonName(b.name)),
    }
    return state.pool
      .filter((p) => !drafted.has(p.id))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || formatPokemonName(p.name).toLowerCase().includes(q) ||
        (p.abilities ?? []).some((a) => a.toLowerCase().includes(q)))
      .filter((p) => (!type || p.types.includes(type)) && p.cost <= cap && speedMatch(p, speed) && roleMatch(p, role))
      .filter((p) => !tier || (state.tiers && getPokemonTier(p.cost, state.tiers)?.name === tier))
      .sort((a, b) => Number(legalIds.has(b.id)) - Number(legalIds.has(a.id)) || order[sort](a, b))
  }, [state.pool, state.tiers, drafted, query, type, maxCost, speed, role, tier, sort, legalIds])

  const userTeam = state.teams[userSeat]
  const roster = useMemo(() => userTeam.picks.map((id) => byId.get(id)).filter((p): p is MockPokemon => !!p), [userTeam.picks, byId])
  const onClock = seat == null ? null : state.teams[seat]
  const round = Math.ceil(state.currentTurn / state.teams.length)
  const totalRounds = state.config.rosterSize
  const slotsLeft = totalRounds - roster.length
  const avgPerSlot = !state.tiers && slotsLeft > 0 ? Math.floor(userTeam.budgetRemaining / slotsLeft) : null
  const untilMine = picksUntilSeat(state, userSeat)
  const weakSpots = useMemo(() => teamTypeChart(roster.map((p) => ({ name: p.name, types: p.types, abilities: p.abilities ?? [] }))).rows
    .filter((r) => r.weak > r.resist)
    .sort((a, b) => b.weak - b.resist - (a.weak - a.resist))
    .slice(0, 4), [roster])
  const upcoming = useMemo(() => {
    const total = state.teams.length * totalRounds
    return Array.from({ length: Math.min(state.teams.length + 2, total - state.currentTurn + 1) }, (_, i) => {
      const turn = state.currentTurn + i
      return { turn, seat: (snakeOrderForTurn(turn, state.teams.length) ?? 1) - 1 }
    })
  }, [state.currentTurn, state.teams.length, totalRounds])
  const filterCount = [maxCost, tier, speed, role, sort !== 'best' ? sort : ''].filter(Boolean).length
  const filtered = !!(query || type || filterCount)
  // Why rows are greyed out. Legality is by price, so the dearest legal Pokemon is the most this pick can cost.
  const limitNote = useMemo(() => {
    if (slotsLeft === 0) return 'Your team is full.'
    const legal = state.pool.filter((p) => legalIds.has(p.id))
    if (legal.length === state.pool.length - drafted.size) return null
    if (state.tiers) {
      const open = new Set(legal.map((p) => getPokemonTier(p.cost, state.tiers!)?.name))
      return `Open tiers: ${state.tiers.filter((t) => open.has(t.name)).map((t) => t.name).join(', ')}. Your other tier slots are full.`
    }
    if (slotsLeft === 1) return `Max ${userTeam.budgetRemaining} pts for your last pick.`
    return `Max ${Math.max(...legal.map((p) => p.cost))} pts (keeping points for ${slotsLeft - 1} more pick${slotsLeft === 2 ? '' : 's'}).`
  }, [state.pool, state.tiers, legalIds, drafted, slotsLeft, userTeam.budgetRemaining])
  const noneLegal = slotsLeft > 0 && visible.length > 0 && !visible.some((p) => legalIds.has(p.id))

  const resetFilters = () => {
    setQuery(''); setType(''); setMaxCost(''); setTier(''); setSpeed(''); setRole(''); setSort('best'); setLimit(PAGE)
  }

  const confirmPick = () => {
    if (!pending || !userTurn || !legalIds.has(pending)) return
    onStateChange(applyPick(state, pending))
    setPending(null)
    // A new search for the next pick; the type and other filters stay.
    setQuery('')
    setLimit(PAGE)
  }

  const toggleQueue = (id: string) => {
    onStateChange({ ...state, queue: queue.includes(id) ? queue.filter((q) => q !== id) : [...queue, id] })
  }
  const moveQueued = (index: number, by: -1 | 1) => {
    const next = [...queue]
    const target = index + by
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    onStateChange({ ...state, queue: next })
  }

  const shown = visible.slice(0, limit)
  // Enter opens the same confirm step a click does; a second Enter on it confirms.
  const highlighted = usePoolKeyboard({
    ids: shown.map((p) => p.id),
    containerRef: poolScroll,
    searchId: 'mock-pool-search',
    query,
    onClearQuery: () => { setQuery(''); setLimit(PAGE) },
    onSelect: (id) => {
      if (pending && (!id || id === pending)) confirmPick()
      else if (id && userTurn && legalIds.has(id)) setPending(id)
    },
    onQueue: (id) => { if (!queue.includes(id)) toggleQueue(id) },
    onClearSelection: () => { setPending(null); return !!pending },
    onHelp: () => setHelpOpen(true),
    enabled: !done,
  })
  const highlightedMon = highlighted ? byId.get(highlighted) : null

  const undo = () => {
    const previous = undoLastUserPick(state)
    if (previous) { setPending(null); onStateChange(previous) }
  }

  const pendingMon = pending ? byId.get(pending) : null
  // The box opens above the pool. Focus goes to it, not to its button: a held Enter would confirm at once.
  useEffect(() => { if (pending) confirmBox.current?.focus({ preventScroll: true }) }, [pending])
  const priceLabel = (cost: number) => tierOf(cost) ?? `${cost} pts`

  const queuePanel = (
    <section aria-label="Queue" className="mt-4 border-t pt-3">
      <h3 className="text-sm font-semibold">Queue ({queue.length})</h3>
      {queue.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">Queue Pokémon from the pool to plan picks. With a timer, the first legal one is drafted when time runs out.</p>
      ) : (
        <ol className="mt-2 space-y-1">
          {queue.map((id, i) => {
            const p = byId.get(id)
            if (!p) return null
            return (
              <li key={id} className={cn('flex flex-wrap items-center gap-1 text-sm', !legalIds.has(id) && 'opacity-60')}>
                <span className="w-5 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="h-7 w-7 object-contain" />
                {/* No min-w-0: the longest word keeps its width and the buttons go to the next line instead. */}
                <span className="flex-1">{formatPokemonName(p.name)}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{priceLabel(p.cost)}</span>
                <span className="ml-auto flex gap-1">
                <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Move ${formatPokemonName(p.name)} up`} disabled={i === 0} onClick={() => moveQueued(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Move ${formatPokemonName(p.name)} down`} disabled={i === queue.length - 1} onClick={() => moveQueued(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Remove ${formatPokemonName(p.name)} from queue`} onClick={() => toggleQueue(id)}><X className="h-4 w-4" /></Button>
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )

  return (
    <div ref={board} data-mock-board className="space-y-3">
      {notice && <p className="rounded-xl border bg-muted/50 px-4 py-2 text-sm">{notice}</p>}

      <div className="sticky top-[var(--app-header-height,56px)] z-20 space-y-2 bg-background py-2">
        <div className="relative">
        <div
          role="status"
          aria-live="polite"
          data-user-turn={userTurn || undefined}
          className={cn(
            'flex items-center justify-between gap-1 rounded-xl border px-3 py-2 sm:gap-3 sm:px-4 sm:py-3',
            userTurn && 'ring-2 ring-primary border-primary',
          )}
        >
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Round {Math.min(round, totalRounds)} of {totalRounds} · Pick {Math.min(state.currentTurn, state.teams.length * totalRounds)}</p>
            <p className="font-semibold">
              {done ? 'Draft complete' : userTurn ? 'Your pick' : `${onClock?.name} is picking…`}
            </p>
            {!done && !userTurn && untilMine != null && (
              <p className="text-xs text-muted-foreground" data-testid="picks-until-turn">{untilMine === 1 ? '1 pick until your turn' : `${untilMine} picks until your turn`}</p>
            )}
          </div>
          <div className={cn('flex shrink-0 items-center gap-1 sm:gap-2', pendingMon && 'invisible')}>
            {!state.tiers && <span className="text-sm tabular-nums lg:hidden">{userTeam.budgetRemaining} pts</span>}
            {userTurn && timer > 0 && <Badge variant="outline" aria-label="Seconds left">{secondsLeft}s</Badge>}
            {roster.length > 0 && (
              <Button variant="ghost" size="sm" className="h-11 px-2" onClick={undo} aria-label="Undo my last pick">
                <Undo2 className="h-4 w-4 sm:mr-1" aria-hidden="true" /><span className="hidden sm:inline">Undo</span>
              </Button>
            )}
            <HotkeyHelp open={helpOpen} onOpenChange={setHelpOpen} />
            {onQuit && <Button variant="ghost" size="sm" className="h-11 px-2" aria-expanded={confirmQuit} onClick={() => setConfirmQuit((v) => !v)}>Quit</Button>}
          </div>
        </div>
        {/* Over the turn box, so the list below stays where the visitor tapped it. */}
        {pendingMon && (
          <div ref={confirmBox} tabIndex={-1} role="group" aria-label="Confirm pick" aria-describedby="confirm-pick-text" className="absolute inset-x-0 top-0 z-10 flex min-h-full items-center justify-between gap-2 rounded-xl border border-primary bg-card px-3 py-2 max-[359px]:px-2">
            <div className="flex min-w-0 items-center gap-2">
              <PokemonSprite pokemonId={pendingMon.id} pokemonName={pendingMon.name} className="h-9 w-9 shrink-0 object-contain max-sm:hidden" lazy={false} />
              <p id="confirm-pick-text" className="min-w-0 break-words text-xs leading-tight sm:text-sm">
                Draft <strong>{formatPokemonName(pendingMon.name)}</strong> for {priceLabel(pendingMon.cost)}
                {!state.tiers && <span className="text-muted-foreground"> · {userTeam.budgetRemaining - pendingMon.cost} pts left</span>}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {timer > 0 && <Badge variant="outline" aria-label="Seconds left">{secondsLeft}s</Badge>}
              <Button variant="outline" size="sm" className="h-11 max-[359px]:px-2" onClick={() => {
                setPending(null)
                poolScroll.current?.querySelector<HTMLElement>(`[data-pool-id="${pendingMon.id}"] button`)?.focus({ preventScroll: true })
              }}>Cancel</Button>
              <Button size="sm" className="h-11 max-[359px]:px-2" onClick={confirmPick}>Confirm pick</Button>
            </div>
          </div>
        )}
        </div>

        {confirmQuit && onQuit && (
          <div role="group" aria-label="Quit mock draft" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/60 px-3 py-2">
            <p className="text-sm">Quit this mock draft? Your picks are not kept.</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-11" onClick={() => setConfirmQuit(false)}>Keep drafting</Button>
              <Button variant="destructive" size="sm" className="h-11" onClick={onQuit}>Quit draft</Button>
            </div>
          </div>
        )}

        <div role="group" aria-label="Mock draft views" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 lg:hidden">
          {(['pool', 'team', 'feed'] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={panel === view}
              className={cn(
                'min-h-11 touch-manipulation rounded-lg text-sm font-medium',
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

        {panel !== 'team' && (
          <div data-testid="mini-roster" className="flex items-center gap-2 lg:hidden">
            <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden" role="group" aria-label={`Your team: ${roster.length} of ${totalRounds}`}>
              {Array.from({ length: totalRounds }, (_, i) => roster[i]
                ? <PokemonSprite key={roster[i].id} pokemonId={roster[i].id} pokemonName={roster[i].name} className="h-7 w-7 shrink-0 object-contain" lazy={false} />
                : <span key={'empty' + i} className="h-7 w-7 shrink-0 rounded-full border border-dashed" aria-hidden="true" />)}
            </div>
            {avgPerSlot != null && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">avg {avgPerSlot}/slot</span>}
          </div>
        )}

        {/* Inside the sticky bar: below it, scrolling cut the pills in half behind the bar. */}
        {!done && (
          <ol aria-label="Draft order" tabIndex={0} className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:thin]">
            {upcoming.map(({ turn, seat: s }) => (
              <li key={turn} aria-current={turn === state.currentTurn ? 'step' : undefined}
                className={cn('shrink-0 rounded-lg border px-2 py-1 text-xs tabular-nums',
                  s === userSeat ? 'border-primary bg-primary text-primary-foreground font-semibold' : 'bg-card',
                  turn === state.currentTurn && s !== userSeat && 'ring-2 ring-inset ring-foreground/30')}>
                #{turn} {state.teams[s].name}
              </li>
            ))}
          </ol>
        )}
      </div>

      <TeamNeeds variant="strip" className="lg:hidden" roster={roster} prepData={prepData} formatId={state.config.formatId} />

      <div className={cn('grid-cols-1 gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_320px]', panel === 'feed' ? 'hidden' : 'grid')}>
        <div className={cn('min-w-0 space-y-4 lg:order-2', panel !== 'team' && 'hidden lg:block')}>
        <TeamNeeds variant="card" className="hidden lg:block" roster={roster} prepData={prepData} formatId={state.config.formatId} />
        <Card className="min-w-0">
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap justify-between gap-1 text-base">
              <span>Your team ({roster.length}/{totalRounds})</span>
              {!state.tiers && <span data-testid="mock-budget">{userTeam.budgetRemaining} pts left</span>}
            </CardTitle>
            {avgPerSlot != null && (
              <p className="text-xs text-muted-foreground" data-testid="avg-per-slot">Average {avgPerSlot} pts for each of {slotsLeft} open slot{slotsLeft === 1 ? '' : 's'}</p>
            )}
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
                    <span className="text-muted-foreground">{priceLabel(p.cost)}</span>
                  </li>
                ))}
              </ul>
            )}
            {roster.length > 0 && (
              <section aria-label="Type weaknesses" className="mt-3">
                <h3 className="text-xs font-semibold text-muted-foreground">Weak spots</h3>
                {weakSpots.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No type hits more of your team than it resists.</p>
                ) : (
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {weakSpots.map((r) => (
                      <li key={r.type} className="rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase" style={{ backgroundColor: getTypeColor(r.type), color: getTypeTextColor(r.type) }}
                        title={`${r.weak} weak, ${r.resist} resist`}>
                        {r.type} {r.weak}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            {state.tiers && (
              <p className="mt-3 text-xs text-muted-foreground">
                Slots: {state.tiers.filter((t) => t.slotsPerTeam > 0).map((t) => `${t.name} x${t.slotsPerTeam}`).join(' · ')}
              </p>
            )}
            {queuePanel}
          </CardContent>
        </Card>
        </div>

        <Card className={cn('min-w-0 lg:order-1', panel !== 'pool' && 'hidden lg:block')}>
          <CardHeader className="pb-2 space-y-2">
            <CardTitle className="text-base">Available Pokémon</CardTitle>
            {limitNote && <p data-testid="pick-limit" className="text-xs text-muted-foreground">{limitNote}</p>}
            <div className="flex gap-2">
              <Input id="mock-pool-search" name="q" autoComplete="off" aria-label="Search Pokémon" placeholder="Name or ability" className="h-11 md:h-11 min-w-0 flex-1 text-base md:text-sm" value={query}
                onChange={(e) => { setQuery(e.target.value); setLimit(PAGE) }} />
              <select
                id="mock-pool-type" name="type"
                aria-label="Filter by type"
                value={type}
                onChange={(e) => { setType(e.target.value); setLimit(PAGE) }}
                className="h-11 w-28 shrink-0 rounded-md border bg-background px-2 text-base capitalize md:text-sm"
              >
                <option value="">All types</option>
                {types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <Button type="button" variant="outline" className={cn('h-11 shrink-0 px-2', filterCount > 0 && 'border-primary text-primary')}
                aria-expanded={filtersOpen} aria-controls="mock-pool-filters" aria-label={filterCount ? `Filters (${filterCount} active)` : 'Filters'}
                onClick={() => setFiltersOpen((v) => !v)}>
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                {filterCount > 0 && <span className="ml-1 tabular-nums">{filterCount}</span>}
              </Button>
            </div>
            {filtersOpen && (
              <div id="mock-pool-filters" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <select id="mock-pool-sort" name="sort" aria-label="Sort Pokémon" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={SELECT}>
                  {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
                {state.tiers ? (
                  <select id="mock-pool-tier" name="tier" aria-label="Filter by tier" value={tier} onChange={(e) => { setTier(e.target.value); setLimit(PAGE) }} className={SELECT}>
                    <option value="">All tiers</option>
                    {state.tiers.map((t) => <option key={t.name} value={t.name}>{t.name} tier</option>)}
                  </select>
                ) : (
                  <Input id="mock-pool-max-cost" name="maxCost" type="number" inputMode="numeric" min={0} aria-label="Maximum points" placeholder="Max pts"
                    value={maxCost} onChange={(e) => { setMaxCost(e.target.value); setLimit(PAGE) }} className="h-11 text-base md:text-sm" />
                )}
                <select id="mock-pool-speed" name="speed" aria-label="Filter by speed" value={speed} onChange={(e) => { setSpeed(e.target.value as Speed); setLimit(PAGE) }} className={SELECT}>
                  {SPEEDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
                <select id="mock-pool-role" name="role" aria-label="Filter by role" value={role} onChange={(e) => { setRole(e.target.value as Role); setLimit(PAGE) }} className={SELECT}>
                  {ROLES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
              </div>
            )}
          </CardHeader>
          <CardContent>
            {/* Fixed height: bot picks remove rows inside this box, so the page never jumps. */}
            <span aria-live="polite" className="sr-only">{highlightedMon ? `${formatPokemonName(highlightedMon.name)}, ${priceLabel(highlightedMon.cost)}` : ''}</span>
            <div ref={poolScroll} data-pool-scroll tabIndex={-1} className="focus-visible:outline-none focus-visible:ring-0 h-[52dvh] min-h-72 overflow-y-auto overscroll-contain lg:h-[min(68vh,680px)]">
              {noneLegal && (
                <div className="mb-2 rounded-lg border bg-muted/50 px-3 py-3 text-center text-sm">
                  <p className="font-semibold">{state.tiers ? 'Nothing here fits your open tiers' : 'Nothing affordable here'}</p>
                  <Button variant="outline" size="sm" className="mt-2 h-11" onClick={resetFilters}>Clear filters</Button>
                </div>
              )}
              <ul className="divide-y">
                {shown.map((p, row) => {
                  const legal = legalIds.has(p.id)
                  const queued = queue.includes(p.id)
                  const name = formatPokemonName(p.name)
                  return (
                    <li key={p.id} data-pool-id={p.id} data-highlighted={highlighted === p.id || undefined}
                      // Rows below the first screen skip layout and paint until they are scrolled near.
                      className={cn('flex items-stretch gap-1 rounded-lg', row >= EAGER_POOL_ROWS && '[content-visibility:auto] [contain-intrinsic-size:auto_5rem]', highlighted === p.id && 'bg-primary/10 ring-2 ring-inset ring-primary')}>
                      <button
                        type="button"
                        onClick={() => setPending(p.id)}
                        disabled={!userTurn || !legal}
                        aria-label={[`Draft ${name}`, priceLabel(p.cost), p.types.join(' and '), p.speed != null && `Speed ${p.speed}`, `BST ${p.bst}`].filter(Boolean).join(', ')}
                        aria-pressed={pending === p.id}
                        className={cn(
                          'flex min-w-0 flex-1 touch-manipulation items-center gap-3 rounded-lg px-1 py-2 text-left',
                          userTurn && legal ? 'hover:bg-muted' : 'cursor-default',
                          pending === p.id && 'bg-primary/10',
                          !legal && 'opacity-50',
                        )}
                      >
                        {/* Rows in the first screen load at once: lazy loading inside this scroll box left them blank after a filter change.
                            In the server's HTML all are small and lazy: GIFs there came before the stylesheet and held up the scripts. */}
                        <PokemonSprite pokemonId={p.id} pokemonName={p.name} className="w-10 h-10 shrink-0 object-contain" lazy={row >= EAGER_POOL_ROWS || !started} small={!started} />
                        <span className="flex-1 min-w-0">
                          <span className="block break-words text-sm font-medium sm:text-base">{name}</span>
                          <span className="flex flex-wrap items-center gap-1">
                            {p.types.map((t) => (
                              <span key={t} className="rounded px-1.5 text-[10px] uppercase" style={{ backgroundColor: getTypeColor(t), color: getTypeTextColor(t) }}>{t}</span>
                            ))}
                            <span className="text-[11px] tabular-nums text-muted-foreground">
                              {p.speed != null && <>Spe {p.speed} · </>}BST {p.bst}
                            </span>
                          </span>
                          {!!p.abilities?.length && (
                            <span className="block break-words text-[11px] text-muted-foreground">{p.abilities.join(' / ')}</span>
                          )}
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <span className="text-sm tabular-nums">{priceLabel(p.cost)}</span>
                          {userTurn && legal && <span aria-hidden="true" className="rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">Draft</span>}
                        </span>
                      </button>
                      <Button type="button" variant={queued ? 'secondary' : 'ghost'} size="icon"
                        className="h-auto min-h-11 w-11 shrink-0 touch-manipulation self-stretch"
                        aria-pressed={queued}
                        aria-label={queued ? `Remove ${name} from queue` : `Queue ${name}`}
                        onClick={() => toggleQueue(p.id)}>
                        <ListPlus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </li>
                  )
                })}
              </ul>
              {visible.length === 0 && (
                <div className="py-4 text-center text-sm text-muted-foreground">
                  <p>No Pokémon match.</p>
                  {filtered && (
                    <Button variant="link" className="min-h-11" onClick={resetFilters}>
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
            </div>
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
