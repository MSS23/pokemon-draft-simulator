import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

const play = vi.hoisted(() => vi.fn())
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play } }))
vi.mock('@/lib/server-clock', () => ({ syncServerClockOffset: async () => 0 }))

import AuctionTimer from '@/components/draft/AuctionTimer'

beforeEach(() => { vi.useFakeTimers(); play.mockClear() })
afterEach(() => vi.useRealTimers())

it('stands still and silent while paused, then sells at the moved end', async () => {
  const onTimeExpired = vi.fn()
  const onExtendTime = vi.fn()
  const at = (ms: number) => new Date(Date.now() + ms).toISOString()
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const ui = (end: string, pausedAt: string | null, isHost = true) =>
    <AuctionTimer auctionEndTime={end} isActive pausedAt={pausedAt} onTimeExpired={onTimeExpired} isHost={isHost} onExtendTime={onExtendTime} />
  const end = at(10_000)
  const { container, rerender } = render(ui(end, null))
  fireEvent.click(screen.getByRole('button', { name: '+30s' }))
  expect(onExtendTime).toHaveBeenCalledWith(30)
  // No third clock: the pinned bar and the bidding card show it.
  expect(screen.queryByText(/\d:\d\d/)).toBeNull()
  await wait(6000)
  expect(play).toHaveBeenLastCalledWith('rapid-tick')
  play.mockClear()

  rerender(ui(end, at(0)))
  await wait(60_000)
  expect(play).not.toHaveBeenCalled()
  expect(onTimeExpired).not.toHaveBeenCalled()

  rerender(ui(at(4000), null, false))
  expect(container).toBeEmptyDOMElement()
  await wait(3000)
  expect(onTimeExpired).not.toHaveBeenCalled()
  await wait(1000)
  expect(onTimeExpired).toHaveBeenCalledTimes(1)
  expect(play).toHaveBeenLastCalledWith('auction-sold')
})
