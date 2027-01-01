/** Trade Center on in-memory services: sending, countering, accepting and the commissioner's veto window. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ picks: [] as Record<string, unknown>[], nudge: () => {} }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    channel: () => { const c = { state: 'closed', on: (_: string, __: unknown, cb: () => void) => { db.nudge = cb; return c }, subscribe: () => c }; return c },
    removeChannel: async () => {},
    from: (table: string) => {
      const q: Row = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: table === 'picks' ? db.picks : { settings: { maxPokemonPerTeam: 7 } }, error: null }).then(done) }
      for (const m of ['select', 'eq', 'in', 'order', 'maybeSingle']) q[m] = () => q
      return q
    },
  },
  prepareRealtimeAuth: async () => ({ token: 't', signedIn: true }),
}))
const router = { push: vi.fn() }
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'L' }), useRouter: () => router }))
const auth = vi.hoisted(() => ({ user: { id: 'user_me' } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: () => null }))
const { notify, league, trades } = vi.hoisted(() => ({
  notify: { success: vi.fn(), error: vi.fn() },
  league: {} as Record<string, ReturnType<typeof vi.fn>>,
  trades: {} as Record<string, ReturnType<typeof vi.fn>>,
}))
vi.mock('@/lib/notifications', () => ({ notify }))
vi.mock('@/lib/league-service', () => ({ LeagueService: league }))
vi.mock('@/lib/trade-service', () => ({ TradeService: trades }))

import TradesPage from '@/app/league/[id]/trades/page'

const team = (id: string, name: string, budgetRemaining: number) => ({ id, name, budgetRemaining, ownerId: `user_${id}`, draftOrder: 1 })
const roster = (teamId: string, costs: number[]) => costs.map((cost, i) => ({ id: `${teamId}-${i}`, team_id: teamId, pokemon_id: String(i + 1), pokemon_name: `${teamId}mon${i}`, cost, pick_order: i }))
const offer = (over: Row = {}) => ({
  id: 'T1', league_id: 'L', week_number: 1, team_a_id: 'rival', team_b_id: 'me', team_a_gives: ['rival-0'], team_b_gives: ['me-0'],
  status: 'proposed', proposed_by: 'rival', proposed_at: '2026-12-01T10:00:00Z', responded_at: null, completed_at: null, notes: null,
  commissioner_approved: null, commissioner_notes: null, counter_to_id: null, teamAName: 'Rivals', teamBName: 'Mine', ...over,
})
let settings: Row
let list: Row[]

beforeEach(() => {
  vi.clearAllMocks()
  settings = { enableTrades: true, weeklyTradeDeadline: false }
  list = []
  db.picks = [...roster('me', [10, 10, 10, 10, 10, 10]), ...roster('rival', [12, 20, 10, 10, 10, 10])]
  league.getLeague = vi.fn(async () => ({ id: 'L', name: 'Rage', draftId: 'D', currentWeek: 1, totalWeeks: 5, settings, teams: [team('me', 'Mine', 5), team('rival', 'Rivals', 1)] }))
  league.getLeagueSettings = vi.fn(async () => settings)
  league.isLeagueCommissioner = vi.fn(async () => false)
  trades.getLeagueTrades = vi.fn(async () => list)
  trades.getLeagueActivity = vi.fn(async () => [])
  for (const fn of ['proposeTrade', 'respondToTrade', 'counterTrade', 'approveTrade', 'executeTrade', 'cancelTrade']) trades[fn] = vi.fn(async () => undefined)
})
afterEach(() => { cleanup(); vi.useRealTimers() })
const SUNDAY = new Date('2026-12-27T12:00:00Z')

const tab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })
/** A roster row, not the chip that takes the same Pokemon out. */
const rowOf = (name: RegExp) => screen.getAllByRole('button', { name }).find(b => b.hasAttribute('aria-pressed'))!
const row = (name: RegExp) => fireEvent.click(rowOf(name))

