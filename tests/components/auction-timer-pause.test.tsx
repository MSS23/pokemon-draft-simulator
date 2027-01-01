import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'

const play = vi.hoisted(() => vi.fn())
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play } }))
vi.mock('@/lib/server-clock', () => ({ syncServerClockOffset: async () => 0 }))

import AuctionTimer from '@/components/draft/AuctionTimer'

MotionGlobalConfig.skipAnimations = true
beforeEach(() => { vi.useFakeTimers(); play.mockClear() })
afterEach(() => vi.useRealTimers())

it('stands still and silent while paused, then sells at the moved end', async () => {
  const onTimeExpired = vi.fn()
  const at = (ms: number) => new Date(Date.now() + ms).toISOString()
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const ui = (end: string, pausedAt: string | null) =>
    <AuctionTimer auctionEndTime={end} isActive pausedAt={pausedAt} onTimeExpired={onTimeExpired} />
  const end = at(10_000)
  const { rerender } = render(ui(end, null))
  await wait(6000)
  expect(screen.getByText('0:04')).toBeVisible()
  play.mockClear()

  rerender(ui(end, at(0)))
  await wait(60_000)
  expect(screen.getByText('0:04')).toBeVisible()
  expect(screen.getByText('Paused')).toBeVisible()
  expect(screen.queryByText(/SOLD|Going/)).toBeNull()
  expect(play).not.toHaveBeenCalled()
  expect(onTimeExpired).not.toHaveBeenCalled()

  rerender(ui(at(4000), null))
  await wait(3000)
  expect(screen.getByText('0:01')).toBeVisible()
  expect(onTimeExpired).not.toHaveBeenCalled()
  await wait(1000)
  expect(onTimeExpired).toHaveBeenCalledTimes(1)
  expect(play).toHaveBeenLastCalledWith('auction-sold')
})
