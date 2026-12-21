import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { usePrepState } from '@/components/prep/usePrepState'

const key = 'prep:draft:league:user_123:sets:home'
afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('fetches over empty legacy defaults and saves consecutive functional changes at the loaded revision', async () => {
  localStorage.setItem(key, '[]')
  const api = vi.fn().mockResolvedValueOnce(Response.json({ book: { value: ['a'] }, version: 4 }))
    .mockResolvedValueOnce(Response.json({ book: { value: ['a','b','c'] }, version: 5 }))
  vi.stubGlobal('fetch', api)
  const { result } = renderHook(() => usePrepState<string[]>(key, []))
  await waitFor(() => expect(result.current[0]).toEqual(['a']))
  expect(api.mock.calls[0][0]).toBe('/api/user/prep?key=' + encodeURIComponent(key))
  act(() => {
    result.current[1](prev => [...prev, 'b'])
    result.current[1](prev => [...prev, 'c'])
  })
  await waitFor(() => expect(result.current[2].status).toBe('saved'))
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ key, version: 4, book: { value: ['a','b','c'] } })
})

it('migrates legacy data safely, isolates account changes and leaves guests local', async () => {
  localStorage.setItem(key, '["mine"]')
  const api = vi.fn().mockResolvedValueOnce(Response.json({ book: { value: ['other'] }, version: 2 }, {status:409}))
  vi.stubGlobal('fetch', api)
  const { result, rerender } = renderHook(k => usePrepState<string[]>(k, []), { initialProps: key })
  await waitFor(() => expect(result.current[2].status).toBe('conflict'))
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ key, version: 0, book: { value: ['mine'] } })
  expect(result.current[0]).toEqual(['mine'])
  act(() => result.current[2].resolve(false))
  expect(result.current[0]).toEqual(['other'])
  const guest = key.replace('user_123','guest')
  rerender(guest)
  expect(result.current[0]).toEqual([])
  act(() => result.current[1](['guest']))
  expect(localStorage.getItem(guest)).toBe('["guest"]')
  expect(api).toHaveBeenCalledTimes(1)
})

it('recovers from a transient read failure without replacing local data', async () => {
  const api = vi.fn().mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(Response.json({ book: { value: ['recovered'] }, version: 1 }))
  vi.stubGlobal('fetch', api)
  const { result } = renderHook(() => usePrepState<string[]>(key, []))
  await waitFor(() => expect(result.current[0]).toEqual(['recovered']), { timeout: 2500 })
  expect(api).toHaveBeenCalledTimes(2)
})
