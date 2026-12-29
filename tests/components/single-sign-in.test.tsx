import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false, signOut: vi.fn() }) }))
vi.mock('@clerk/nextjs', () => ({ UserButton: () => null }))
vi.mock('@/components/layout/MobileSidebar', () => ({ MobileSidebar: () => null }))

import { Header } from '@/components/layout/Header'
import { Sidebar } from '@/components/layout/Sidebar'

it('shows one Sign In button when signed out: the header, not the sidebar too', () => {
  render(<><Header /><Sidebar /></>)
  expect(screen.getAllByRole('link', { name: 'Sign In' })).toHaveLength(1)
  expect(screen.getByRole('banner')).toContainElement(screen.getByRole('link', { name: 'Sign In' }))
})
