import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { useQuery } from '@tanstack/react-query'

/** One browser, several viewers: nobody is shown an answer that row level security gave to someone else. */
const auth = vi.hoisted(() => ({ user: null as { id: string } | null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

import QueryProvider from '@/components/providers/QueryProvider'

const read = vi.fn<(key: string) => Promise<string>>()
function Show({ name }: { name: string }) {
  const { data } = useQuery({ queryKey: [name, 'L'], queryFn: () => read(name) })
  return <p data-testid={name}>{data ?? 'loading'}</p>
}
const page = (key: string) => <QueryProvider><div key={key}><Show name="league-teams" /></div><Show name="match-history" /><Show name="pokemon" /></QueryProvider>
const shown = (name: string) => screen.getByTestId(name).textContent
afterEach(() => { cleanup(); read.mockReset(); auth.user = null })

it.each([['another account', { id: 'b' }], ['signing out', null]])('drops the last viewer\'s answers on %s', async (_, next) => {
  auth.user = { id: 'a' }
  read.mockImplementation(async name => `${name} for a`)
  const { rerender } = render(page('a'))
  await waitFor(() => expect(shown('match-history')).toBe('match-history for a'))
  await waitFor(() => expect(shown('league-teams')).toBe('league-teams for a'))

  read.mockClear()
  read.mockImplementation(async name => `${name} for the next`)
  auth.user = next
  rerender(page('next'))
  expect(shown('league-teams')).toBe('loading')
  expect(shown('match-history')).toBe('loading')
  await waitFor(() => expect(shown('league-teams')).toBe('league-teams for the next'))
  await waitFor(() => expect(shown('match-history')).toBe('match-history for the next'))
  expect(shown('pokemon')).toBe('pokemon for a')
  expect(read).not.toHaveBeenCalledWith('pokemon')
})

it('ignores an answer that was still on its way when the viewer changed', async () => {
  const answers: ((value: string) => void)[] = []
  read.mockImplementation(name => name === 'pokemon' ? Promise.resolve('p') : new Promise(done => { answers.push(done) }))
  const { rerender } = render(page('visitor'))
  await waitFor(() => expect(answers).toHaveLength(2))
  auth.user = { id: 'a' }
  rerender(page('a'))
  await waitFor(() => expect(answers).toHaveLength(4))
  await act(async () => { answers[0]('old'); answers[1]('old') })
  expect([shown('league-teams'), shown('match-history')]).toEqual(['loading', 'loading'])
  await act(async () => { answers[2]('new'); answers[3]('new') })
  await waitFor(() => expect([shown('league-teams'), shown('match-history')]).toEqual(['new', 'new']))
})
