import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const nav = vi.hoisted(() => ({ path: '/dashboard' }))
vi.mock('next/navigation', () => ({ usePathname: () => nav.path, useSearchParams: () => new URLSearchParams() }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }))

import { Sidebar } from '@/components/layout/Sidebar'

afterEach(cleanup)

it('offers no Join with code in a room you are spectating', () => {
  nav.path = '/spectate/abc123'
  render(<Sidebar />)
  expect(screen.queryByRole('link', { name: 'Join with code' })).toBeNull()
  cleanup()
  nav.path = '/lobby'
  render(<Sidebar />)
  expect(screen.getByRole('link', { name: 'Join with code' })).toHaveAttribute('href', '/join-draft')
})
