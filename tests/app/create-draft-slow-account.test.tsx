import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreateDraftForm } from '@/app/create-draft/CreateDraftForm'

// The server said "signed in"; Clerk answers later.
const auth = vi.hoisted(() => ({ user: null as null | object, loading: true }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: async () => Array.from({ length: 250 }, () => ({ cost: 1 })) }))
beforeEach(() => { Object.assign(auth, { user: null, loading: true }); vi.stubGlobal('scrollTo', vi.fn()) })

const client = new QueryClient()
const form = () => <QueryClientProvider client={client}><CreateDraftForm /></QueryClientProvider>
const clerkAnswers = () => Object.assign(auth, { user: { id: 'ash', user_metadata: { display_name: 'Ash Ketchum' } }, loading: false })
const toSetup = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Custom Draft' }))
  await user.click(screen.getByRole('button', { name: 'Points Draft' }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
}

it('a name typed before Clerk answers is kept, and the draft cannot be created until then', async () => {
  const user = userEvent.setup()
  const view = render(form())
  await toSetup(user)
  await user.type(screen.getByLabelText('Your Name'), 'Red')
  await user.type(screen.getByLabelText('Team Name'), 'Indigo')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByRole('button', { name: 'Checking your account…' })).toBeDisabled()
  clerkAnswers()
  view.rerender(form())
  expect(screen.getByRole('button', { name: 'Create Draft Room' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Back' }))
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByLabelText('Your Name')).toHaveValue('Red')
})

it('a name typed and cleared stays empty; an untouched one is filled in', async () => {
  const user = userEvent.setup()
  const view = render(form())
  await toSetup(user)
  await user.type(screen.getByLabelText('Your Name'), 'R{Backspace}')
  clerkAnswers()
  view.rerender(form())
  expect(screen.getByLabelText('Your Name')).toHaveValue('')
  view.unmount()

  Object.assign(auth, { user: null, loading: true })
  const fresh = render(form())
  await toSetup(user)
  clerkAnswers()
  fresh.rerender(form())
  expect(screen.getByLabelText('Your Name')).toHaveValue('Ash Ketchum')
})
