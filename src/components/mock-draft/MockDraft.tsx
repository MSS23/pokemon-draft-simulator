'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { initialPracticeSlot } from '@/lib/mock-draft/slot'
import { suggestedBudget } from '@/lib/seo/format-content'
import { MOCK_DEFAULTS, MockSetup } from '@/components/mock-draft/MockSetup'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { MockRecap } from '@/components/mock-draft/MockRecap'
import { usePrepData } from '@/hooks/usePrepData'
import { getPrepRules } from '@/lib/prep/format-rules'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { analytics } from '@/lib/analytics'
import { cn } from '@/lib/utils'
import { DEFAULT_FORMAT, isFormatOffered } from '@/lib/formats'
import { HIDE_WHILE_RESTORING, setRestoring, SHOW_WHILE_RESTORING } from '@/lib/restoring'
import { MOCK_STORAGE_KEY as STORAGE_KEY } from '@/lib/mock-draft/slot'
import {
  createMockDraft,
  MOCK_LIMITS,
  isComplete,
  minimumMockBudget,
  newSeed,
  restoreMockDraft,
  type MockDraftConfig,
  type MockDraftState,
  type MockPokemon,
} from '@/lib/mock-draft/engine'

interface SavedMock {
  setup: MockDraftConfig
  state: MockDraftState
  startedAt: number
  notice: string | null
  completedTracked: boolean
}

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

const toMockPool = (pokemon: Awaited<ReturnType<typeof fetchPokemonForFormat>>): MockPokemon[] =>
  pokemon.map((p) => ({
    id: p.id, name: p.name, types: p.types.map((t) => t.name), cost: p.cost, bst: p.stats?.total ?? 0,
    ...(p.stats && {
      speed: p.stats.speed, attack: p.stats.attack, specialAttack: p.stats.specialAttack,
      bulk: p.stats.hp + p.stats.defense + p.stats.specialDefense,
    }),
    abilities: p.abilities ?? [],
  }))

/** Points drafts need enough budget for every roster to fill; raise it if not. */
function fitBudget(config: MockDraftConfig, pool: MockPokemon[]): { config: MockDraftConfig; notice: string | null } {
  if (config.draftType !== 'points') return { config, notice: null }
  const min = minimumMockBudget(pool, config.teams, config.rosterSize)
  if (config.budget >= min) return { config, notice: null }
  return {
    config: { ...config, budget: min },
    notice: `Budget raised from ${config.budget} to ${min} so every team can fill ${config.rosterSize} slots in this format.`,
  }
}

/** `slot` and `instant` (?quick=1 or ?start=1) come from the URL, so the server renders the setup form a plain visit opens with. */
export function MockDraft({ slot = null, instant = false }: { slot?: string | null; instant?: boolean }) {
  const [saved, setSaved] = useState<SavedMock | null>(null)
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

  useEffect(() => {
    let live = true
    loadPool(setupFormat)
      .then((pool) => { if (live) setSetupPool({ formatId: setupFormat, costs: pool.map((p) => p.cost) }) })
      .catch(() => { /* start() reports load errors */ })
    return () => { live = false }
  }, [setupFormat, loadPool])

  const commit = useCallback((next: SavedMock | null) => {
    savedRef.current = next
    setSaved(next)
    save(next)
  }, [])

  const begin = useCallback((setup: MockDraftConfig, pool: MockPokemon[]) => {
    const { config, notice } = fitBudget(setup, pool)
    const state = createMockDraft(config, pool)
    commit({ setup, state, startedAt: Date.now(), notice, completedTracked: false })
    analytics.mockStarted({ formatId: config.formatId, teams: config.teams })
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

    loadPool(MOCK_DEFAULTS.formatId).then(pool => {
      if (!live) return
      const previous = loadSaved()
      if (resumable(previous)) return readyWith(previous)
      const { teams, rosterSize } = MOCK_DEFAULTS
      const budget = suggestedBudget(pool.map(p => p.cost), teams, rosterSize)
      begin({
        ...MOCK_DEFAULTS,
        budget: budget ?? minimumMockBudget(pool, teams, rosterSize),
        userSeat: Number(seat) - 1,
        seed: newSeed(),
      }, pool)
      readyWith(savedRef.current)
    }).catch(err => {
      if (!live) return
      setError(err instanceof Error ? err.message : 'Could not start practice. Please try again.')
      readyWith(loadSaved())
    })
    return () => { live = false }
  }, [begin, commit, loadPool])

  const start = async (setup: MockDraftConfig) => {
    setBusy(true)
    setError(null)
    try {
      begin(setup, await loadPool(setup.formatId))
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
      begin({ ...saved.setup, seed: newSeed() }, saved.state.pool)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the mock draft.')
      commit(null)
    }
  }

  const quit = () => commit(null)
  const page = useRef<HTMLDivElement>(null)
  const stage = !ready && instant ? 'loading' : !saved ? 'setup' : isComplete(saved.state) ? 'recap' : 'board'

  const lastStage = useRef(stage)

  useEffect(() => {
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
        {!ready && <p role="status" className={cn('text-muted-foreground', !instant && SHOW_WHILE_RESTORING)}>Preparing your draft…</p>}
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
        ) : isComplete(saved.state) ? (
          <MockRecap state={saved.state} onTryAgain={tryAgain} onRunForReal={() => analytics.mockToRealClicked()} />
        ) : (
          <MockBoard state={saved.state} prepData={prepData} onStateChange={onStateChange} notice={saved.notice} onQuit={quit} />
        )}
      </div>
    </SidebarLayout>
  )
}
