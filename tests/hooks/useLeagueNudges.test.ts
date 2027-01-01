import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

type Channel = { topic: string; options: unknown; nudge: () => void; status: (s: string) => void }
const { channels, held, removed, auth } = vi.hoisted(() => ({ channels: [] as Channel[], held: { state: 'closed' }, removed: vi.fn(async () => 'ok'), auth: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    channel: (topic: string, options: unknown) => {
      const own = { topic, options } as Channel
      const api = { state: held.state, on: (_: string, filter: { event: string }, cb: () => void) => { if (filter.event === 'trade_update') own.nudge = cb; return api }, subscribe: (cb: Channel['status']) => { own.status = cb; return api } }
      channels.push(own)
      return api
    },
    removeChannel: removed,
  },
  prepareRealtimeAuth: auth,
}))

import { useLeagueNudges } from '@/components/league/trades/useLeagueNudges'

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
beforeEach(() => { vi.useFakeTimers(); channels.length = 0; held.state = 'closed'; removed.mockClear(); auth.mockReset().mockResolvedValue({ token: 't', signedIn: true }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('reads again on a nudge, and after a dropped channel has joined again', async () => {
  const onNudge = vi.fn()
  const { unmount } = renderHook(() => useLeagueNudges('L', 'u', onNudge))
  await wait(0)
  expect(channels[0]).toMatchObject({ topic: 'league-trades:L', options: { config: { private: true } } })
  channels[0].status('SUBSCRIBED')
  expect(onNudge).not.toHaveBeenCalled()
  channels[0].nudge()
  expect(onNudge).toHaveBeenCalledTimes(1)

  channels[0].status('CLOSED') // the token expired
  await wait(1000)
  expect(channels).toHaveLength(2)
  channels[1].status('SUBSCRIBED')
  expect(onNudge).toHaveBeenCalledTimes(2)

  unmount()
  channels[1].status('CLOSED')
  await wait(60_000)
  expect(channels).toHaveLength(2)
  expect(removed).toHaveBeenCalledTimes(2)
})

it('waits for the token, and gives up when the viewer may not join', async () => {
  auth.mockResolvedValueOnce({ token: null, signedIn: true })
  renderHook(() => useLeagueNudges('L', 'u', vi.fn()))
  await wait(0)
  expect(channels).toHaveLength(0)
  for (let i = 0; i < 20; i++) { await wait(30_000); channels.at(-1)?.status('CHANNEL_ERROR') }
  expect(channels).toHaveLength(6)
})

it('waits while a nudge being sent holds the topic, and leaves that channel alone', async () => {
  held.state = 'joining'
  renderHook(() => useLeagueNudges('L', 'u', vi.fn()))
  await wait(0)
  expect(channels[0].status).toBeUndefined()
  held.state = 'closed'
  await wait(1000)
  expect(channels[1].status).toBeTypeOf('function')
  expect(removed).not.toHaveBeenCalled()
})
