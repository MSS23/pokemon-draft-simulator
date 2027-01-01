import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const { drafts, leagues, query } = vi.hoisted(() => ({ drafts: vi.fn(), leagues: vi.fn(), query: { value: '' } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(query.value) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/draft-service', () => ({ DraftService: { getPublicDrafts: drafts } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getPublicLeagues: leagues } }))

import WatchDraftsPage from '@/app/watch-drafts/page'

it.each([
  ['drafts', '', drafts, 'No Live Drafts Right Now'],
  ['leagues', 'tab=leagues', leagues, 'No Public Leagues Found'],
])('a failed load of %s is an error with Try again, not an empty list', async (what, tab, load, empty) => {
  query.value = tab
  drafts.mockReset().mockResolvedValue([])
  leagues.mockReset().mockResolvedValue([])
  load.mockRejectedValue(new Error('offline'))
  render(<WatchDraftsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent(`Could not load public ${what}`)
  expect(screen.queryByText(empty)).toBeNull()
  load.mockResolvedValue([])
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(empty)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})
