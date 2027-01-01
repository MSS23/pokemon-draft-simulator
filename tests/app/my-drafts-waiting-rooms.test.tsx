import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

const h = vi.hoisted(() => ({ teams: [] as unknown[], error: null as { message: string } | null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => {
  const user = { id: 'me' }
  return { useAuth: () => ({ user, loading: false }) }
})
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/components/auth/AuthModal', () => ({ AuthModal: () => null }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getUserMatches: async () => ({ matches: [] }) } }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => {
  const q: Record<string, unknown> = { then: (r: (v: unknown) => unknown) => r(h.error ? { data: null, error: h.error } : { data: h.teams, error: null }) }
  for (const m of ['select', 'eq', 'is', 'order']) q[m] = () => q
  return q
} } }))

import MyDraftsPage from '@/app/my-drafts/page'

const team = (name: string, joined: number, updated: string, host = 'me') => ({
  id: `t-${name}`, name: 'Aces', owner_id: 'me',
  draft: { id: name, name, host_id: host, format: 'snake', status: 'setup', max_teams: 8, room_code: 'ABC123', settings: {}, updated_at: updated, teams: [{ count: joined }] },
})

it('offers a retry when the read fails, and never says there are no drafts', async () => {
  h.teams = [team('Ready', 3, '2026-12-30')]
  h.error = { message: 'timeout' }
  render(<MyDraftsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded')
  expect(screen.queryByText(/haven't joined any drafts/)).toBeNull()
  h.error = null
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Ready')).toBeVisible()
})

it('shows seats, what the host can do, and the most recent room first', async () => {
  h.teams = [team('Old', 1, '2025-01-01'), team('Ready', 3, '2026-12-30'), team('Guest', 3, '2026-06-01', 'other')]
  render(<MyDraftsPage />)
  await screen.findByText('Ready')
  expect(screen.getAllByRole('heading', { level: 3 }).map(e => e.textContent)).toEqual(['Ready', 'Guest', 'Old'])
  const card = (name: string) => within(screen.getByRole('button', { name }).closest('[class*="relative"]') as HTMLElement)
  expect(card('Ready').getByText(/Ready to start/)).toHaveTextContent('3/8 joined · Ready to start')
  expect(card('Ready').getByRole('button', { name: 'Open' })).toBeVisible()
  expect(card('Ready').queryByRole('button', { name: /copy invite link/i })).toBeNull()
  expect(card('Old').getByText(/2 or more teams/)).toHaveTextContent('1/8 joined')
  expect(card('Old').getByRole('button', { name: /copy invite link/i })).toBeVisible()
  expect(card('Guest').getByText(/Waiting for the host/)).toBeVisible()
  expect(card('Guest').queryByRole('button', { name: 'Open' })).toBeNull()
})
