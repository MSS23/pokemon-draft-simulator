'use client'

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PbBoard } from '@/components/picks-bans/PbBoard'
import { PbSetup, type PbSetupValues } from '@/components/picks-bans/PbSetup'
import { createRoom, joinRoom, roomErrorText, usePbRoom } from '@/components/picks-bans/usePbRoom'
import { notify } from '@/lib/notifications'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { DEFAULT_FORMAT } from '@/lib/formats'
import { newSeed, type MockPokemon } from '@/lib/mock-draft/engine'
import { chooseBotMove } from '@/lib/picks-bans/bot'
import { isPbFormat, PB_NAME_MAX, toPbPool } from '@/lib/picks-bans/catalog'
import {
  applyAction, createSeries, currentTurn, PB_ERROR_TEXT, restoreSeries, VGC_STANDARD,
  type PbCommand, type SeriesState,
} from '@/lib/picks-bans/engine'
import type { RoomView } from '@/lib/picks-bans/rooms-server'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/room-utils'

/** Bump the suffix when the stored shape changes; old saves are then ignored. */
const PRACTICE_KEY = 'vgc-draft:practice:v1'
const SETUP_KEY = 'vgc-draft:setup:v1'
const BOT_DELAY_MS = 600
const DEFAULTS: PbSetupValues = { name: '', formatId: DEFAULT_FORMAT, bestOf: 3, mode: 'fearless' }

type View =
  | { kind: 'loading' }
  | { kind: 'setup' }
  | { kind: 'practice'; state: SeriesState }
  | { kind: 'room'; code: string; initial: RoomView | null }

function readJson(key: string): unknown {
  try { return JSON.parse(window.localStorage.getItem(key) ?? 'null') } catch { return null }
}
function writeJson(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(value))
  } catch { /* storage blocked: nothing resumes, everything else works */ }
}

/** The saved practice series, replayed through the engine; null when missing or malformed. */
function loadPractice(): SeriesState | null {
  const state = restoreSeries(readJson(PRACTICE_KEY))
  return state && isPbFormat(state.config.formatId) ? state : null
}

function loadSetup(): PbSetupValues {
  const raw = readJson(SETUP_KEY) as Partial<PbSetupValues> | null
  return {
    name: typeof raw?.name === 'string' ? raw.name.slice(0, PB_NAME_MAX) : '',
    formatId: typeof raw?.formatId === 'string' && isPbFormat(raw.formatId) ? raw.formatId : DEFAULTS.formatId,
    bestOf: raw?.bestOf === 1 || raw?.bestOf === 5 ? raw.bestOf : 3,
    mode: raw?.mode === 'standard' ? 'standard' : 'fearless',
  }
}

const pools = new Map<string, Promise<MockPokemon[]>>()
function loadPool(formatId: string): Promise<MockPokemon[]> {
  let pending = pools.get(formatId)
  if (!pending) {
    pending = fetchPokemonForFormat(formatId).then(toPbPool)
    pending.catch(() => pools.delete(formatId))
    pools.set(formatId, pending)
  }
  return pending
}

/** The regulation's pool from the static format files (no Supabase). */
function usePool(formatId: string | null) {
  const [loaded, setLoaded] = useState<{ formatId: string; pool: MockPokemon[] | null } | null>(null)
  useEffect(() => {
    if (!formatId) return
    let live = true
    loadPool(formatId)
      .then((pool) => { if (live) setLoaded({ formatId, pool }) })
      .catch(() => { if (live) setLoaded({ formatId, pool: null }) })
    return () => { live = false }
  }, [formatId])
  const current = loaded?.formatId === formatId ? loaded : null
  return { pool: current?.pool ?? null, failed: !!current && !current.pool }
}

const setRoomParam = (code: string | null) =>
  window.history.replaceState(window.history.state, '', code ? `/vgc-draft?room=${code}` : '/vgc-draft')

function Loading({ text }: { text: string }) {
  return <p role="status" className="text-muted-foreground">{text}</p>
}

