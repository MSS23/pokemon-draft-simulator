import type { ComponentType, ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/** A league page nobody signed out may read sends the visitor to sign in and back to the same page. */
const { nav, auth, getLeague } = vi.hoisted(() => ({
  nav: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  auth: { user: null as { id: string } | null, loading: true },
  getLeague: vi.fn(async (): Promise<unknown> => null),
}))
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'L', matchId: 'M' }), useRouter: () => nav, usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/lib/supabase', () => ({ supabase: null, prepareRealtimeAuth: vi.fn() }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: async () => ({ userId: 'guest-1' }) } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeague, getFullSchedule: async () => [], isLeagueCommissioner: async () => false } }))
vi.mock('@/lib/league-stats-service', () => ({ LeagueStatsService: { getLeaguePokemonStats: async () => [] } }))

import LeagueLayout from '@/app/league/[id]/layout'

const PAGES: Record<string, () => Promise<{ default: ComponentType }>> = {
  '/league/L/schedule': () => import('@/app/league/[id]/schedule/page'),
  '/league/L/trades': () => import('@/app/league/[id]/trades/page'),
  '/league/L/weekly-results': () => import('@/app/league/[id]/weekly-results/page'),
  '/league/L/free-agents?need=speed': () => import('@/app/league/[id]/free-agents/page'),
  '/league/L/stats': () => import('@/app/league/[id]/stats/page'),
  '/league/L/matchup/M': () => import('@/app/league/[id]/matchup/[matchId]/page'),
  '/league/L/matchup/M/score': () => import('@/app/league/[id]/matchup/[matchId]/score/page'),
}

const clerk = (session: object | null) => { (window as unknown as { Clerk?: object }).Clerk = session ? { session } : undefined }
// `loading` stays true at first: with Clerk blocked or down the page must not wait for it, or a public league never opens.
beforeEach(() => { vi.clearAllMocks(); clerk(null); Object.assign(auth, { user: null, loading: true }) })
afterEach(() => { cleanup(); clerk(null); window.history.replaceState(null, '', '/') })

async function open(path: string) {
  window.history.replaceState(null, '', path)
  const { default: Page } = await PAGES[path]()
  const client = new QueryClient()
  const page = () => <QueryClientProvider client={client}><LeagueLayout><Page /></LeagueLayout></QueryClientProvider>
  const { rerender } = render(page())
  return () => rerender(page())
}
const settle = () => new Promise(done => setTimeout(done, 20))

it.each(Object.keys(PAGES))('%s loads without waiting for Clerk and keeps the target', async path => {
  await open(path)
  await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(`/sign-in?redirect_url=${encodeURIComponent(path)}`))
  cleanup()
  nav.replace.mockClear()
  auth.user = { id: 'user_1' }
  await open(path)
  await waitFor(() => expect(nav.replace).toHaveBeenCalledExactlyOnceWith('/dashboard'))
}, 30_000)

it.each(Object.keys(PAGES))('%s: a signed-out answer that arrives after sign-in moves nobody, and the page reads again', async path => {
  const answers: ((league: unknown) => void)[] = []
  getLeague.mockImplementation(() => new Promise(done => { answers.push(done) }))
  const update = await open(path)
  await waitFor(() => expect(answers).toHaveLength(1))

  // Clerk has the session a moment before the page has the user.
  clerk({ id: 'sess_1' })
  if (path.endsWith('schedule')) { answers[0](null); await settle(); expect(nav.replace).not.toHaveBeenCalled() }

  Object.assign(auth, { user: { id: 'user_1' }, loading: false })
  update()
  await waitFor(() => expect(answers).toHaveLength(2))
  answers[0](null)
  await settle()
  expect(nav.replace).not.toHaveBeenCalled()
  answers[1](null)
  await waitFor(() => expect(nav.replace).toHaveBeenCalledExactlyOnceWith('/dashboard'))
  getLeague.mockImplementation(async () => null)
}, 30_000)
