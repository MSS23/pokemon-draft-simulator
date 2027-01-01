import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import AuctionBiddingInterface from '@/components/draft/AuctionBiddingInterface'
import { notificationService } from '@/lib/notification-service'
import { bidProblem, isUrgent, maxSafeBid } from '@/utils/budget-feasibility'

vi.mock('@/lib/auction-service', () => ({
  auctionService: { getBidHistory: vi.fn().mockResolvedValue([]), subscribeToBidHistory: vi.fn(() => () => {}) },
}))
vi.mock('@/lib/notification-service', () => ({ notificationService: { notifyBidPlaced: vi.fn() } }))
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play: vi.fn() } }))

// happy-dom rejects a cancelled animation on unmount.
MotionGlobalConfig.skipAnimations = true

const onPlaceBid = vi.fn()
const lot = { id: 'l', pokemon_id: '445', pokemon_name: 'garchomp', nominated_by: 't2', current_bid: 10, current_bidder: 't2' as string | null, auction_end: '', status: 'active' as const }
const show = async (over: Partial<Parameters<typeof AuctionBiddingInterface>[0]> = {}, budget = 20) => {
  const ui = render(
    <AuctionBiddingInterface currentAuction={lot} pokemon={null} userTeamId="t1" isUserTurn={false} timeRemaining={20} openSlots={5} onPlaceBid={onPlaceBid}
      teams={[{ id: 't1', name: 'Mine', userName: 'A', budgetRemaining: budget, draftOrder: 1 }, { id: 't2', name: 'Theirs', userName: 'B', budgetRemaining: 50, draftOrder: 2 }]} {...over} />)
  await act(async () => {})
  return ui
}
const quick = (amount: number, inc: number) => screen.getByRole('button', { name: `Bid +${inc} ${amount} pts` })
beforeEach(() => { onPlaceBid.mockReset().mockResolvedValue(true); vi.mocked(notificationService.notifyBidPlaced).mockClear() })

describe('maxSafeBid', () => {
  it('keeps the minimum bid for every other open slot', () => {
    expect(maxSafeBid(100, 6)).toBe(95)
    expect(maxSafeBid(100, 6, 3)).toBe(85)
  })
  it('is the whole budget on the last slot, 0 with no slots, and never negative', () => {
    expect(maxSafeBid(37, 1)).toBe(37)
    expect(maxSafeBid(37, 0)).toBe(0)
    expect(maxSafeBid(3, 6)).toBe(0)
  })
  it('explains a refused amount', () => {
    const at = { currentBid: 10, budget: 20, maxSafe: 16 }
    expect(bidProblem(16, at)).toBeNull()
    expect(bidProblem(10, at)).toMatch('at least 11 pts')
    expect(bidProblem(17, at)).toMatch('max safe bid of 16 pts')
    expect(bidProblem(21, at)).toMatch('remaining budget')
    expect(bidProblem(12.5, at)).not.toBeNull()
  })
})

