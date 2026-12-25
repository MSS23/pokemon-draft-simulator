import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useGameNotes } from '@/components/prep/useGameNotes'
import type { Book } from '@/components/prep/GameNotebook'

const key = 'prep:league:user_123:games:home:away:practice'
const blank: Book = { format: 3, games: [] }
const draft = { ...blank, revealed: { opponent: 'Sash' } }
const other = { ...blank, revealed: { opponent: 'Orb' } }
const response = (book: Book | null, version: number, status = 200) =>
  Response.json({ book, version }, { status })

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('only imports local notes if the account is empty and lets the user resolve stale versions', async () => {
  localStorage.setItem(key, JSON.stringify(draft))
  const api = vi.fn().mockResolvedValueOnce(response(other, 1, 409))
  vi.stubGlobal('fetch', api)
  const { result } = renderHook(() => useGameNotes(key, () => draft))
  await waitFor(() => expect(result.current.status).toBe('conflict'))
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ key, version: 0, book: draft })
  expect(result.current.book).toEqual(draft)
  act(() => result.current.resolve(false))
  expect(result.current.book).toEqual(other)
  expect(api).toHaveBeenCalledTimes(1)
})

it('preserves edits made during the first read, retries after going offline and refreshes on focus', async () => {
  let finish!: (value: Response) => void
  const api = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve }))
    .mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(response(draft, 1))
    .mockResolvedValueOnce(response(other, 2))
  vi.stubGlobal('fetch', api)
  const { result } = renderHook(() => useGameNotes(key, () => blank))
  act(() => result.current.save(draft))
  finish(response(null, 0))
  await waitFor(() => expect(result.current.status).toBe('error'))
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ dirty: true, version: 0, book: draft })
  act(() => { window.dispatchEvent(new Event('online')) })
  await waitFor(() => expect(result.current.status).toBe('saved'))
  expect(result.current.book).toEqual(draft)
  act(() => { window.dispatchEvent(new Event('focus')) })
  await waitFor(() => expect(result.current.book).toEqual(other))
})

it('never sends guest notes to the account API', () => {
  const api = vi.fn()
  vi.stubGlobal('fetch', api)
  const { result, unmount } = renderHook(() => useGameNotes(key.replace('user_123', 'guest'), () => blank))
  act(() => result.current.save(draft))
  unmount()
  expect(api).not.toHaveBeenCalled()
})
