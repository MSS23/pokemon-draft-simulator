import { afterEach, expect, it, vi } from 'vitest'
import { render as rtlRender, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { CreateDraftForm } from '@/app/create-draft/CreateDraftForm'
import JoinTournamentPage from '@/app/join-tournament/page'

// The root layout wraps every page in QueryProvider; the create-draft rule editors use react-query.
const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/contexts/AuthContext', () => {
  const user = { id: 'player', email: 'trainer@example.com', user_metadata: {} }
  return { useAuth: () => ({ user, loading: false }) }
})
vi.mock('@/components/layout/SidebarLayout', () => ({
  SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('@/lib/pokemon-api', () => ({
  fetchPokemonForFormat: async () => Array.from({ length: 250 }, () => ({ cost: 1 })),
}))

afterEach(() => vi.unstubAllGlobals())

it('lets the host type multi-digit settings one digit at a time', async () => {
  vi.stubGlobal('scrollTo', vi.fn())
  const user = userEvent.setup()
  render(<CreateDraftForm />)
  const next = () => screen.getByRole('button', { name: 'Next' })
  await user.click(screen.getByRole('button', { name: 'Custom Draft' }))
  await user.click(screen.getByRole('button', { name: 'Points Draft' }))
  await user.click(next())
  await user.type(screen.getByLabelText('Team Name'), 'Indigo')
  for (const name of ['Number of teams', 'Pokemon per team']) {
    const input = screen.getByRole('textbox', { name })
    await user.clear(input)
    await user.type(input, '1')
    expect(next()).toBeDisabled()
    await user.type(input, '2')
    expect(input).toHaveValue('12')
    expect(next()).toBeEnabled()
  }
  await user.click(next())
  const budget = screen.getByRole('textbox', { name: 'Budget per team in points' })
  await user.clear(budget)
  await user.type(budget, '100')
  expect(budget).toHaveValue('100')
})

it('only enables tournament entry for a complete alphanumeric room code', async () => {
  const user = userEvent.setup()
  render(<JoinTournamentPage />)
  const code = screen.getByLabelText('Room Code')
  const submit = screen.getByRole('button', { name: 'Join Tournament' })
  await user.type(code, 'abc12')
  expect(submit).toBeDisabled()
  await user.type(code, '!')
  expect(submit).toBeDisabled()
  await user.type(code, '{Backspace}3')
  expect(code).toHaveValue('ABC123')
  expect(submit).toBeEnabled()
})

it('offers Quick Draft and Custom Draft before revealing specialist presets', async () => {
  vi.stubGlobal('scrollTo', vi.fn())
  const user = userEvent.setup()
  render(<CreateDraftForm />)
  expect(screen.getByRole('button', { name: /Quick Draft/ })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Custom Draft' })).toBeVisible()
  expect(screen.queryByRole('button', { name: /League Season/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'More options' }))
  await user.click(screen.getByRole('button', { name: /League Season/ }))
  expect(screen.getByLabelText('Number of teams')).toHaveValue('8')
})
