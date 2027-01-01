'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useState } from 'react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { PbSetup, type PbSetupValues } from '@/components/picks-bans/PbSetup'
import { loadFailed } from '@/components/ui/load-failed'
import { createRoom, joinRoom, roomErrorText } from '@/components/picks-bans/usePbRoom'
import { DEFAULT_FORMAT } from '@/lib/formats'
import { newSeed } from '@/lib/mock-draft/engine'
import { isPbFormat, PB_NAME_MAX } from '@/lib/picks-bans/catalog'
import { createSeries, restoreSeries, VGC_STANDARD, type SeriesState } from '@/lib/picks-bans/engine'
import type { RoomView } from '@/lib/picks-bans/rooms-server'

/** Bump the suffix when the stored shape changes; old saves are then ignored. */
const PRACTICE_KEY = 'vgc-draft:practice:v1'
const SETUP_KEY = 'vgc-draft:setup:v1'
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

const setRoomParam = (code: string | null) =>
  window.history.replaceState(window.history.state, '', code ? `/vgc-draft?room=${code}` : '/vgc-draft')

function Loading({ text }: { text: string }) {
  return <p role="status" className="text-muted-foreground">{text}</p>
}

// The board, its pool and the bot load when a series opens: the setup screen needs none of them.
const loading = () => <Loading text="Preparing your draft…" />
const Practice = dynamic(() => import('@/components/picks-bans/PbSeries').then((m) => m.Practice, loadFailed), { loading })
const Room = dynamic(() => import('@/components/picks-bans/PbSeries').then((m) => m.Room, loadFailed), { loading })

const savePractice = (state: SeriesState) => writeJson(PRACTICE_KEY, state)

/**
 * /vgc-draft. The setup screen is in the server's HTML, so it shows before the scripts arrive. Anything saved in
 * this browser is read after hydration. With an invite (`roomCode`) the server sends a loading line instead.
 */
export function VgcDraft({ roomCode = null }: { roomCode?: string | null }) {
  const [view, setView] = useState<View>({ kind: roomCode ? 'loading' : 'setup' })
  const [setup, setSetup] = useState<PbSetupValues>(DEFAULTS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setSetup(loadSetup())
    if (roomCode) return setView({ kind: 'room', code: roomCode, initial: null })
    const practice = loadPractice()
    if (practice) setView({ kind: 'practice', state: practice })
    // The address the page was opened with; later room changes come from this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      <div className="page-wide space-y-4">
        <div className="space-y-1">
          <h1 className="page-title">1v1 VGC Draft</h1>
          {view.kind === 'setup' && (
            <p className="text-sm text-muted-foreground">Picks and bans for two players. Practise against a bot or send a friend a room code. No account needed.</p>
          )}
        </div>
        {view.kind === 'loading' ? <Loading text="Preparing your draft…" />
          : view.kind === 'setup' ? (
            <PbSetup initial={setup} busy={busy} error={error}
              onPractice={(values) => { remember(values); startPractice(values) }} onCreate={onCreate} onJoin={onJoin} />
          ) : view.kind === 'practice' ? (
            <Practice key={view.state.seed} initial={view.state} onChange={savePractice} onQuit={() => { writeJson(PRACTICE_KEY, null); toSetup() }} />
          ) : (
            <Room key={view.code} code={view.code} initial={view.initial} defaultName={setup.name}
              onLeave={toSetup} onPractice={() => startPractice(setup)} />
          )}
      </div>
    </SidebarLayout>
  )
}
