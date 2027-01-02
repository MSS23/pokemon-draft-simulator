import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

const play = vi.hoisted(() => vi.fn())
const clock = vi.hoisted(() => ({ offset: 0 }))
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play } }))
vi.mock('@/lib/server-clock', () => ({ syncServerClockOffset: async () => clock.offset, getServerClockOffsetMs: () => clock.offset }))

import AuctionTimer from '@/components/draft/AuctionTimer'
import { useLotClock } from '@/hooks/useLotClock'

const onTimeExpired = vi.fn()
const onExtendTime = vi.fn()
const at = (ms: number) => new Date(Date.now() + ms).toISOString()
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
function Lot({ end, pausedAt = null, isHost = false }: { end: string; pausedAt?: string | null; isHost?: boolean }) {
  const timeRemaining = useLotClock({ auction_end: end, status: 'active' }, pausedAt)
  return <><output>{timeRemaining}</output><AuctionTimer auctionEndTime={end} timeRemaining={timeRemaining} isActive pausedAt={pausedAt} onTimeExpired={onTimeExpired} isHost={isHost} onExtendTime={onExtendTime} /></>
}
const shown = () => Number(screen.getByRole('status').textContent)

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); clock.offset = 0 })
afterEach(() => vi.useRealTimers())

it('stands still and silent while paused, then sells at the moved end', async () => {
  const end = at(10_000)
  const { rerender } = render(<Lot end={end} isHost />)
  fireEvent.click(screen.getByRole('button', { name: '+30s' }))
  expect(onExtendTime).toHaveBeenCalledWith(30)
  // No third clock: the pinned bar and the bidding card show it.
  expect(screen.queryByText(/\d:\d\d/)).toBeNull()
  await wait(6000)
  expect(play).toHaveBeenLastCalledWith('rapid-tick')
  play.mockClear()

  rerender(<Lot end={end} pausedAt={at(0)} />)
  await wait(60_000)
  expect(shown()).toBe(4)
  expect(play).not.toHaveBeenCalled()
  expect(onTimeExpired).not.toHaveBeenCalled()

  rerender(<Lot end={at(4000)} />)
  expect(screen.queryByRole('button')).toBeNull()
  await wait(3000)
  expect(onTimeExpired).not.toHaveBeenCalled()
  await wait(1000)
  expect(onTimeExpired).toHaveBeenCalledTimes(1)
  expect(play).toHaveBeenLastCalledWith('auction-sold')
})

it('expires when the shown clock does, and again at the real end after a corrected clock', async () => {
  clock.offset = 14_000 // this device believes it is 14 s later than it is
  render(<Lot end={at(20_000)} />)
  await wait(3000)
  clock.offset = 0 // corrected: 17 s left, not 3
  await wait(4000)
  expect(shown()).toBe(13)
  expect(onTimeExpired).not.toHaveBeenCalled()

  clock.offset = 20_000
  await wait(1000)
  expect(shown()).toBe(0)
  expect(onTimeExpired).toHaveBeenCalledTimes(1)
  clock.offset = 0
  await wait(1000)
  expect(shown()).toBe(11)
  await wait(11_000)
  expect(shown()).toBe(0)
  expect(onTimeExpired).toHaveBeenCalledTimes(2)
  await wait(5000)
  expect(onTimeExpired).toHaveBeenCalledTimes(2)
})

it('a new lot after a sold one starts with its own time', async () => {
  const { rerender } = render(<Lot end={at(1000)} />)
  await wait(1000)
  expect(onTimeExpired).toHaveBeenCalledTimes(1)
  rerender(<Lot end={at(20_000)} />)
  expect(shown()).toBe(20)
  expect(onTimeExpired).toHaveBeenCalledTimes(1)
})
