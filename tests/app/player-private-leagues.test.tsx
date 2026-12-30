/** /player/<id> is open to anyone, so a league made from a private draft must not show there. */
import type { ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PlayerPage from '@/app/player/[userId]/page'

const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, failTeams: false, sent: [] as unknown[] }))
vi.mock('next/navigation', () => ({ useParams: () => ({ userId: 'ash' }), useRouter: () => ({ back: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/supabase', () => {
  const season = (id: string, name: string) => ({ user_id: 'ash', draft_id: `d-${id}`, league_id: id, league_name: name, league_status: 'completed', end_date: null, team_id: `t-${id}`, team_name: 'Ash', final_placement: 2, current_rank: 2, total_teams: 4, wins: 3, losses: 1, draws: 0, points_for: 0, points_against: 0 })
  const tables: Record<string, Record<string, unknown>[]> = {
    user_profiles: [{ user_id: 'ash', display_name: 'Ash' }],
    user_league_history: [season('open', 'Open League'), season('secret', 'Secret League')],
    teams: [{ owner_id: 'ash', draft_id: 'd-open', 'drafts.is_public': true }, { owner_id: 'ash', draft_id: 'd-secret', 'drafts.is_public': false }],
    picks: [],
  }
  return { supabase: { from: (table: string) => {
    let rows = tables[table]
    const result = () => {
      if (table === 'teams' && mocks.failTeams) return { data: null, error: { message: 'down' } }
      mocks.sent.push(...rows)
      return { data: rows, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q,
      in: (c: string, v: unknown[]) => { rows = rows.filter(r => v.includes(r[c])); return q },
      eq: (c: string, v: unknown) => { rows = rows.filter(r => !(c in r) || r[c] === v); return q },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve(result()).then(done),
    }
    return q
  } } }
})

beforeEach(() => { Object.assign(mocks, { user: null, failTeams: false, sent: [] }) })
afterEach(cleanup)

it('sends a visitor only the public league', async () => {
  render(<PlayerPage />)
  expect(await screen.findByText('Open League')).toBeVisible()
  expect(screen.queryByText('Secret League')).toBeNull()
  expect(document.body).toHaveTextContent('3-1')
  // Not only hidden: no response names it.
  expect(JSON.stringify(mocks.sent)).toContain('Open League')
  expect(JSON.stringify(mocks.sent)).not.toMatch(/secret/i)
})

it('shows the player both', async () => {
  mocks.user = { id: 'ash' }
  render(<PlayerPage />)
  expect(await screen.findByText('Secret League')).toBeVisible()
  expect(screen.getByText('Open League')).toBeVisible()
  expect(document.body).toHaveTextContent('6-2')
})

it('shows no league when it cannot tell which are public', async () => {
  mocks.failTeams = true
  render(<PlayerPage />)
  expect(await screen.findByText(/Could not load this player/)).toBeVisible()
  expect(screen.queryByText(/League$/)).toBeNull()
})
