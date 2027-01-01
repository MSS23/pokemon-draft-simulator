import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

/** The host of a knockout records a match: the bracket decides first, so the match never holds another score. */
const h = vi.hoisted(() => ({ calls: [] as string[], report: vi.fn() }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/knockout-service', () => ({ KnockoutService: { reportResult: (...a: unknown[]) => { h.calls.push('bracket'); return h.report(...a) } } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { updateMatchResult: async () => { h.calls.push('match') } } }))
vi.mock('@/lib/match-ko-service', () => ({ MatchKOService: { recordMatchStats: async () => {} } }))

import { MatchRecorderModal } from '@/components/league/MatchRecorderModal'

const team = (id: string, name: string) => ({ id, name })
const match = { id: 'm', leagueId: 'L', homeTeamId: 'a', awayTeamId: 'b', homeTeam: team('a', 'Ash'), awayTeam: team('b', 'Brock'), battleFormat: 'best_of_1', status: 'scheduled' }

const record = async () => {
  render(<MatchRecorderModal isOpen onClose={() => {}} match={match as never} homeTeamPicks={[]} awayTeamPicks={[]} onSuccess={() => {}} isCommissioner advanceTournamentBracket />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ash' }))
  fireEvent.click(screen.getByRole('button', { name: /Next: Pokemon KOs/ }))
  fireEvent.click(screen.getByRole('button', { name: /Next: Confirm/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Submit Result' }))
}
beforeEach(() => { h.calls = []; h.report.mockReset() })

it('leaves the match alone when the bracket refuses the score', async () => {
  h.report.mockRejectedValue(new Error('This match has already been reported as 2-0.'))
  await record()
  expect(await screen.findByText(/already been reported as 2-0/)).toBeVisible()
  expect(h.calls).toEqual(['bracket'])
})

it('saves the match after the bracket took it', async () => {
  h.report.mockResolvedValue({})
  await record()
  await waitFor(() => expect(h.calls).toEqual(['bracket', 'match']))
})
