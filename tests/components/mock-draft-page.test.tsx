import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/components/layout/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

// Native <select> stand-in for Radix Select (happy-dom cannot drive its portal).
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) => (
    <select data-testid="select" value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}))

// Reg M-D pool costs 20 each, Reg I pool costs 5 each: different suggested budgets.
const poolFor = (formatId: string) => Array.from({ length: 100 }, (_, i) => ({
  id: String(i + 1),
  name: `Mon${i + 1}`,
  types: [{ name: 'fire', color: '#000' }],
  cost: formatId === 'vgc-reg-i' || formatId === 'vgc-reg-h' ? 5 : 20,
  stats: { total: 400 + i },
}))
vi.mock('@/lib/pokemon-api', () => ({
  fetchPokemonForFormat: vi.fn(async (formatId: string) => poolFor(formatId)),
  // Recap Team HQ: no movepools in this test (the roles section shows its fallback).
  loadPrepData: vi.fn(async () => { throw new Error('not in this test') }),
}))

// The page loads the results on demand; here they are ready, so no wait depends on how fast the file compiles.
import '@/components/mock-draft/MockRecap'
import { MockDraft } from '@/components/mock-draft/MockDraft'

import { suggestedBudget } from '@/lib/seo/format-content'
import { applyPick, createMockDraft, currentSeat, legalPicks } from '@/lib/mock-draft/engine'

// The recap's Team HQ panel reads the dex index and movepools through React Query.
const render = (ui: ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
)

const KEY = 'mock-draft:v1'
const budgetInput = () => screen.getByLabelText('Budget per team') as HTMLInputElement
const formatSelect = () => screen.getAllByTestId('select')[0] as HTMLSelectElement
const costsFor = (formatId: string) => poolFor(formatId).map((p) => p.cost)

