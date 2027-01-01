/** Commissioner settings: veto windows and weekly waivers are offered only when the database can run them. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabase: { rpc }, prepareRealtimeAuth: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import { TradeReviewSettings, WaiverRunSettings } from '@/components/league/MoveReviewSettings'

const save = vi.fn(async () => {})
beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

const show = (settings: object = {}) => render(<>
  <TradeReviewSettings settings={settings} save={save} />
  <WaiverRunSettings leagueId="L" settings={settings} timeZone="UTC" save={save} />
</>)
const option = (name: string) => screen.getByRole('option', { name })
const VETO = 'Go through after 24 hours unless I veto', WEEKLY = 'Once a week, worst record first'

it('offers both once the migration is installed', async () => {
  rpc.mockResolvedValue({ data: true, error: null })
  show()
  expect(option(VETO)).toBeDisabled() // until the check answers
  await waitFor(() => expect(option(VETO)).toBeEnabled())
  expect(option(WEEKLY)).toBeEnabled()
  expect(screen.queryByRole('status')).toBeNull()
  expect(rpc).toHaveBeenCalledWith('league_moves_ready')
  fireEvent.change(screen.getByLabelText('Accepted trades'), { target: { value: '24' } })
  await waitFor(() => expect(save).toHaveBeenCalledWith({ requireCommissionerApproval: false, tradeVetoHours: 24 }))
})

it('says the migration is needed and keeps both off without it; approval still works', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no function' } })
  show()
  expect(await screen.findByText(/^Veto windows need a database update that is not installed yet \(migration 066\)/)).toBeInTheDocument()
  expect(screen.getByText(/^Weekly claims need a database update/)).toBeInTheDocument()
  expect(option(VETO)).toBeDisabled()
  expect(option(WEEKLY)).toBeDisabled()
  expect(option('Wait until I approve')).toBeEnabled()
  expect(option('Go through at once')).toBeEnabled()
})

it('keeps both off when the check fails, and a league that already uses them can still turn them off', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'down' } })
  show({ tradeVetoHours: 24, waiverPriority: 'inverse_standings' })
  expect(await screen.findByText(/Could not check whether weekly claims are available/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Run claims now' })).toBeDisabled()
  expect(option('First come, first served, at once')).toBeEnabled()
  fireEvent.change(screen.getByLabelText('Claim order'), { target: { value: 'fcfs' } })
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ waiverPriority: 'fcfs' })))
})

it('warns that weekly claims stop after the first match while in-season claims are off', async () => {
  rpc.mockResolvedValue({ data: true, error: null })
  const { unmount } = show({ waiverPriority: 'inverse_standings' })
  expect(await screen.findByRole('alert')).toHaveTextContent('every weekly claim is refused once the first match has been played')
  unmount()
  show({ waiverPriority: 'inverse_standings', allowInSeasonWaivers: true })
  expect(await screen.findByText(/^Next run:/)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})
