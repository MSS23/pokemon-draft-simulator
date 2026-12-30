import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const nav = vi.hoisted(() => ({ path: '/dashboard', query: '' }))
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', user_metadata: {} }, signOut: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))

import { Sidebar } from '@/components/layout/Sidebar'

afterEach(cleanup)

it('offers no Join Draft in a room you are spectating', () => {
  Object.assign(nav, { path: '/spectate/abc123', query: '' })
  render(<Sidebar />)
  expect(screen.queryByRole('link', { name: 'Join Draft' })).toBeNull()
  cleanup()
  Object.assign(nav, { path: '/lobby' })
  render(<Sidebar />)
  expect(screen.getByRole('link', { name: 'Join Draft' })).toBeVisible()
})
