/** League hub: the other conference failing to load, and the tiebreak explanations on the table. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const service = vi.hoisted(() => ({} as Record<string, ReturnType<typeof vi.fn>>))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'A' }), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/league/A', useSearchParams: () => new URLSearchParams() }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/lib/league-service', () => ({ LeagueService: service }))
vi.mock('@/lib/commissioner-service', () => ({ CommissionerService: { getAnnouncements: async () => [] } }))
vi.mock('@/lib/player-profile-service', () => ({ PlayerProfileService: { getNationalities: async () => new Map() } }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user_a' } }) }))
vi.mock('@/components/league/LeagueNav', () => ({ LeagueNav: (p: { isCommissioner?: boolean }) => (p.isCommissioner ? <p>You run this league</p> : null) }))
vi.mock('@/components/league/KillLeadersCard', () => ({ KillLeadersCard: () => null }))
vi.mock('@/components/league/MatchRecorderModal', () => ({ MatchRecorderModal: () => null }))
vi.mock('@/components/league/LeagueSettingsModal', () => ({ LeagueSettingsModal: () => null }))

import LeaguePage from '@/app/league/[id]/page'

const showPage = () => render(<QueryClientProvider client={new QueryClient()}><LeaguePage /></QueryClientProvider>)
const teams = ['Ash', 'Ember Knights', 'Misty'].map((name, i) => ({ id: `t${i}`, name, ownerId: `user_${i}`, draftOrder: i + 1 }))
const standing = (i: number, wins: number, pointDifferential: number) => ({ id: `s${i}`, leagueId: 'A', teamId: `t${i}`, wins, losses: 3 - wins, draws: 0, pointsFor: 0, pointsAgainst: 0, pointDifferential, rank: i + 1, team: teams[i] })

beforeEach(() => {
  for (const [name, value] of Object.entries({
    getLeague: { id: 'A', name: 'Rage A', leagueType: 'split_conference_a', status: 'active', currentWeek: 1, totalWeeks: 3, settings: {}, teams },
    getStandings: [standing(0, 2, 7), standing(1, 2, 3), standing(2, 1, -10)],
    getWeekFixtures: [], getFullSchedule: [], getLeagueSettings: {}, canAdvanceWeek: false, isLeagueCommissioner: false, getPlayoffState: null, getSiblingConference: null,
  })) service[name] = vi.fn().mockResolvedValue(value)
})
afterEach(cleanup)

it('says so when the other conference fails, keeps this one on screen, and retries', async () => {
  service.getSiblingConference.mockRejectedValueOnce(new Error('network'))
  showPage()
  const notice = await screen.findByText(/could not be loaded/)
  expect(notice).toHaveTextContent('Conference B')
  expect(screen.getAllByText('Ember Knights').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect((await screen.findAllByText('Ember Knights')).length).toBeGreaterThan(0)
  expect(screen.queryByText(/could not be loaded/)).toBeNull()
})

it.each([['single', 1], ['knockout', 0]])('offers a %s league season playoffs: %i button', async (leagueType, count) => {
  service.isLeagueCommissioner.mockResolvedValue(true)
  service.getLeague.mockResolvedValue({ ...(await service.getLeague()), leagueType })
  showPage()
  await screen.findByText('You run this league')
  expect(screen.queryAllByRole('button', { name: 'Seed playoffs' })).toHaveLength(count)
})

it('explains the seed order and marks what split the tied teams', async () => {
  showPage()
  await screen.findAllByText('Ember Knights')
  // The row is drawn twice: stacked for phones, a grid from sm.
  expect([...new Set([...document.querySelectorAll('[data-tie-note]')].map(n => n.textContent))]).toEqual(['Tiebreaker: KO diff +7 to +3 vs Ember Knights'])
  fireEvent.click(screen.getByRole('button', { name: /Tiebreakers/ }))
  const steps = (await screen.findAllByRole('listitem')).map(li => li.textContent)
  expect(steps.join(' ')).toMatch(/Points \(3 per win, 1 per draw\).*KO difference.*Match wins/)
  expect(screen.getByText(/Head-to-head is not used/)).toBeInTheDocument()
})