describe('/mock-draft page', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => cleanup())

  it('select format -> start -> quit keeps the chosen format and its budget', async () => {
    render(<MockDraft />)
    await waitFor(() => expect(budgetInput().value).toBe(String(suggestedBudget(costsFor('vgc-reg-md'), 8, 8))))

    fireEvent.change(formatSelect(), { target: { value: 'vgc-reg-i' } })
    const hBudget = String(suggestedBudget(costsFor('vgc-reg-i'), 8, 8))
    await waitFor(() => expect(budgetInput().value).toBe(hBudget))

    fireEvent.click(screen.getByRole('button', { name: 'Start mock draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Quit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Quit draft' }))

    expect(formatSelect().value).toBe('vgc-reg-i')
    await waitFor(() => expect(budgetInput().value).toBe(hBudget))
    expect(window.localStorage.getItem(KEY)).toBeNull()
  })

  it('discards a malformed save and removes the key', async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ setup: {}, state: { version: 1, teams: [null], pool: [], picks: [], currentTurn: 1, config: { rosterSize: 6 } } }))
    render(<MockDraft />)
    expect(await screen.findByRole('button', { name: 'Start mock draft' })).toBeTruthy()
    expect(window.localStorage.getItem(KEY)).toBeNull()
  })

  const finishedMock = (formatId: string) => {
    const pool = poolFor(formatId).map((p) => ({ id: p.id, name: p.name, types: ['fire'], cost: p.cost, bst: p.stats.total }))
    let state = createMockDraft({ formatId, draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 2, seed: 8 }, pool)
    while (currentSeat(state) != null) state = applyPick(state, legalPicks(state, currentSeat(state)!)[0].id)
    const brokenSetup = { formatId, draftType: 'points', teams: 4, rosterSize: 6, budget: 'lots' } // no userSeat
    window.localStorage.setItem(KEY, JSON.stringify({ setup: brokenSetup, state, startedAt: Date.now(), notice: null, completedTracked: true }))
  }

  it('a save with a malformed setup resumes, and Try again uses the validated settings', async () => {
    finishedMock('vgc-reg-i')
    render(<MockDraft />)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    const status = await screen.findByRole('status')
    expect(status.textContent).toMatch(/Round 1 of 6/)
    const saved = JSON.parse(window.localStorage.getItem(KEY)!)
    expect(saved.state.config).toMatchObject({ teams: 4, rosterSize: 6, budget: 100, userSeat: 2 })
    expect(saved.state.picks).toEqual([])
    expect(saved.state.config.seed).not.toBe(8)
  })

  it('Try again on a hidden format goes back to setup with the default format', async () => {
    finishedMock('vgc-reg-h')
    render(<MockDraft />)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Start mock draft' })).toBeTruthy()
    expect(screen.getByText(/no longer offered/)).toBeTruthy()
    expect(formatSelect().value).toBe('vgc-reg-md')
    expect(window.localStorage.getItem(KEY)).toBeNull()
  })

  it('moves focus to the results when the draft finishes, but not when a finished one is opened', async () => {
    finishedMock('vgc-reg-i')
    render(<MockDraft />)
    await screen.findByRole('heading', { name: 'Your team' })
    expect(document.activeElement).toBe(document.body)
    cleanup()

    const pool = poolFor('vgc-reg-i').map((p) => ({ id: p.id, name: p.name, types: ['fire'], cost: p.cost, bst: p.stats.total }))
    const setup = { formatId: 'vgc-reg-i', draftType: 'points' as const, teams: 4, rosterSize: 6, budget: 100, userSeat: 0, seed: 3 }
    let state = createMockDraft(setup, pool)
    while (state.picks.length < 23) state = applyPick(state, legalPicks(state, currentSeat(state)!)[0].id) // seat 0 has the last pick
    window.localStorage.setItem(KEY, JSON.stringify({ setup, state, startedAt: Date.now(), notice: null, completedTracked: false }))
    render(<MockDraft />)
    const row = (await screen.findAllByRole('button', { name: /^Draft / })).find((b) => !(b as HTMLButtonElement).disabled)!
    fireEvent.click(row)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pick' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your team' })).toHaveFocus())
  })

  it('resumes a valid save on the board', async () => {
    const pool = poolFor('vgc-reg-h').map((p) => ({ id: p.id, name: p.name, types: ['fire'], cost: p.cost, bst: p.stats.total }))
    const setup = { formatId: 'vgc-reg-h', draftType: 'points' as const, teams: 4, rosterSize: 6, budget: 100, userSeat: 1, seed: 3 }
    let state = createMockDraft(setup, pool)
    state = applyPick(state, legalPicks(state, currentSeat(state)!)[0].id) // seat 0 picks; user (seat 1) is up
    window.localStorage.setItem(KEY, JSON.stringify({ setup, state, startedAt: Date.now(), notice: null, completedTracked: false }))
    render(<MockDraft />)
    expect((await screen.findByRole('status')).textContent).toContain('Your pick')
    expect(screen.getByLabelText('Pick feed').textContent).toContain('Mon')
  })

  describe('?quick=1', () => {
    const mdPool = poolFor('vgc-reg-md').map((p) => ({ id: p.id, name: p.name, types: ['fire'], cost: p.cost, bst: p.stats.total }))
    const setup = { formatId: 'vgc-reg-md', draftType: 'points' as const, teams: 4, rosterSize: 6, budget: 200, userSeat: 1, seed: 3 }
    const store = (state: ReturnType<typeof createMockDraft>) => window.localStorage.setItem(KEY, JSON.stringify({ setup, state, startedAt: Date.now(), notice: null, completedTracked: true }))
    beforeEach(() => window.history.replaceState(null, '', '/mock-draft?quick=1'))
    afterEach(() => window.history.replaceState(null, '', '/mock-draft'))

    it('lands on the board with the user on the clock, and a reload does not start another', async () => {
      render(<MockDraft instant />)
      await screen.findByRole('button', { name: 'Quit' })
      expect(screen.getByRole('status').textContent).toContain('Your pick')
      expect(screen.queryByRole('button', { name: 'Start mock draft' })).toBeNull()
      expect(window.location.search).toBe('')
    })

    it('resumes a mock that is still running', async () => {
      let state = createMockDraft(setup, mdPool)
      state = applyPick(state, legalPicks(state, 0)[0].id)
      store(state)
      render(<MockDraft instant />)
      await screen.findByRole('button', { name: 'Quit' })
      expect(JSON.parse(window.localStorage.getItem(KEY)!).state.picks).toHaveLength(1)
    })

    it('starts a new one when the saved mock is finished', async () => {
      let state = createMockDraft(setup, mdPool)
      while (currentSeat(state) != null) state = applyPick(state, legalPicks(state, currentSeat(state)!)[0].id)
      store(state)
      render(<MockDraft instant />)
      await screen.findByRole('button', { name: 'Quit' })
      expect(JSON.parse(window.localStorage.getItem(KEY)!).state.picks).toEqual([])
    })
  })
})