it('shows both teams after the trade, blocks one over budget, and sends a valid one', async () => {
  render(<TradesPage />)
  await screen.findByRole('tab', { name: /Propose/ })
  tab(/Propose/)
  fireEvent.change(await screen.findByLabelText('Trade with'), { target: { value: 'rival' } })
  const send = screen.getByRole('button', { name: 'Send proposal' })
  expect(send).toBeDisabled()

  row(/Memon0/i)
  row(/Rivalmon1/i) // 20 for 10: I have 5 left
  const check = document.querySelector('[data-trade-check]') as HTMLElement
  expect(within(check).getByText('Mine would be 5 points over budget.')).toBeInTheDocument()
  expect(check).toHaveTextContent('You: −5 pts · 6/7|Rivals: 11 pts · 6/7')
  expect(send).toBeDisabled()

  // The chip takes a Pokemon out again without scrolling back to its row.
  fireEvent.click(screen.getByRole('button', { name: /^Remove Rivalmon1/i }))
  expect(screen.queryByRole('button', { name: /^Remove Rivalmon1/i })).toBeNull()
  row(/Rivalmon0/i) // 12 for 10
  expect(within(check).queryByRole('alert')).toBeNull()
  expect(check).toHaveTextContent('You: 3 pts · 6/7|Rivals: 3 pts · 6/7')
  expect(screen.getByRole('group', { name: 'Selected for this trade' })).toHaveTextContent(/memon0 \(10\)→rivalmon0 \(12\)/i)
  fireEvent.click(send)
  await waitFor(() => expect(trades.proposeTrade).toHaveBeenCalledWith('L', 'me', 'rival', ['me-0'], ['rival-0'], 'me', 1, undefined))
})

it('blocks an offer that leaves the other team short', async () => {
  league.getLeague.mockResolvedValue({ id: 'L', name: 'Rage', draftId: 'D', currentWeek: 1, totalWeeks: 5, settings, teams: [team('me', 'Mine', 15), team('rival', 'Rivals', 1)] })
  render(<TradesPage />)
  await screen.findByRole('tab', { name: /Propose/ })
  tab(/Propose/)
  fireEvent.change(await screen.findByLabelText('Trade with'), { target: { value: 'rival' } })
  row(/Memon0/i); row(/Rivalmon2/i); row(/Rivalmon3/i)
  expect(screen.getByText('Rivals would have 5 Pokémon. The minimum is 6.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Send proposal' })).toBeDisabled()
})

/** Another coach's move: Rivals lose their first Pokemon to someone else. */
const rivalMoves = () => { db.picks = db.picks.map(p => p.id === 'rival-0' ? { ...p, team_id: 'third' } : p) }

it('checks the rosters again before sending, and sends nothing that no longer fits', async () => {
  render(<TradesPage />)
  await screen.findByRole('tab', { name: /Propose/ })
  tab(/Propose/)
  fireEvent.change(await screen.findByLabelText('Trade with'), { target: { value: 'rival' } })
  row(/Memon0/i); row(/Rivalmon0/i)
  rivalMoves()
  fireEvent.click(screen.getByRole('button', { name: 'Send proposal' }))
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Trade Failed', 'Rivals no longer has a Pokémon in this trade.'))
  expect(trades.proposeTrade).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: /Rivalmon0/i })).toBeNull()
})

it('does not accept or counter on stale rosters or points, and keeps the original offer open', async () => {
  list = [offer()]
  render(<TradesPage />)
  const accept = await screen.findByRole('button', { name: 'Accept' })
  expect(accept).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Counter' }))
  // I spent my points on a free agent in another tab.
  league.getLeague.mockResolvedValue({ id: 'L', name: 'Rage', draftId: 'D', currentWeek: 1, totalWeeks: 5, settings, teams: [team('me', 'Mine', 1), team('rival', 'Rivals', 1)] })
  fireEvent.click(accept)
  fireEvent.click(await screen.findByRole('button', { name: 'Accept trade' }))
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Error', 'Mine would be 1 point over budget.'))
  expect(trades.respondToTrade).not.toHaveBeenCalled()
  await waitFor(() => expect(accept).toBeDisabled())
  expect(screen.getByRole('button', { name: 'Send counter-offer' })).toBeDisabled()
})

it('sends nothing when the latest rosters cannot be read', async () => {
  list = [offer()]
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Counter' }))
  league.getLeague.mockResolvedValue(null)
  fireEvent.click(screen.getByRole('button', { name: 'Send counter-offer' }))
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Counter Failed', 'Could not check the latest rosters. Try again.'))
  expect(trades.counterTrade).not.toHaveBeenCalled()
})

