/** League admin > Trades: what the commissioner can still decide about an accepted trade. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({ supabase: null }))
const router = { push: vi.fn() }
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L' }), useRouter: () => router, useSearchParams: () => new URLSearchParams() }))
const auth = { user: { id: 'boss' } }
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
vi.mock('@/components/league/MoveReviewSettings', () => ({ TradeReviewSettings: () => null, WaiverRunSettings: () => null }))
vi.mock('@/lib/notifications', () => ({ notify: { error: vi.fn(), success: vi.fn() } }))

import CommissionerPage from '@/app/league/[id]/admin/page'
import { CommissionerService } from '@/lib/commissioner-service'
import { LeagueService } from '@/lib/league-service'
import { TradeService } from '@/lib/trade-service'

const HOUR = 3_600_000
const open = async (settings: object, hoursAgo: number) => {
  vi.spyOn(LeagueService, 'getLeague').mockResolvedValue({ id: 'L', name: 'Rage', leagueType: 'single', status: 'active', currentWeek: 1, totalWeeks: 5, settings, teams: [] } as never)
  vi.spyOn(TradeService, 'getTradesPendingApproval').mockResolvedValue([
    { id: 'T1', status: 'accepted', commissioner_approved: null, responded_at: new Date(Date.now() - hoursAgo * HOUR).toISOString() } as never,
  ])
  render(<CommissionerPage />)
  fireEvent.mouseDown(await screen.findByRole('tab', { name: /Trades/ }), { button: 0 })
}

beforeEach(() => {
  vi.spyOn(LeagueService, 'isLeagueCommissioner').mockResolvedValue(true)
  vi.spyOn(LeagueService, 'getStandings').mockResolvedValue([])
  vi.spyOn(CommissionerService, 'getAllMatches').mockResolvedValue([])
  vi.spyOn(CommissionerService, 'getAnnouncements').mockResolvedValue([])
  vi.spyOn(TradeService, 'approveTrade').mockResolvedValue()
  vi.spyOn(TradeService, 'executeTrade').mockRejectedValue(new Error('Rosters are currently locked by the commissioner'))
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('offers no veto after the window ended, only completing the trade', async () => {
  await open({ tradeVetoHours: 24 }, 25)
  const complete = await screen.findByRole('button', { name: 'Complete trade' })
  expect(screen.queryByRole('button', { name: /Veto|Reject/ })).toBeNull()
  fireEvent.click(complete)
  await waitFor(() => expect(TradeService.approveTrade).toHaveBeenCalledWith('T1', 'boss', true, 'Commissioner approved'))
})

it.each([['inside the window', { tradeVetoHours: 24 }, 23], ['however late when the league requires approval', { tradeVetoHours: 24, requireCommissionerApproval: true }, 500]])(
  'takes a veto %s', async (_, settings, hoursAgo) => {
    await open(settings, hoursAgo)
    fireEvent.click(await screen.findByRole('button', { name: 'Veto' }))
    await waitFor(() => expect(TradeService.approveTrade).toHaveBeenCalledWith('T1', 'boss', false, 'Commissioner vetoed this trade'))
  })
