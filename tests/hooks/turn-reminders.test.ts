import { renderHook, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as push from '@/lib/push-notifications'
import { useTurnNotifications } from '@/hooks/useTurnNotifications'

vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play: vi.fn() } }))
vi.mock('@/lib/notifications', () => ({ notify: { warning: vi.fn() } }))
const options = { isUserTurn: true, draftStatus: 'drafting' as const, roomCode: 'abc', currentTurn: 8, timeLimit: 7200, pickTimeRemaining: 3620 }
function setup(permission = 'granted') {
  vi.useFakeTimers()
  const showNotification = vi.fn()
  const requestPermission = vi.fn()
  vi.stubGlobal('Notification', { permission, requestPermission })
  vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: async () => ({ active: {}, showNotification }) } })
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  return { showNotification, requestPermission }
}
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(150) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

it('waits for explicit permission', async () => {
  const { showNotification, requestPermission } = setup('default')
  renderHook(() => useTurnNotifications(options))
  await tick()
  expect(requestPermission).not.toHaveBeenCalled()
  expect(showNotification).not.toHaveBeenCalled()
})

it('shows current time, deduplicates crossing warnings, and handles consecutive picks', async () => {
  const { showNotification } = setup()
  const { rerender } = renderHook(useTurnNotifications, { initialProps: options })
  await tick()
  expect(showNotification.mock.calls[0][1].body).toContain('1h 20s')
  for (const seconds of [599, 595, 9, 8, 0]) {
    rerender({ ...options, pickTimeRemaining: seconds })
    await tick()
  }
  expect(showNotification).toHaveBeenCalledTimes(3)
  rerender({ ...options, currentTurn: 9 })
  await tick()
  expect(showNotification).toHaveBeenCalledTimes(4)
})

it('drops stale warnings when the room disconnects or pauses', async () => {
  const { showNotification } = setup()
  const initialProps = { ...options, muted: false, isConnected: true }
  const { rerender } = renderHook(useTurnNotifications, { initialProps })
  rerender({ ...initialProps, isConnected: false })
  await tick()
  rerender({ ...initialProps, muted: true })
  await tick()
  expect(showNotification).not.toHaveBeenCalled()
})

it('leaves the first reminder to the push only while the push is known to be on', async () => {
  const { showNotification } = setup()
  const on = vi.spyOn(push, 'isPushOn')
  on.mockResolvedValue(true)
  const { rerender } = renderHook(useTurnNotifications, { initialProps: options })
  await tick()
  expect(showNotification).not.toHaveBeenCalled()
  on.mockResolvedValue(false) // turned off in another tab
  rerender({ ...options, currentTurn: 9 })
  await tick()
  expect(showNotification).toHaveBeenCalledTimes(1)
})

it('shows no reminder when the turn ends while the push is being checked', async () => {
  const { showNotification } = setup()
  let answer = (_: boolean) => {}
  vi.spyOn(push, 'isPushOn').mockReturnValue(new Promise(r => { answer = r }))
  const { rerender } = renderHook(useTurnNotifications, { initialProps: options })
  await tick()
  rerender({ ...options, isUserTurn: false })
  answer(false)
  await tick()
  expect(showNotification).not.toHaveBeenCalled()
})
