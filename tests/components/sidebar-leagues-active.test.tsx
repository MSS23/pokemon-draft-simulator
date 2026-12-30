import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const nav = vi.hoisted(() => ({ path: '/dashboard', query: '' }))
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', user_metadata: {} }, signOut: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))

import { Sidebar } from '@/components/layout/Sidebar'

afterEach(cleanup)
const current = (path: string, query = '') => {
  Object.assign(nav, { path, query })
  render(<Sidebar />)
  const names = screen.getAllByRole('link').filter(l => l.getAttribute('aria-current') === 'page').map(l => l.textContent)
  cleanup()
  return names
}

it('marks exactly one of Dashboard and Leagues as the current page', () => {
  expect(current('/dashboard', 'view=leagues')).toEqual(['Leagues'])
  expect(current('/dashboard')).toEqual(['Dashboard'])
  expect(current('/dashboard', 'view=tournaments')).toEqual(['Dashboard'])
  expect(current('/history', 'view=leagues')).toEqual(['History'])
})

it('offers no Join Draft in a room you are spectating', () => {
  Object.assign(nav, { path: '/spectate/abc123', query: '' })
  render(<Sidebar />)
  expect(screen.queryByRole('link', { name: 'Join Draft' })).toBeNull()
  cleanup()
  Object.assign(nav, { path: '/lobby' })
  render(<Sidebar />)
  expect(screen.getByRole('link', { name: 'Join Draft' })).toBeVisible()
})
