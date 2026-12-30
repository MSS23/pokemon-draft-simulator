/** The account control at the top right is never an empty circle. */
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const auth = vi.hoisted(() => ({ user: null as unknown, loading: false }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@clerk/nextjs', () => ({ UserButton: ({ fallback }: { fallback: ReactNode }) => <button aria-label="Open user menu" data-has-fallback={!!fallback} /> }))
vi.mock('@/components/layout/MobileSidebar', () => ({ MobileSidebar: () => null }))

import { Header } from '@/components/layout/Header'

afterEach(cleanup)
const initial = () => document.querySelector('[data-header-initial]')?.textContent
const show = (state: Partial<typeof auth>) => { Object.assign(auth, { user: null, loading: false }, state); render(<Header />) }

it('signed in without a photo: my initial over the account button', () => {
  show({ user: { id: 'u1', user_metadata: { username: 'misty', has_photo: false } } })
  expect(initial()).toBe('M')
  expect(screen.getByRole('button', { name: 'Open user menu' })).toBeVisible()
})

it('signed in with a photo: the photo, and the initial only until it loads', () => {
  show({ user: { id: 'u1', user_metadata: { username: 'misty', has_photo: true } } })
  expect(initial()).toBeUndefined()
  expect(screen.getByRole('button', { name: 'Open user menu' })).toHaveAttribute('data-has-fallback', 'true')
})

it('signed out: Sign In', () => {
  show({})
  expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/sign-in')
  expect(screen.queryByRole('link', { name: 'Account' })).toBeNull()
})

it('not known yet: a person icon that opens the account page', () => {
  show({ loading: true })
  const link = screen.getByRole('link', { name: 'Account' })
  expect(link).toHaveAttribute('href', '/profile')
  expect(link.querySelector('svg')).not.toBeNull()
})
