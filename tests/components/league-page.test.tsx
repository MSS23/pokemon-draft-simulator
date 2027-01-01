/** League hub: the other conference failing to load, and the tiebreak explanations on the table. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const service = vi.hoisted(() => ({} as Record<string, ReturnType<typeof vi.fn>>))
const notify = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify }))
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

const fixture = (id: string, weekNumber: number, away: number) => ({
  id, leagueId: 'A', weekNumber, matchNumber: 1, homeTeamId: 't0', awayTeamId: `t${away}`, homeTeam: teams[0], awayTeam: teams[away],
  scheduledDate: null, status: 'scheduled', battleFormat: 'best_of_3', homeScore: 0, awayScore: 0, winnerTeamId: null, notes: null, youtubeUrl: null,
})
const myLeague = async (matches: ReturnType<typeof fixture>[]) => {
  service.getLeague.mockResolvedValue({ ...(await service.getLeague()), teams: teams.map((t, i) => (i ? t : { ...t, ownerId: 'user_a' })) })
  service.getWeekFixtures.mockResolvedValue(matches.filter(m => m.weekNumber === 1))
  service.getFullSchedule.mockResolvedValue([1, 2, 3].map(weekNumber => ({ weekNumber, matches: matches.filter(m => m.weekNumber === weekNumber) })))
}

it('does not list the match in the banner again under my other open matches', async () => {
  await myLeague([fixture('next', 1, 1), fixture('later', 2, 2)])
  showPage()
  const heading = await screen.findByRole('heading', { name: 'My other open matches' })
  const list = heading.closest('section')!
  expect(list).toHaveTextContent('Misty')
  expect(list).not.toHaveTextContent('Ember Knights')
  expect(document.querySelector('[data-vs-banner]')).toHaveTextContent('Ember Knights')
  cleanup()
  await myLeague([fixture('next', 1, 1)])
  showPage()
  await screen.findByRole('link', { name: 'Prep this match' })
  expect(screen.queryByRole('heading', { name: /open matches/ })).toBeNull()
})

it('says once that open matches carry over, however many there are', async () => {
  await myLeague([fixture('next', 1, 1), fixture('later', 2, 2), fixture('last', 3, 1)])
  showPage()
  const list = (await screen.findByRole('heading', { name: 'My other open matches' })).closest('section')!
  expect(within(list).getAllByRole('link')).toHaveLength(2)
  await within(list).findAllByText('Time to be agreed')
  expect(screen.getAllByText('An open fixture carries over without a loss.')).toHaveLength(1)
})

it('puts a compact table beside the matches, in standings order, that opens the full one', async () => {
  await myLeague([])
  showPage()
  const table = (await screen.findByRole('heading', { name: 'Table now' })).closest('section')!
  await within(table).findByText(/\(you\)/)
  expect(within(table).getAllByRole('listitem').map(li => li.textContent)).toEqual(['1Ash (you)2-1', '2Ember Knights2-1', '3Misty1-2'])
  fireEvent.click(screen.getByRole('button', { name: 'MVP' }))
  expect(document.querySelector('[data-standings-row]')).toBeNull()
  fireEvent.click(within(table).getByRole('link', { name: 'Full table' }))
  expect(document.querySelectorAll('[data-standings-row]')).toHaveLength(3)
})

it('leads with Prep before the match and with Record result once it is due', async () => {
  const inRow = (name: string) => !!screen.getByText(name).closest('[data-vs-actions]')
  await myLeague([fixture('next', 1, 1)])
  showPage()
  await screen.findByRole('link', { name: 'Prep this match' })
  expect([inRow('Prep this match'), inRow('Record result')]).toEqual([false, true])
  cleanup()
  await myLeague([{ ...fixture('next', 1, 1), status: 'in_progress' }])
  showPage()
  await screen.findByRole('link', { name: 'Prep this match' })
  expect([inRow('Prep this match'), inRow('Record result')]).toEqual([true, false])
})

it('a week that cannot be read is an error and the heading stays on the week shown, never an empty week', async () => {
  await myLeague([fixture('next', 1, 1)])
  showPage()
  const next = await screen.findByRole('button', { name: 'Next week' })
  service.getWeekFixtures.mockRejectedValueOnce(new Error("Could not load this week's matches. Try again."))
  fireEvent.click(next)
  expect(next.parentElement).toHaveTextContent('Week 2')
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not open that week', "Could not load this week's matches. Try again."))
  await waitFor(() => expect(next.parentElement).toHaveTextContent('Week 1'))
})

it('reads the league and its schedule once, and takes this week, the settings and the announcements from them', async () => {
  await myLeague([{ ...fixture('done', 1, 1), status: 'completed' }, fixture('later', 2, 2)])
  const league = await service.getLeague()
  service.getLeague = vi.fn().mockResolvedValue({ ...league, settings: { announcements: [{ id: 'n', title: 'Deadline moved', body: '', pinned: true }] } })
  service.isLeagueCommissioner.mockResolvedValue(true)
  showPage()
  expect(await screen.findByText('Deadline moved')).toBeVisible()
  // Every match of week 1 has a result.
  expect(await screen.findByRole('button', { name: 'Advance to Week 2' })).toBeVisible()
  expect(service.getLeague).toHaveBeenCalledOnce()
  expect(service.getFullSchedule).toHaveBeenCalledOnce()
  for (const repeat of ['getWeekFixtures', 'getLeagueSettings', 'canAdvanceWeek']) expect(service[repeat]).not.toHaveBeenCalled()
})

it('a schedule that cannot be read is an error with a retry, never a league without matches', async () => {
  service.getFullSchedule.mockRejectedValueOnce(new Error('Could not load the schedule. Try again.'))
  showPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect((await screen.findAllByText('Ember Knights')).length).toBeGreaterThan(0)
})

it('a league without matches offers its commissioner the import and tells a coach who they wait for', async () => {
  service.isLeagueCommissioner.mockResolvedValue(true)
  showPage()
  expect(await screen.findByRole('link', { name: 'Import schedule' })).toHaveAttribute('href', '/league/A/admin?tab=settings')
  expect(screen.queryByText(/Record this week/)).toBeNull()
  expect(screen.queryByText('No fixtures this week')).toBeNull()
  cleanup()
  service.isLeagueCommissioner.mockResolvedValue(false)
  showPage()
  expect(await screen.findByText(/The commissioner still has to add the schedule/)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Import schedule' })).toBeNull()
})

it('fills Record Result on a match card only once the match is due', async () => {
  const filled = () => screen.getByRole('button', { name: 'Record Result' }).className.includes('bg-primary')
  await myLeague([fixture('next', 1, 1)])
  showPage()
  await screen.findByRole('link', { name: 'Prep this match' })
  expect(filled()).toBe(false)
  cleanup()
  await myLeague([{ ...fixture('next', 1, 1), status: 'in_progress' }])
  showPage()
  await screen.findByRole('link', { name: 'Prep this match' })
  expect(filled()).toBe(true)
})
