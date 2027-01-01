/** /player/<id> is open to anyone, so a league made from a private draft must not show there. */
import type { ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PlayerPage from '@/app/player/[userId]/page'

const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, failTeams: false, sent: [] as unknown[], hidden: false, failProfile: false, visibility: { data: 'private' as string | null, error: null as { code: string } | null } }))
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
  return { supabase: { rpc: async () => mocks.visibility, from: (table: string) => {
    // RLS gives no rows of a hidden player, as for an id that does not exist.
    let rows = mocks.hidden && /^user_/.test(table) ? [] : tables[table]
    const result = () => {
      if (table === 'teams' && mocks.failTeams) return { data: null, error: { message: 'down' } }
      mocks.sent.push(...rows)
      return { data: rows, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q,
      in: (c: string, v: unknown[]) => { rows = rows.filter(r => v.includes(r[c])); return q },
      eq: (c: string, v: unknown) => { rows = rows.filter(r => !(c in r) || r[c] === v); return q },
      maybeSingle: async () => mocks.failProfile ? { data: null, error: { message: 'down' } } : { data: rows[0] ?? null, error: null },
      then: (done: (v: unknown) => unknown) => Promise.resolve(result()).then(done),
    }
    return q
  } } }
})

beforeEach(() => { Object.assign(mocks, { user: null, failTeams: false, sent: [], hidden: false, failProfile: false, visibility: { data: 'private', error: null } }) })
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

it('shows a hidden player as not found, without a name, and forgets what the last account saw', async () => {
  const { rerender } = render(<PlayerPage />)
  expect(await screen.findByRole('heading', { name: 'Ash' })).toBeVisible()
  Object.assign(mocks, { hidden: true, user: { id: 'stranger' } })
  rerender(<PlayerPage />)
  expect(await screen.findByRole('heading', { name: 'Player not found' })).toBeVisible()
  expect(document.body).not.toHaveTextContent('Ash')
})

it('says the page failed to load, not that the player does not exist', async () => {
  mocks.failProfile = true
  render(<PlayerPage />)
  expect(await screen.findByText(/Could not load this player/)).toBeVisible()
  expect(screen.queryByText('Player not found')).toBeNull()
})

it.each([
  ['private', null, 'Only you can see this page.'],
  ['league_only', null, 'Only you and signed-in people who share a draft or league with you can see this page.'],
  ['public', null, 'Anyone with the link can see this page.'],
  [null, { code: 'PGRST202' }, 'Anyone with the link can see this page.'], // 071 not applied: nothing is enforced
  [null, { code: '57014' }, 'Could not check who can see this page.'],
])('tells the player who can see the page (%s %o)', async (data, error, text) => {
  Object.assign(mocks, { user: { id: 'ash' }, visibility: { data, error } })
  render(<PlayerPage />)
  expect(await screen.findByText(new RegExp(text))).toBeVisible()
})

it('tells a visitor nothing about the setting', async () => {
  render(<PlayerPage />)
  expect(await screen.findByText('Open League')).toBeVisible()
  expect(screen.queryByText(/can see this page/)).toBeNull()
})

it('has the same metadata for every id, without a name, and is not indexed', async () => {
  const layout = await import('@/app/player/[userId]/layout')
  expect(layout.metadata).toMatchObject({ title: 'Player profile', robots: { index: false, follow: false } })
  expect(layout).not.toHaveProperty('generateMetadata')
})
