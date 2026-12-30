import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import CreateDraftPage from '@/app/create-draft/page'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams('format=vgc-reg-mc'),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/pokemon-api', () => ({ fetchPokemonForFormat: async () => [] }))

it('offers a signed-out visitor sign-up first, then sign-in, then a mock draft', () => {
  render(<CreateDraftPage />)
  const back = '?redirect_url=%2Fcreate-draft%3Fformat%3Dvgc-reg-mc'
  expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Create free account', `/sign-up${back}`],
    ['Sign in', `/sign-in${back}`],
    ['Try a mock draft', '/mock-draft'],
  ])
})
