/** Private prep across a sign-out or an account switch: unsynced edits are kept, and no other account sees them. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

let session: { isLoaded: boolean; user: { id: string } | null }
vi.mock('@clerk/nextjs', () => ({ useUser: () => session, useClerk: () => ({}) }))

import { usePrepState } from '@/components/prep/usePrepState'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'

// The shared setup's mock cannot list its keys; this is the DOM's own Storage.
vi.stubGlobal('localStorage', new Storage())

const keyFor = (id: string) => `prep:l1:${id}:scouting:me:opp`
function Notes() {
  const { user } = useAuth()
  const [value, setValue] = usePrepState<string>(keyFor(user?.id ?? 'guest'), '')
  return <input aria-label="notes" value={value} onChange={e => setValue(e.target.value)} />
}
const as = (id: string | null) => { session = { isLoaded: true, user: id ? { id } : null }; return <AuthProvider><Notes /></AuthProvider> }
const notes = () => screen.getByLabelText<HTMLInputElement>('notes').value

afterEach(() => { cleanup(); localStorage.clear() })

it('keeps an edit that never reached the server, for its own account only', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  const { rerender } = render(as('user_a'))
  fireEvent.change(screen.getByLabelText('notes'), { target: { value: 'Scarf seen' } })
  await act(async () => rerender(as(null)))
  expect(notes()).toBe('')
  await act(async () => rerender(as('user_b')))
  expect(notes()).toBe('')
  await act(async () => rerender(as('user_a')))
  expect(notes()).toBe('Scarf seen')
})

it('a response that lands after the switch never reaches the next account', async () => {
  let answer = (_: Response) => {}
  vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('user_a')
    ? new Promise<Response>(resolve => { answer = resolve })
    : Promise.resolve(Response.json({ book: null, version: 0 }))))
  const { rerender } = render(as('user_a'))
  await act(async () => rerender(as('user_b')))
  await act(async () => answer(Response.json({ book: { value: 'private to a' }, version: 1 })))
  expect(notes()).toBe('')
  expect(localStorage.getItem(keyFor('user_b')) ?? '').not.toContain('private to a')
  await act(async () => rerender(as(null)))
  expect(notes()).toBe('')
})
