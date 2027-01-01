'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { initialPracticeSlot } from '@/lib/mock-draft/slot'
import { MOCK_DEFAULTS, newMock, quickMock, toMockPool, type SavedMock } from '@/lib/mock-draft/quick'
import { MockSetup } from '@/components/mock-draft/MockSetup'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { usePrepData } from '@/hooks/usePrepData'
import { getPrepRules } from '@/lib/prep/format-rules'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { Button } from '@/components/ui/button'
import { analytics } from '@/lib/analytics'
import { cn } from '@/lib/utils'
import { DEFAULT_FORMAT, isFormatOffered } from '@/lib/formats'
import { HIDE_WHILE_RESTORING, setRestoring, SHOW_WHILE_RESTORING } from '@/lib/restoring'
import { MOCK_STORAGE_KEY as STORAGE_KEY } from '@/lib/mock-draft/slot'
import {
  MOCK_LIMITS,
  isComplete,
  newSeed,
  restoreMockDraft,
  type MockDraftConfig,
  type MockDraftState,
  type MockPokemon,
} from '@/lib/mock-draft/engine'

/** The saved mock, rebuilt and validated; null (and the caller clears the key) when missing or malformed. */
function loadSaved(): SavedMock | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const saved = JSON.parse(raw) as Partial<SavedMock> | null
    const state = restoreMockDraft(saved?.state)
    if (!saved || !state) return null
    // Retry settings come from the validated config; only the user's original
    // seat choice ('random' or a valid seat) and pre-fit budget are kept.
    const prior = (saved.setup && typeof saved.setup === 'object' ? saved.setup : {}) as Partial<MockDraftConfig>
    const seatOk = prior.userSeat === 'random' ||
      (Number.isInteger(prior.userSeat) && (prior.userSeat as number) >= 0 && (prior.userSeat as number) < state.config.teams)
    const budgetOk = Number.isInteger(prior.budget) && (prior.budget as number) >= MOCK_LIMITS.budget.min && (prior.budget as number) <= MOCK_LIMITS.budget.max
    const setup: MockDraftConfig = {
      ...state.config,
      userSeat: seatOk ? prior.userSeat as MockDraftConfig['userSeat'] : state.config.userSeat,
      budget: budgetOk ? prior.budget as number : state.config.budget,
    }
    return {
      setup,
      state,
      startedAt: typeof saved.startedAt === 'number' ? saved.startedAt : Date.now(),
      notice: typeof saved.notice === 'string' ? saved.notice : null,
      completedTracked: saved.completedTracked === true,
    }
  } catch {
    return null
  }
}

