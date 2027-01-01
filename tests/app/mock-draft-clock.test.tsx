import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MockDraft } from '@/components/mock-draft/MockDraft'
import { createMockDraft, type MockPokemon } from '@/lib/mock-draft/engine'

vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/pokemon-api', async (original) => ({ ...await original<typeof import('@/lib/pokemon-api')>(), fetchPokemonForFormat: async () => [] }))

const pool: MockPokemon[] = Array.from({ length: 50 }, (_, i) => ({ id: String(i + 1), name: `Mon${i + 1}`, types: ['water'], cost: 1 + (i % 5), bst: 300 + i }))
const open = async () => {
  render(<QueryClientProvider client={new QueryClient()}><MockDraft /></QueryClientProvider>)
  await act(async () => {})
}
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms) })
const clock = () => screen.getByLabelText('Seconds left').textContent

beforeEach(async () => {
  vi.useFakeTimers()
  const state = createMockDraft({ formatId: 'vgc-reg-md', draftType: 'points', teams: 4, rosterSize: 6, budget: 60, userSeat: 0, seed: 3, timerSeconds: 30 }, pool)
  window.localStorage.setItem('mock-draft:v1', JSON.stringify({ setup: state.config, state, startedAt: Date.now(), notice: null, completedTracked: false }))
  await open()
})
afterEach(() => {
  vi.useRealTimers()
  window.localStorage.clear()
})

it('queueing and reloading never give time back; the next pick gets a full clock', async () => {
  expect(clock()).toBe('30s')
  await wait(4000)
  expect(clock()).toBe('26s')

  fireEvent.click(screen.getByRole('button', { name: 'Queue Mon7' }))
  expect(clock()).toBe('26s')
  await wait(3000)
  expect(clock()).toBe('23s')

  cleanup()
  await wait(2000)
  await open()
  expect(clock()).toBe('21s')

  // Time runs out: the Pokemon queued mid-countdown is drafted.
  await wait(21_000)
  expect(within(screen.getByRole('list', { name: 'Pick feed' })).getAllByRole('listitem').at(-1)).toHaveTextContent('Mon7')

  for (let i = 0; i < 20 && !screen.queryByLabelText('Seconds left'); i++) await wait(400)
  expect(clock()).toBe('30s')
  await wait(2000)
  expect(clock()).toBe('28s')
})

it('time that ran out while the page was closed counts', async () => {
  cleanup()
  await wait(60_000)
  await open()
  expect(clock()).toBe('0s')
  await wait(250)
  expect(screen.getByText('Your team (1/6)')).toBeInTheDocument()
})

it('a device clock set back restarts the pick instead of freezing it', async () => {
  cleanup()
  vi.setSystemTime(Date.now() - 3_600_000)
  await open()
  await wait(5000)
  expect(clock()).toBe('25s')
})
