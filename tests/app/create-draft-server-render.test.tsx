// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreateDraftForm } from '@/app/create-draft/CreateDraftForm'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: true }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))

it('the server can render the form for a signed-in host, before Clerk has loaded and without a browser', () => {
  const html = renderToString(<QueryClientProvider client={new QueryClient()}><CreateDraftForm /></QueryClientProvider>)
  expect(html).toContain('Create Draft Room')
  expect(html).toContain('Custom Draft')
})