function save(saved: SavedMock | null) {
  try {
    if (saved) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch { /* storage full or blocked: the mock still works, it just won't resume */ }
}

// The results bring grades, share cards and Team HQ, which nobody needs before the last pick.
const loadRecap = () => import('@/components/mock-draft/MockRecap').then((m) => m.MockRecap)

/**
 * `slot` and `instant` (?quick=1 or ?start=1) come from the URL, so the server renders what the visit opens with: the
 * setup form, or the board of `starter`, a new mock that a saved one still replaces before paint.
 */
export function MockDraft({ slot = null, instant = false, starter = null }: { slot?: string | null; instant?: boolean; starter?: SavedMock | null }) {
  const [saved, setSaved] = useState<SavedMock | null>(starter)
  const [Recap, setRecap] = useState<Awaited<ReturnType<typeof loadRecap>> | null>(null)
  const [recapFailed, setRecapFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Latest saved mock for callbacks, so side effects stay out of state updaters.
  const savedRef = useRef<SavedMock | null>(null)
  // Pools by format, loaded when the setup format changes (static files, no Supabase).
  const pools = useRef(new Map<string, Promise<MockPokemon[]>>())
  const [setupFormat, setSetupFormat] = useState<string>(DEFAULT_FORMAT)
  const [setupPool, setSetupPool] = useState<{ formatId: string; costs: number[] } | null>(null)

  const loadPool = useCallback((formatId: string) => {
    let pending = pools.current.get(formatId)
    if (!pending) {
      pending = fetchPokemonForFormat(formatId).then(toMockPool)
      pending.catch(() => pools.current.delete(formatId))
      pools.current.set(formatId, pending)
    }
    return pending
  }, [])

  const playing = !!saved
  useEffect(() => {
    if (playing) return // no form on screen that needs the prices
    let live = true
    loadPool(setupFormat)
      .then((pool) => { if (live) setSetupPool({ formatId: setupFormat, costs: pool.map((p) => p.cost) }) })
      .catch(() => { /* start() reports load errors */ })
    return () => { live = false }
  }, [playing, setupFormat, loadPool])

  const commit = useCallback((next: SavedMock | null) => {
    savedRef.current = next
    setSaved(next)
    save(next)
  }, [])

  const begin = useCallback((mock: SavedMock) => {
    commit(mock)
    analytics.mockStarted({ formatId: mock.setup.formatId, teams: mock.setup.teams })
  }, [commit])

  // Before paint, so a saved mock never shows the setup form first.
  useLayoutEffect(() => {
    let live = true
    const restored = loadSaved()
    const url = new URL(window.location.href)
    // ?quick=1 (home page): straight into a draft with the defaults; a finished mock makes way for a new one.
    const quick = url.searchParams.get('quick') === '1'
    const instant = quick || url.searchParams.get('start') === '1'
    const slot = initialPracticeSlot(url.searchParams.get('slot'))
    const seat = quick && slot === 'random' ? '1' : slot
    const resumable = (draft: SavedMock | null) => draft !== null && !(quick && isComplete(draft.state))

    function readyWith(draft: SavedMock | null) {
      if (instant) {
        url.searchParams.delete('start')
        url.searchParams.delete('quick')
        window.history.replaceState(window.history.state, '', url.href)
      }
      if (!draft || draft !== savedRef.current) commit(draft)
      if (draft && isFormatOffered(draft.setup.formatId)) setSetupFormat(draft.setup.formatId)
      setReady(true)
      setRestoring(false)
    }

    if (resumable(restored) || !instant || seat === 'random') {
      readyWith(restored)
      return
    }

    if (starter) {
      begin({ ...starter, startedAt: Date.now() })
      readyWith(savedRef.current)
      return
    }

    loadPool(MOCK_DEFAULTS.formatId).then(pool => {
      if (!live) return
      const previous = loadSaved()
      if (resumable(previous)) return readyWith(previous)
      begin(quickMock(pool, seat))
      readyWith(savedRef.current)
    }).catch(err => {
      if (!live) return
      setError(err instanceof Error ? err.message : 'Could not start practice. Please try again.')
      readyWith(loadSaved())
    })
    return () => { live = false }
  }, [begin, commit, loadPool, starter])

  const start = async (setup: MockDraftConfig) => {
    setBusy(true)
    setError(null)
    try {
      begin(newMock(setup, await loadPool(setup.formatId)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the mock draft.')
    } finally {
      setBusy(false)
    }
  }

  // Movepools for the team needs roles load after the first pick, when there is something to check.
  const { data: prepData } = usePrepData(!!saved?.state.teams.some(t => t.isUser && t.picks.length > 0), getPrepRules(saved?.state.config.formatId).dataSource)

  const onStateChange = useCallback((state: MockDraftState) => {
    const prev = savedRef.current
    if (!prev) return
    const next = { ...prev, state }
    if (isComplete(state) && !prev.completedTracked) {
      next.completedTracked = true
      analytics.mockCompleted({ durationSec: Math.round((Date.now() - prev.startedAt) / 1000) })
    }
    commit(next)
  }, [commit])

  const tryAgain = () => {
    if (!saved) return
    // Hidden formats: a saved mock stays playable, a new one starts from setup.
    if (!isFormatOffered(saved.setup.formatId)) {
      commit(null)
      setError('This format is no longer offered for new drafts. Choose another one.')
      return
    }
    try {
      begin(newMock({ ...saved.setup, seed: newSeed() }, saved.state.pool))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the mock draft.')
      commit(null)
    }
  }

  const quit = () => commit(null)
  const page = useRef<HTMLDivElement>(null)
  const finished = !!saved && isComplete(saved.state)
  const stage = !saved ? (!ready && instant ? 'loading' : 'setup') : !finished ? 'board' : Recap ? 'recap' : 'recap-loading'

  const openRecap = useCallback(() => {
    setRecapFailed(false)
    loadRecap().then((component) => setRecap(() => component)).catch(() => setRecapFailed(true))
  }, [])
  // After the first picks, so the results are there when the draft ends; once more at the end if that failed.
  const wantRecap = finished ? 'now' : saved && saved.state.picks.length >= saved.state.teams.length ? 'soon' : null
  useEffect(() => { if (wantRecap) openRecap() }, [wantRecap, openRecap])

  const lastStage = useRef(stage)

  useEffect(() => {
    if (stage === 'recap-loading') return
    // Not for the form that is already on screen: the visitor may have scrolled before React started.
    if (stage !== 'loading' && stage !== lastStage.current) page.current?.scrollIntoView?.({ block: 'start' })
    // The board and its focused button are gone, so focus moves to the results.
    if (stage === 'recap' && lastStage.current === 'board') document.getElementById('mock-results')?.focus({ preventScroll: true })
    lastStage.current = stage
  }, [stage])

  return (
    <SidebarLayout>
      <div ref={page} className="page-container space-y-4">
        <h1 className="page-title">Mock Draft</h1>
        {!ready && <p role="status" className={cn('text-muted-foreground', stage !== 'loading' && SHOW_WHILE_RESTORING)}>Preparing your draft…</p>}
        {stage === 'loading' ? null : !saved ? (
          <div className={HIDE_WHILE_RESTORING}>
            <MockSetup
              initialSeat={initialPracticeSlot(slot)}
              onStart={start}
              busy={busy}
              error={error}
              formatId={setupFormat}
              onFormatChange={setSetupFormat}
              poolCosts={setupPool?.formatId === setupFormat ? setupPool.costs : null}
            />
          </div>
        ) : Recap && finished ? (
          <Recap state={saved.state} onTryAgain={tryAgain} onRunForReal={() => analytics.mockToRealClicked()} />
        ) : finished ? (
          <div role="status" className="text-muted-foreground">
            {recapFailed
              ? <p>Your results could not be loaded. Your draft is saved. <Button variant="outline" className="ml-2 h-11" onClick={openRecap}>Try again</Button></p>
              : <p>Preparing your results…</p>}
          </div>
        ) : (
          <div className={HIDE_WHILE_RESTORING}>
            {/* By seed: a saved mock that replaces the starter gets a board of its own. */}
            <MockBoard key={saved.state.config.seed} state={saved.state} prepData={prepData} onStateChange={onStateChange} notice={saved.notice} onQuit={quit} />
          </div>
        )}
      </div>
    </SidebarLayout>
  )
}
