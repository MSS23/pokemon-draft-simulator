/** Who the viewer is: the account only while signed in, else the guest of this browser. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

import { useViewerId } from '@/hooks/useViewerId'

const server = (answer: object) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(answer)))
beforeEach(() => { localStorage.clear(); auth.user = null })
afterEach(() => vi.unstubAllGlobals())

it('is the guest after the session expired, not the account this browser remembers', async () => {
  localStorage.setItem('pokemon-draft-user-session', JSON.stringify({ userId: 'user_a', displayName: 'A', isAuthenticated: true }))
  server({ userId: 'guest-1', isAuthenticated: false })
  const { result } = renderHook(useViewerId)
  await waitFor(() => expect(result.current).toBe('guest-1'))
})

it('takes an account from Clerk only, never from the guest session', async () => {
  server({ userId: 'user_a', isAuthenticated: true })
  const { result, rerender } = renderHook(useViewerId)
  await act(() => new Promise(done => setTimeout(done, 20)))
  expect(fetch).toHaveBeenCalled()
  expect(result.current).toBeNull()
  auth.user = { id: 'user_a' }
  rerender()
  expect(result.current).toBe('user_a')
})
