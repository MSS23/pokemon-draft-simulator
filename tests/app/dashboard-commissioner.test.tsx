import type { ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DashboardPage from '@/app/dashboard/page'

const mocks = vi.hoisted(() => ({ user: { id: 'me', user_metadata: {} }, standings: [] as unknown[], hosts: [] as unknown[], view: 'leagues' }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(`view=${mocks.view}`) }))
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getUpcomingMatches: async () => [], getUserLeagueStandings: async () => mocks.standings } }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  let hosts = false
  const q: Record<string, unknown> = {}
  q.select = (cols: string) => { hosts = table === 'drafts' && cols === 'id, host_id'; return q }
  q.eq = q.is = q.order = q.limit = q.in = () => q
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: hosts ? mocks.hosts : [], error: null }).then(resolve)
  return q
} } }))

const standing = (leagueType: string, settings: object) => ({
  league: { id: 'L1', draftId: 'D1', name: 'Kanto Cup', leagueType, status: 'active', currentWeek: 1, totalWeeks: 7, settings },
  userTeamId: 't1', userTeamName: 'Aces', wins: 0, losses: 0, draws: 0, rank: null, currentStreak: null,
})
const crown = () => document.querySelector('.lucide-crown.text-amber-500')

async function open(leagueType: string, settings: object, hostId: string) {
  mocks.view = leagueType === 'knockout' ? 'tournaments' : 'leagues'
  mocks.standings = [standing(leagueType, settings)]
  mocks.hosts = [{ id: 'D1', host_id: hostId }]
  render(<DashboardPage />)
  await screen.findByText('Kanto Cup')
}

describe('dashboard commissioner mark', () => {
  afterEach(cleanup)

  it.each(['round_robin', 'knockout'])('marks the draft host of a %s league that names no commissioner', async type => {
    await open(type, {}, 'me')
    expect(crown()).not.toBeNull()
  })

  it('marks the named commissioner, and offers Delete to the draft host only', async () => {
    await open('round_robin', { commissionerId: 'me' }, 'host')
    expect(crown()).not.toBeNull()
    expect(screen.queryByTitle('Delete league')).toBeNull()
    cleanup()
    await open('round_robin', { commissionerId: 'deputy' }, 'me')
    expect(crown()).toBeNull()
    expect(screen.getByTitle('Delete league')).toBeInTheDocument()
  })
})