it('refreshes both rosters on a league nudge and on coming back to the page', async () => {
  list = [offer()]
  render(<TradesPage />)
  const accept = await screen.findByRole('button', { name: 'Accept' })
  rivalMoves()
  act(() => db.nudge())
  await waitFor(() => expect(accept).toBeDisabled())
  expect(screen.getByText('Rivals no longer has a Pokémon in this trade.')).toBeInTheDocument()
  db.picks = db.picks.map(p => p.id === 'rival-0' ? { ...p, team_id: 'rival' } : p)
  act(() => { window.dispatchEvent(new Event('focus')) })
  await waitFor(() => expect(accept).toBeEnabled())
})

it('starts a counter from the offer on the table and replaces it', async () => {
  list = [offer()]
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Counter' }))
  expect(rowOf(/Memon0/i)).toHaveAttribute('aria-pressed', 'true')
  expect(rowOf(/Rivalmon0/i)).toHaveAttribute('aria-pressed', 'true')
  row(/Rivalmon0/i); row(/Rivalmon2/i)
  fireEvent.click(screen.getByRole('button', { name: 'Send counter-offer' }))
  await waitFor(() => expect(trades.counterTrade).toHaveBeenCalledWith('T1', 'me', 'rival', ['me-0'], ['rival-2'], 'me', 1, undefined))
})

it('declines, and will not accept an offer that no longer fits', async () => {
  list = [offer({ team_a_gives: ['rival-1'] })]
  render(<TradesPage />)
  expect(await screen.findByRole('button', { name: 'Accept' })).toBeDisabled()
  expect(screen.getByText('Mine would be 5 points over budget.')).toBeInTheDocument()
  // Saying no is a quiet outline; only Accept is filled.
  expect(screen.getByRole('button', { name: 'Decline' }).className).toContain('border-input')
  expect(screen.getByRole('button', { name: 'Decline' }).className).not.toContain('bg-destructive')
  expect(screen.getByRole('button', { name: 'Accept' }).className).toContain('bg-primary')
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
  await waitFor(() => expect(trades.respondToTrade).toHaveBeenCalledWith('T1', false, false))
})

it('accepting in a league with a veto window does not complete the trade', async () => {
  settings.tradeVetoHours = 24
  list = [offer()]
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Accept' }))
  // One tap only asks: an accepted trade cannot be taken back.
  expect(await screen.findByRole('alertdialog')).toHaveTextContent(/You give Memon0\. You get Rivalmon0 from Rivals\./i)
  expect(trades.respondToTrade).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Accept trade' }))
  await waitFor(() => expect(trades.respondToTrade).toHaveBeenCalledWith('T1', true, true))
  expect(notify.success).toHaveBeenCalledWith('Accepted · completes in 24 hours unless vetoed')
})

