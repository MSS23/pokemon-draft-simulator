import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CreateDraft } from '@/app/create-draft/CreateDraft'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams('format=vgc-reg-mc'),
}))
const auth = vi.hoisted(() => ({ user: null, loading: false }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: async () => [] }))

// Clerk still loading is the server render: the card is in the HTML, so it paints before any script runs.
it.each([false, true])('offers a signed-out visitor sign-up first, then sign-in, then a mock draft (Clerk loading: %s)', (loading) => {
  auth.loading = loading
  render(<CreateDraft signedIn={false} />)
  const back = '?redirect_url=%2Fcreate-draft%3Fformat%3Dvgc-reg-mc'
  expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Create free account', `/sign-up${back}`],
    ['Sign in', `/sign-in${back}`],
    ['Try a mock draft', '/mock-draft'],
  ])
})
