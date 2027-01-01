import { useState, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render as rtlRender, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MockSetup } from '@/components/mock-draft/MockSetup'
import { MOCK_DEFAULTS } from '@/lib/mock-draft/quick'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { MockRecap } from '@/components/mock-draft/MockRecap'
import { minimumFillBudget, suggestedBudget } from '@/lib/seo/format-content'
import { createMockDraft, isComplete, type MockDraftState, type MockPokemon } from '@/lib/mock-draft/engine'

// MockRecap's Team HQ panel reads the dex index and movepools through React Query.
const render = (ui: ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
)

const TYPES = ['fire', 'water', 'grass', 'electric']
const pool: MockPokemon[] = Array.from({ length: 50 }, (_, i) => ({
  id: String(i + 1),
  name: `Mon${i + 1}`,
  types: [TYPES[i % 4]],
  cost: [4, 7, 10, 15, 20][i % 5],
  bst: 300 + (i % 5) * 50,
}))

function Harness({ initial, onDone }: { initial: MockDraftState; onDone: (s: MockDraftState) => void }) {
  const [state, setState] = useState(initial)
  if (isComplete(state)) {
    onDone(state)
    return <MockRecap state={state} onTryAgain={() => {}} />
  }
  return <MockBoard state={state} onStateChange={setState} />
}

describe('mock draft flow', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('setup starts with the documented defaults', () => {
    const onStart = vi.fn()
    render(<MockSetup onStart={onStart} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start mock draft' }))
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({
      formatId: 'vgc-reg-md', draftType: 'points', teams: 8, rosterSize: 8, budget: 100, timerSeconds: 0, userSeat: 'random',
    }))
    expect(MOCK_DEFAULTS.formatId).toBe('vgc-reg-md')
  })

  it('defaults the budget to the suggested value for the pool and notes a budget below the minimum', () => {
    const costs = [...pool, ...pool].map((p) => p.cost) // 100 Pokemon: enough for 8 x 8
    const onStart = vi.fn()
    render(<MockSetup onStart={onStart} poolCosts={costs} />)
    const input = screen.getByLabelText('Budget per team') as HTMLInputElement
    const suggested = suggestedBudget(costs, 8, 8)!
    expect(input.value).toBe(String(suggested))
    expect(screen.queryByText(/some rosters cannot fill/)).toBeNull()
    fireEvent.change(input, { target: { value: '20' } })
    expect(screen.getByText(new RegExp(`Below ${minimumFillBudget(costs, 8, 8)} points some rosters cannot fill`))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Start mock draft' }))
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ budget: 20 }))
  })

  it('user picks on their turn, bots answer after a delay, and the recap offers export and a real draft', async () => {
    const initial = createMockDraft(
      { formatId: 'vgc-reg-mc', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 0, seed: 5 },
      pool,
    )
    let final: MockDraftState | null = null
    render(<Harness initial={initial} onDone={(s) => { final = s }} />)

    for (let guard = 0; guard < 200 && !final; guard++) {
      const status = screen.queryByRole('status')
      if (status?.textContent?.includes('Your pick')) {
        expect(status.getAttribute('data-user-turn')).toBe('true')
        const enabled = screen.getAllByRole('button', { name: /^Draft / }).find((b) => !(b as HTMLButtonElement).disabled)!
        fireEvent.click(enabled)
        fireEvent.click(screen.getByRole('button', { name: 'Confirm pick' }))
      } else {
        // Nothing happens before 400 ms; every bot pick lands by 800 ms.
        await act(async () => { vi.advanceTimersByTime(399) })
        await act(async () => { vi.advanceTimersByTime(401) })
      }
    }

    expect(final).not.toBeNull()
    const done = final as unknown as MockDraftState
    expect(done.teams.every((t) => t.picks.length === 6 && t.budgetRemaining >= 0)).toBe(true)
    const steps = within(screen.getByRole('navigation', { name: 'Next steps' }))
    expect(steps.getByRole('button', { name: 'Export roster (species only)' })).toBeTruthy()
    expect(steps.getByRole('link', { name: 'Run this draft with friends' }).getAttribute('href')).toBe('/create-draft?format=vgc-reg-mc')
    expect(steps.getByText(/Build sets and Prep Week 1 need a real draft/)).toBeTruthy()
    expect(steps.getByRole('link', { name: 'Try them in the demo league' }).getAttribute('href')).toBe('/demo/pallet-town/prep')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('bots wait at least 400 ms before picking', async () => {
    const initial = createMockDraft(
      { formatId: 'x', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 3, seed: 1 },
      pool,
    )
    const onChange = vi.fn()
    render(<MockBoard state={initial} onStateChange={onChange} />)
    await act(async () => { vi.advanceTimersByTime(399) })
    expect(onChange).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(401) })
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