it('counts a veto window down for the coach and lets only the commissioner decide', async () => {
  settings.tradeVetoHours = 24
  list = [offer({ status: 'accepted', responded_at: new Date(Date.now() - 22 * 3_600_000).toISOString() })]
  const { unmount } = render(<TradesPage />)
  expect(await screen.findByText('Completes in 2h')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Veto' })).toBeNull()
  expect(trades.executeTrade).not.toHaveBeenCalled()
  unmount()

  league.isLeagueCommissioner.mockResolvedValue(true)
  render(<TradesPage />)
  expect(await screen.findByRole('button', { name: 'Approve now' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Approve now' }).className).toContain('bg-primary')
  expect(screen.getByRole('button', { name: 'Veto' }).className).toContain('border-input')
  expect(screen.getByRole('button', { name: 'Veto' }).className).not.toContain('bg-destructive')
  fireEvent.click(screen.getByRole('button', { name: 'Veto' }))
  await waitFor(() => expect(trades.approveTrade).toHaveBeenCalledWith('T1', 'user_me', false))
})

it('the commissioner cannot veto once the window ended, on load or on screen', async () => {
  settings.tradeVetoHours = 24
  league.isLeagueCommissioner.mockResolvedValue(true)
  trades.executeTrade.mockRejectedValue(new Error('Rosters are currently locked by the commissioner'))
  list = [offer({ status: 'accepted', responded_at: new Date(Date.now() - 24 * 3_600_000 + 600).toISOString() })]
  const { unmount } = render(<TradesPage />)
  expect(await screen.findByRole('button', { name: 'Veto' })).toBeEnabled()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Complete trade' })).toBeEnabled(), { timeout: 3000 })
  expect(screen.queryByRole('button', { name: 'Veto' })).toBeNull()
  unmount()
  render(<TradesPage />)
  await screen.findByRole('button', { name: 'Complete trade' })
  expect(screen.queryByRole('button', { name: 'Veto' })).toBeNull()
})

it.each([['a longer window', { tradeVetoHours: 72 }], ['approval', { requireCommissionerApproval: true }], ['no review', { tradeVetoHours: 0 }]])(
  'a window that ended stays ended after the league changed to %s, and the trade completes by itself', async (_, change) => {
    settings = { ...settings, ...change }
    league.isLeagueCommissioner.mockResolvedValue(true)
    trades.executeTrade.mockRejectedValue(new Error('Rosters are currently locked by the commissioner'))
    const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
    list = [offer({ status: 'accepted', responded_at: ago(13), veto_ends_at: ago(1) })]
    render(<TradesPage />)
    expect(await screen.findByRole('button', { name: 'Complete trade' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Veto' })).toBeNull()
    await waitFor(() => expect(trades.executeTrade).toHaveBeenCalledWith('T1'))
  })

it('a league that requires approval keeps the veto however long it takes', async () => {
  settings = { ...settings, tradeVetoHours: 24, requireCommissionerApproval: true }
  league.isLeagueCommissioner.mockResolvedValue(true)
  list = [offer({ status: 'accepted', responded_at: new Date(Date.now() - 500 * 3_600_000).toISOString() })]
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Veto' }))
  await waitFor(() => expect(trades.approveTrade).toHaveBeenCalledWith('T1', 'user_me', false))
})

it('shows why the server refused a counter and keeps the form open', async () => {
  list = [offer()]
  trades.counterTrade.mockRejectedValue(new Error('Mine would be 2 points over budget'))
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Counter' }))
  fireEvent.click(screen.getByRole('button', { name: 'Send counter-offer' }))
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Counter Failed', 'Mine would be 2 points over budget'))
  expect(screen.getByRole('button', { name: 'Send counter-offer' })).toBeInTheDocument()
})

it('completes the trade once when its window ends on screen', async () => {
  settings.tradeVetoHours = 24
  list = [offer({ status: 'accepted', responded_at: new Date(Date.now() - 24 * 3_600_000 + 400).toISOString() })]
  render(<TradesPage />)
  await screen.findByText(/unless the commissioner vetoes it/)
  await act(() => new Promise(r => setTimeout(r, 700)))
  expect(trades.executeTrade).toHaveBeenCalledTimes(1)
  expect(trades.executeTrade).toHaveBeenCalledWith('T1')
})

it('an open tab shows the new rules when the server refuses to complete by itself, without an error', async () => {
  settings.tradeVetoHours = 24
  list = [offer({ status: 'accepted', responded_at: new Date(Date.now() - 25 * 3_600_000).toISOString() })]
  league.isLeagueCommissioner.mockResolvedValue(true)
  trades.executeTrade.mockImplementation(async () => {
    settings = { ...settings, requireCommissionerApproval: true }
    throw new Error('This trade needs commissioner approval before it can be executed')
  })
  render(<TradesPage />)
  expect(await screen.findByText('Waiting for the commissioner to approve.')).toBeInTheDocument()
  expect(trades.executeTrade).toHaveBeenCalledTimes(1)
  expect(trades.approveTrade).not.toHaveBeenCalled()
  expect(notify.error).not.toHaveBeenCalled()
})

it("completes on a tap: the coach's asks the server, the commissioner's approves", async () => {
  settings.tradeVetoHours = 24
  list = [offer({ status: 'accepted', responded_at: new Date(Date.now() - 25 * 3_600_000).toISOString() })]
  trades.executeTrade.mockRejectedValue(new Error('Rosters are currently locked by the commissioner'))
  const { unmount } = render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Complete trade' }))
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Trade not completed', 'Rosters are currently locked by the commissioner'))
  unmount()

  league.isLeagueCommissioner.mockResolvedValue(true)
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Complete trade' }))
  await waitFor(() => expect(trades.approveTrade).toHaveBeenCalledWith('T1', 'user_me', true))
})

it('lists how past trades ended', async () => {
  list = [
    offer({ id: 'a', status: 'completed', responded_at: '2026-12-02T10:00:00Z', completed_at: '2026-12-03T10:00:00Z' }),
    offer({ id: 'b', status: 'rejected', commissioner_approved: false, commissioner_notes: 'Too one-sided', responded_at: '2026-12-01T12:00:00Z' }),
  ]
  render(<TradesPage />)
  await screen.findByRole('tab', { name: /History/ })
  tab(/History/)
  const items = within(await screen.findByRole('list', { name: 'Trade history' })).getAllByRole('listitem')
  expect(items[0]).toHaveTextContent('Completed')
  expect(items[1]).toHaveTextContent('Vetoed')
  expect(items[1]).toHaveTextContent('Too one-sided')
})

it('on match day nothing can be accepted, countered or sent, but an offer can be declined', async () => {
  vi.useFakeTimers({ now: SUNDAY, toFake: ['Date'] })
  delete settings.weeklyTradeDeadline // absent = on, as on the server
  list = [offer(), offer({ id: 'T2', team_a_id: 'rival', team_b_id: 'third', teamBName: 'Third' })]
  render(<TradesPage />)
  expect(await screen.findByText(/Trade window closed \(Sunday/)).toBeInTheDocument()
  expect(screen.queryByRole('tab', { name: /Propose/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Counter' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Decline' })).toBeEnabled()
  tab(/Activity/)
  expect(await screen.findByRole('button', { name: /Compete/ })).toBeDisabled()
})

it('an open counter form is blocked when the lock starts', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-26T23:59:00Z'), toFake: ['Date'] })
  settings.weeklyTradeDeadline = true
  list = [offer()]
  render(<TradesPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Counter' }))
  expect(screen.getByRole('button', { name: 'Send counter-offer' })).toBeEnabled()
  vi.setSystemTime(SUNDAY)
  act(() => { window.dispatchEvent(new Event('focus')) })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send counter-offer' })).toBeDisabled())
})

it('coming back to the page reads the offers and the activity again', async () => {
  list = [offer()]
  render(<TradesPage />)
  await screen.findByRole('button', { name: 'Accept' })
  list = []
  trades.getLeagueActivity.mockResolvedValue([{ id: 'w', type: 'waiver_claim', timestamp: '2026-12-02T10:00:00Z', teamAName: 'Rivals', pokemonNames: ['garchomp'] }])
  act(() => { window.dispatchEvent(new Event('focus')) })
  expect(await screen.findByText('Garchomp')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
})

it('names who acts next, on the league clock, with offers I can answer first', async () => {
  settings = { ...settings, tradeVetoHours: 24, timeZone: 'America/New_York' }
  const responded = new Date(Date.now() - 6 * 3_600_000).toISOString()
  list = [
    offer({ id: 'T3', team_a_id: 'me', team_b_id: 'rival', team_a_gives: ['me-1'], team_b_gives: ['rival-2'], teamAName: 'Mine', teamBName: 'Rivals' }),
    offer({ id: 'T2', status: 'accepted', responded_at: responded, team_a_gives: ['rival-3'], team_b_gives: ['me-2'] }),
    offer({ proposed_at: '2026-12-29T01:08:42Z' }),
  ]
  league.isLeagueCommissioner.mockResolvedValue(true)
  render(<TradesPage />)
  const mine = await screen.findByText('Awaiting your response')
  expect(screen.getByText('28 Dec, 20:08 GMT-5')).toBeInTheDocument()
  const review = screen.getByText('Awaiting commissioner · 18h left')
  expect(mine.compareDocumentPosition(screen.getByText('Awaiting Rivals')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(mine.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/\d\d:\d\d:\d\d/)
})

it('keeps the week in one row and the rules behind a disclosure', async () => {
  settings.tradeVetoHours = 24
  list = [offer(), offer({ id: 'T2', status: 'rejected' })]
  render(<TradesPage />)
  const week = await screen.findByRole('region', { name: 'Trade week' })
  expect(within(week).getByRole('button', { name: '1 pending' })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(/The commissioner then has 24 hours to veto/)).toBeNull()
  fireEvent.click(within(week).getByRole('button', { name: 'Trade rules' }))
  expect(within(week).getByText(/The commissioner then has 24 hours to veto/)).toBeInTheDocument()
})