describe('auction bidding', () => {
  it('says which Pokemon the bid is on', async () => {
    await show()
    await act(async () => { fireEvent.click(quick(11, 1)) })
    expect(notificationService.notifyBidPlaced).toHaveBeenCalledWith('Garchomp', 11, 'Mine', true)
  })

  it('does not announce a refused bid as placed', async () => {
    onPlaceBid.mockResolvedValue(false)
    await show()
    await act(async () => { fireEvent.click(quick(11, 1)) })
    expect(onPlaceBid).toHaveBeenCalledOnce()
    expect(notificationService.notifyBidPlaced).not.toHaveBeenCalled()
  })

  it('places a quick bid in one tap', async () => {
    await show()
    expect(screen.getByTestId('max-safe-bid')).toHaveTextContent('16 pts')
    await act(async () => { fireEvent.click(quick(15, 5)) })
    expect(onPlaceBid).toHaveBeenCalledExactlyOnceWith(15)
  })

  it('disables only the raises above the max safe bid, and the typed one too', async () => {
    await show({}, 16) // max safe 12
    expect(quick(11, 1)).toBeEnabled()
    expect(quick(12, 2)).toBeEnabled()
    expect(quick(15, 5)).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Custom bid'), { target: { value: '13' } })
    expect(screen.getByRole('button', { name: 'BID' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('max safe bid of 12 pts')
  })

  it.each([
    ['the roster is full', { openSlots: 0 }],
    ['the viewer is winning', { currentAuction: { ...lot, current_bidder: 't1' } }],
    ['the lot has run out', { timeRemaining: 0 }],
  ])('disables every raise when %s', async (_, over) => {
    await show(over)
    for (const [a, i] of [[11, 1], [12, 2], [15, 5]]) expect(quick(a, i)).toBeDisabled()
  })

  it('says SOLD when the lot runs out here, not before the clock has started', async () => {
    const ui = (timeRemaining: number, paused = false) =>
      <AuctionBiddingInterface currentAuction={lot} pokemon={null} userTeamId="t1" isUserTurn={false} timeRemaining={timeRemaining} paused={paused} openSlots={5} onPlaceBid={onPlaceBid} teams={[]} />
    const { rerender } = render(ui(0))
    await act(async () => {})
    expect(screen.queryByText('SOLD!')).toBeNull()
    rerender(ui(3))
    rerender(ui(0))
    expect(await screen.findByText('SOLD!')).toBeVisible()
    rerender(ui(0, true))
    await vi.waitFor(() => expect(screen.queryByText('SOLD!')).toBeNull())
  })

  it('shows the urgency ring only in the final 5 seconds, animated only when motion is allowed', async () => {
    expect([6, 5, 1, 0].map(isUrgent)).toEqual([false, true, true, false])
    const calm = await show({ timeRemaining: 6 })
    expect(calm.container.querySelector('[data-urgent]')).toBeNull()
    calm.unmount()
    const { container } = await show({ timeRemaining: 5 })
    const ring = container.querySelector('[data-urgent]')!
    expect(ring.className).toContain('motion-safe:animate-pulse')
    expect(ring.className).not.toMatch(/(^| )animate-/)
  })

  it('turns the digits and the progress bar red with the ring, even on a lot that starts that short', async () => {
    const colours = async (timeRemaining: number) => {
      const { container, unmount } = await show({ timeRemaining })
      const digits = screen.getByTestId('auction-clock').style.color
      const bar = container.querySelector<HTMLElement>('[data-testid="auction-clock-bar"]')!.style.backgroundColor
      unmount()
      return [digits, bar]
    }
    expect(await colours(5)).toEqual(['hsl(var(--destructive))', 'hsl(var(--destructive))'])
    expect(await colours(6)).toEqual(['var(--timer-calm)', 'var(--timer-calm)'])
  })

  it('keeps the colour of a team when the budgets change their order', async () => {
    await show()
    const rows = [...screen.getByText('Team Budgets').parentElement!.querySelectorAll('span.truncate')]
    expect(rows.map((row) => [row.textContent, row.className.match(/text-(\w+)-800/)?.[1]])).toEqual([['Theirs', 'rose'], ['Mine', 'blue']])
  })

  it('closes bids and drops every urgency cue while paused', async () => {
    const { container } = await show({ timeRemaining: 4, paused: true })
    expect(screen.getByText('Auction paused')).toBeVisible()
    expect(screen.getByTestId('auction-clock')).toHaveTextContent('0:04')
    expect(container.querySelector('[data-urgent]')).toBeNull()
    expect(screen.queryByText(/Going/)).toBeNull()
    for (const [a, i] of [[11, 1], [12, 2], [15, 5]]) expect(quick(a, i)).toBeDisabled()
    expect(screen.getByRole('button', { name: 'BID' })).toBeDisabled()
  })
})
