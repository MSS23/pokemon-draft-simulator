/** Clerk's script can be blocked and then never answers: no page may wait for it without end. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'

const auth = vi.hoisted(() => ({ user: null, loading: true }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams('code=ABC123') }))
vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({}) }))

import DashboardPage from '@/app/dashboard/page'
import CreateTournamentPage from '@/app/create-tournament/page'
import JoinTournamentPage from '@/app/join-tournament/page'
import SettingsPage from '@/app/settings/page'
import { CreateDraft } from '@/app/create-draft/CreateDraft'
import { JoinDraftForm } from '@/app/join-draft/JoinDraftForm'

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('fetch', vi.fn(async () => new Response('{"maxTeams":4,"currentTeams":1}'))) })
afterEach(() => { vi.useRealTimers() })
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it.each([
  ['dashboard', () => <DashboardPage />], ['create-tournament', () => <CreateTournamentPage />], ['join-tournament', () => <JoinTournamentPage />],
  ['settings', () => <SettingsPage />], ['create-draft', () => <CreateDraft signedIn={null} />],
])('%s says so and offers a reload', async (_, page) => {
  render(page())
  await wait(5_000)
  expect(screen.queryByRole('alert')).toBeNull()
  await wait(6_000)
  expect(screen.getByRole('alert')).toHaveTextContent('sign-in service does not answer')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
})

it('join-draft falls back to the invite card with its sign-in links', async () => {
  render(<JoinDraftForm />)
  await wait(11_000)
  expect(screen.getByRole('link', { name: /I have an account/ })).toHaveAttribute('href', '/sign-in?redirect_url=%2Fjoin-draft%3Fcode%3DABC123')
})
