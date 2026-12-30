/** The app sidebar: one entry per destination, one current page, my leagues with what is next. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

const nav = vi.hoisted(() => ({ path: '/dashboard', query: '', user: { id: 'u1' } as { id: string } | null }))
const fetchMyLeagues = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: nav.user }) }))
vi.mock('@/lib/my-leagues', () => ({ fetchMyLeagues }))

import { Sidebar } from '@/components/layout/Sidebar'

afterEach(() => { cleanup(); nav.user = { id: 'u1' } })
const show = (path: string, query = '', count = 0, props = {}) => {
  Object.assign(nav, { path, query })
  fetchMyLeagues.mockResolvedValue(Array.from({ length: count }, (_, i) => ({ id: `L${i}`, name: `League ${i}`, href: `/league/L${i}`, line: 'Week 2 · Prep your match', needsAction: i === 0 })))
  render(<QueryClientProvider client={new QueryClient()}><Sidebar {...props} /></QueryClientProvider>)
}
const links = () => screen.getAllByRole('link')
const current = () => links().filter(l => l.getAttribute('aria-current') === 'page').map(l => l.textContent)

it.each([
  ['/dashboard', '', ['Home']],
  ['/dashboard', 'view=leagues', ['All leagues']],
  ['/dashboard', 'view=tournaments', ['Home']],
  ['/history', 'view=leagues', ['History']],
  ['/settings', '', ['Profile & settings']],
])('marks one current page on %s?%s', (path, query, expected) => {
  show(path, query)
  expect(current()).toEqual(expected)
})

it.each([['wide', {}], ['menu sheet', { onClose: vi.fn() }]])('lists every destination once (%s)', async (_name, props) => {
  show('/lobby', '', 3, props)
  await screen.findByText('League 2')
  const hrefs = links().map(l => l.getAttribute('href'))
  expect(new Set(hrefs).size).toBe(hrefs.length)
  expect(hrefs).toEqual(expect.arrayContaining(['/dashboard', '/lobby', '/dashboard?view=leagues', '/start-league', '/join-draft', '/mock-draft', '/history', '/profile']))
})

it('shows at most five leagues, their status line, and a dot only where I must act', async () => {
  show('/league/L1/trades', '', 7)
  await screen.findByText('League 0')
  const mine = links().filter(l => l.getAttribute('href')?.startsWith('/league/'))
  expect(mine).toHaveLength(5)
  expect(within(mine[0]).getByText('Week 2 · Prep your match')).toBeVisible()
  expect(screen.getAllByText('Needs your action')).toHaveLength(1)
  expect(mine[0]).toHaveTextContent('Needs your action')
  expect(mine[1]).toHaveAttribute('aria-current', 'page')
})

it('signed out: Home is the landing page, no profile, no second Sign In', () => {
  nav.user = null
  show('/')
  expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
  expect(screen.queryByRole('link', { name: /Profile|Sign in/i })).toBeNull()
  expect(fetchMyLeagues).not.toHaveBeenCalledWith(null)
})