function Practice({ initial, onQuit }: { initial: SeriesState; onQuit: () => void }) {
  const [state, setState] = useState(initial)
  const { pool, failed } = usePool(state.config.formatId)
  const legal = useMemo(() => new Set(pool?.map((p) => p.id) ?? []), [pool])

  useEffect(() => writeJson(PRACTICE_KEY, state), [state])

  const onCommand = (cmd: PbCommand) => {
    let result = applyAction(state, cmd, legal)
    if (!result.ok) return void notify.error(PB_ERROR_TEXT[result.error])
    // Practice: the bot confirms whatever winner the player reports.
    if (cmd.type === 'reportWinner') {
      const agreed = applyAction(result.state, { type: 'reportWinner', seat: 1, winner: cmd.winner }, legal)
      if (agreed.ok) result = agreed
    }
    setState(result.state)
  }

  const botTurn = currentTurn(state)?.seat === 1
  useEffect(() => {
    if (!pool || !botTurn) return
    const timer = window.setTimeout(() => setState((s) => {
      const turn = currentTurn(s)
      const pokemonId = turn?.seat === 1 ? chooseBotMove(s, pool) : null
      if (!turn || !pokemonId) return s
      const result = applyAction(s, { type: turn.phase, seat: 1, pokemonId }, legal)
      return result.ok ? result.state : s
    }), BOT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [state, pool, legal, botTurn])

  if (failed) return <p role="alert" className="text-destructive">Could not load the Pokémon for this regulation. Check your connection and reload.</p>
  if (!pool) return <Loading text="Loading Pokémon…" />
  return <PbBoard state={state} pool={pool} seat={0} onCommand={onCommand} queueKey="vgc-draft:queue:practice"
    onQuit={{ label: 'Quit', confirm: 'Quit this practice series? It is not kept.', run: onQuit }} />
}

function Room({ code, initial, defaultName, onLeave, onPractice }: {
  code: string
  initial: RoomView | null
  defaultName: string
  onLeave: () => void
  onPractice: () => void
}) {
  const { room, status, busy, error, join, send } = usePbRoom(code, initial)
  const { pool, failed } = usePool(room?.state.config.formatId ?? null)
  const [name, setName] = useState(defaultName)
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/vgc-draft?room=${code}`

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link)
      notify.success('Invite link copied')
    } catch {
      notify.error('Could not copy', 'Your browser blocked clipboard access.')
    }
  }
  const back = <Button variant="outline" className="h-11" onClick={onLeave}>Back to setup</Button>

  if (status === 'unavailable') {
    return (
      <div role="alert" className="space-y-3 rounded-xl border p-4">
        <p className="font-semibold">Online rooms are not available yet.</p>
        <p className="text-sm text-muted-foreground">You can still draft a full series against the practice bot.</p>
        <div className="flex flex-wrap gap-2"><Button className="h-11" onClick={onPractice}>Practice vs bot</Button>{back}</div>
      </div>
    )
  }
  if (status === 'not_found' || status === 'expired') {
    return (
      <div role="alert" className="space-y-3 rounded-xl border p-4">
        <p className="font-semibold">{status === 'expired' ? 'This room has expired.' : `Room ${code} was not found.`}</p>
        {back}
      </div>
    )
  }
  if (!room) return <Loading text="Loading room…" />

  const host = room.state.players[0].name
  const settings = `${room.state.config.bestOf === 1 ? 'Bo1' : `Bo${room.state.config.bestOf}`} · ${room.state.config.mode === 'fearless' ? 'Fearless' : 'Standard'}`
  const errorLine = error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>

  if (room.seat === null && !room.seats[1]) {
    const submit = (e: FormEvent) => {
      e.preventDefault()
      if (name.trim()) void join(name.trim())
    }
    return (
      <form onSubmit={submit} className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
        <p className="font-semibold">{host} invited you to a 1v1 draft</p>
        <p className="text-sm text-muted-foreground">Room <span className="font-mono slashed-zero">{code}</span> · {settings}</p>
        <div className="space-y-1.5">
          <Label htmlFor="pb-join-name">Your name</Label>
          <Input id="pb-join-name" name="name" autoComplete="nickname" maxLength={PB_NAME_MAX} required value={name}
            onChange={(e) => setName(e.target.value)} className="h-11 text-base md:text-sm" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="h-11" disabled={busy || !name.trim()}>Join as player 2</Button>
          {back}
        </div>
        {errorLine}
      </form>
    )
  }

  if (failed) return <p role="alert" className="text-destructive">Could not load the Pokémon for this regulation. Check your connection and reload.</p>
  if (!pool) return <Loading text="Loading Pokémon…" />

  const waiting = room.seat === 0 && !room.seats[1]
  const notice = (
    <>
      {waiting && (
        <div className="space-y-2 rounded-xl border border-primary bg-primary/5 p-3">
          <p className="font-semibold">Invite your opponent</p>
          <p className="text-sm">
            Room code <span className="font-mono text-lg font-bold tracking-widest slashed-zero">{code}</span> · {settings}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button className="h-11" onClick={copyLink}>Copy invite link</Button>
            <span className="text-sm text-muted-foreground" role="status">Waiting for your opponent to join…</span>
          </div>
        </div>
      )}
      {room.seat === null && <p className="rounded-xl border px-3 py-2 text-sm">You are watching: this room already has two players.</p>}
      {errorLine}
    </>
  )
  return (
    <PbBoard state={room.state} pool={pool} seat={room.seat} onCommand={(cmd) => void send(cmd)} busy={busy} locked={waiting}
      queueKey={`vgc-draft:queue:${code}`} notice={notice} onQuit={{ label: 'Leave', run: onLeave }} />
  )
}

export default function VgcDraftPage() {
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [setup, setSetup] = useState<PbSetupValues>(DEFAULTS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setSetup(loadSetup())
    const param = normalizeRoomCode(new URLSearchParams(window.location.search).get('room') ?? '')
    if (isValidRoomCode(param)) return setView({ kind: 'room', code: param, initial: null })
    const practice = loadPractice()
    setView(practice ? { kind: 'practice', state: practice } : { kind: 'setup' })
  }, [])

  const remember = (values: PbSetupValues) => {
    setSetup(values)
    writeJson(SETUP_KEY, values)
  }

  const startPractice = useCallback((values: PbSetupValues) => {
    const state = createSeries(
      { formatId: values.formatId, bestOf: values.bestOf, mode: values.mode, sequence: VGC_STANDARD },
      [{ name: values.name.trim() || 'You' }, { name: 'Practice bot' }],
      newSeed(),
    )
    writeJson(PRACTICE_KEY, state)
    setRoomParam(null)
    setView({ kind: 'practice', state })
  }, [])

  const enterRoom = (room: RoomView) => {
    setRoomParam(room.code)
    setView({ kind: 'room', code: room.code, initial: room })
  }

  const onCreate = async (values: PbSetupValues) => {
    remember(values)
    setBusy(true)
    setError(null)
    const { room, error: err } = await createRoom({ ...values, name: values.name.trim() })
    setBusy(false)
    if (room) enterRoom(room)
    else setError(roomErrorText(err))
  }

  const onJoin = async (code: string, name: string) => {
    remember({ ...setup, name })
    setBusy(true)
    setError(null)
    const { room, error: err } = await joinRoom(code, name)
    setBusy(false)
    if (room) enterRoom(room)
    else setError(roomErrorText(err))
  }

  const toSetup = () => {
    setRoomParam(null)
    setView({ kind: 'setup' })
  }

  return (
    <SidebarLayout>
      <div className="mx-auto w-full min-w-0 max-w-6xl space-y-4 px-3 py-4 sm:px-4 sm:py-8">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">1v1 VGC Draft</h1>
          {view.kind === 'setup' && (
            <p className="text-sm text-muted-foreground">Picks and bans for two players. Practise against a bot or send a friend a room code. No account needed.</p>
          )}
        </div>
        {view.kind === 'loading' ? <Loading text="Preparing your draft…" />
          : view.kind === 'setup' ? (
            <PbSetup initial={setup} busy={busy} error={error}
              onPractice={(values) => { remember(values); startPractice(values) }} onCreate={onCreate} onJoin={onJoin} />
          ) : view.kind === 'practice' ? (
            <Practice key={view.state.seed} initial={view.state} onQuit={() => { writeJson(PRACTICE_KEY, null); toSetup() }} />
          ) : (
            <Room key={view.code} code={view.code} initial={view.initial} defaultName={setup.name}
              onLeave={toSetup} onPractice={() => startPractice(setup)} />
          )}
      </div>
    </SidebarLayout>
  )
}
