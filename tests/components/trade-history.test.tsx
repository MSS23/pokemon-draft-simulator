/** League hub card: the latest five trades by when they were decided, not by when they were offered. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({ supabase: null }))
const { getLeagueTrades } = vi.hoisted(() => ({ getLeagueTrades: vi.fn() }))
vi.mock('@/lib/trade-service', () => ({ TradeService: { getLeagueTrades } }))

import { LeagueTradeHistory } from '@/components/league/trades/TradeTimeline'

afterEach(cleanup)

const trade = (n: number, over: object = {}) => ({
  id: `t${n}`, team_a_gives: [], team_b_gives: [], status: 'rejected', proposed_at: `2026-12-${10 + n}T00:00:00Z`, responded_at: `2026-12-${10 + n}T01:00:00Z`,
  completed_at: null, commissioner_approved: null, commissioner_notes: null, counter_to_id: null, teamAName: `Team ${n}`, teamBName: 'Other', ...over,
})

it('keeps an old offer that completed last, and leaves open offers out', async () => {
  // As the service returns them: newest offer first.
  getLeagueTrades.mockResolvedValue([
    trade(9, { status: 'proposed', responded_at: null }), trade(6), trade(5), trade(4), trade(3), trade(2),
    trade(1, { status: 'completed', completed_at: '2026-12-28T00:00:00Z' }),
  ])
  render(<LeagueTradeHistory leagueId="L" />)
  const items = within(await screen.findByRole('list', { name: 'Trade history' })).getAllByRole('listitem')
  expect(items.map(li => li.textContent?.match(/Team \d/)?.[0])).toEqual(['Team 1', 'Team 6', 'Team 5', 'Team 4', 'Team 3'])
})
