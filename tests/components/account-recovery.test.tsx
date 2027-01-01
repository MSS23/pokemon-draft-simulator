import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import DashboardPage from '@/app/dashboard/page'
import HistoryPage from '@/app/history/page'
const mocks = vi.hoisted(() => ({ fail: true, standings: vi.fn(), user: { id: 'user-1', email: 'player@example.com', user_metadata: {} } }))
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> } }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('@/components/auth/AuthModal', () => ({ AuthModal: () => null }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getUpcomingMatches: async () => [], getUserLeagueStandings: mocks.standings } }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => {
 const query = { select: () => query, eq: () => query, is: () => query, order: () => query, limit: () => query,
 then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: mocks.fail ? { message: 'private database error' } : null }).then(resolve) }
 return query
} } }))
describe('account page recovery', () => {
 beforeEach(() => { mocks.fail = false; mocks.standings.mockReset().mockResolvedValue([]) })
 it('dashboard surfaces failed league data and retry recovers', async () => {
  mocks.standings.mockRejectedValue(new Error('offline'))
  render(<DashboardPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your leagues and matches.')
  // The drafts did load, so the page itself stays.
  expect(screen.queryByText('Could not load your dashboard')).toBeNull()
  mocks.standings.mockResolvedValue([])
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  await waitFor(() => expect(mocks.standings).toHaveBeenCalledTimes(2))
 })
 it('history surfaces query errors instead of an empty history and recovers', async () => {
  mocks.fail = true
  render(<HistoryPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your history')
  expect(screen.queryByText('private database error')).toBeNull()
  mocks.fail = false
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
 })
})
