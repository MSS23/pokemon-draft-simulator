import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

/** The host of a knockout records a match: the bracket decides first, so the match never holds another score. */
const h = vi.hoisted(() => ({ calls: [] as string[], report: vi.fn() }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/knockout-service', () => ({ KnockoutService: { reportResult: (...a: unknown[]) => { h.calls.push('bracket'); return h.report(...a) } } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLeague: async () => ({ settings: { bringSize: 2 } }), updateMatchResult: async () => { h.calls.push('match') } } }))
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

it('records a forfeit, and a game that ended with Pokemon still standing', async () => {
  const pick = (id: string, pokemonName: string) => ({ id, pokemonId: '25', pokemonName })
  render(<MatchRecorderModal isOpen onClose={() => {}} match={match as never} homeTeamPicks={[pick('p1', 'garchomp')] as never} awayTeamPicks={[pick('p2', 'pikachu')] as never} onSuccess={() => {}} isCommissioner />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ash' }))
  fireEvent.click(screen.getByRole('button', { name: /Next: Pokemon KOs/ }))
  expect(screen.getByText(/No KOs entered for game 1/)).toBeVisible()
  expect(screen.getByRole('button', { name: /Next: Confirm/ })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Add a kill for Garchomp' }))
  expect(screen.getByRole('button', { name: /Next: Confirm/ })).toBeDisabled() // the victim is missing
  fireEvent.click(screen.getByRole('button', { name: 'Add a death for Pikachu' }))
  fireEvent.click(screen.getByRole('button', { name: /Next: Confirm/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Submit Result' }))
  await waitFor(() => expect(h.calls).toEqual(['match']))
})

it('saves the match after the bracket took it', async () => {
  h.report.mockResolvedValue({})
  await record()
  await waitFor(() => expect(h.calls).toEqual(['bracket', 'match']))
})

it('allows no more faints than each side brings, and no winner with its whole team down', async () => {
  const picks = (side: string, names: string[]) => names.map(n => ({ id: `${side}-${n}`, pokemonId: '25', pokemonName: n })) as never
  render(<MatchRecorderModal isOpen onClose={() => {}} match={match as never} homeTeamPicks={picks('h', ['garchomp', 'gengar', 'snorlax'])} awayTeamPicks={picks('a', ['pikachu'])} onSuccess={() => {}} isCommissioner />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ash' }))
  fireEvent.click(screen.getByRole('button', { name: /Next: Pokemon KOs/ }))
  for (const name of ['Garchomp', 'Gengar']) {
    fireEvent.click(screen.getByRole('button', { name: `Add a death for ${name}` }))
    fireEvent.click(screen.getByRole('button', { name: 'Add a kill for Pikachu' }))
  }
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add a death for Snorlax' })).toBeDisabled())
  expect(await screen.findByText(/Ash won, but all its Pokémon fainted/)).toBeVisible()
  expect(screen.getByRole('button', { name: /Next: Confirm/ })).toBeDisabled()
})
