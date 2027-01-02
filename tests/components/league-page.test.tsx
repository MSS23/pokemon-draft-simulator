/** League hub: the other conference failing to load, and the tiebreak explanations on the table. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const service = vi.hoisted(() => ({} as Record<string, ReturnType<typeof vi.fn>>))
const notify = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ notify }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'A' }), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/league/A', useSearchParams: () => new URLSearchParams() }))
// Only the recorder takes onSuccess: its button stands for a saved result.
vi.mock('next/dynamic', () => ({ default: () => (p: { onSuccess?: () => void }) => (p.onSuccess ? <button onClick={p.onSuccess}>Save result</button> : null) }))
const db = vi.hoisted(() => ({ client: null as object | null }))
vi.mock('@/lib/supabase', () => ({ get supabase() { return db.client } }))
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
afterEach(() => { cleanup(); db.client = null })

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
  expect(next.parentElement).toHaveTextContent('Opening week 2')
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not open that week', "Could not load this week's matches. Try again."))
  await waitFor(() => expect(next.parentElement).not.toHaveTextContent('Opening'))
  expect(next.parentElement).toHaveTextContent('Week 1')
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

it('a result recorded in another week keeps that week\'s matches under its heading, and the week advances to the new one', async () => {
  const channel: object = { on: () => channel, subscribe: () => channel }
  const rows = Object.assign(Promise.resolve({ data: [], error: null }), { order: async () => ({ data: [], error: null }) })
  db.client = { channel: () => channel, removeChannel: () => {}, from: () => ({ select: () => ({ eq: () => rows, in: () => rows }) }) }
  const week1 = { ...fixture('one', 1, 1), status: 'completed' }, week2 = fixture('two', 2, 2)
  await myLeague([week1, week2])
  service.isLeagueCommissioner.mockResolvedValue(true)
  service.advanceToNextWeek = vi.fn().mockResolvedValue(undefined)
  service.getWeekFixtures.mockImplementation(async (_: string, week: number) => [week1, week2].filter(m => m.weekNumber === week))
  showPage()
  const card = async () => (await screen.findByRole('button', { name: 'Next week' })).closest('div.mb-6') as HTMLElement
  fireEvent.click(await screen.findByRole('button', { name: 'Next week' }))
  await waitFor(async () => expect(await card()).toHaveTextContent(/Week 2.*Misty/))
  fireEvent.click(within(await card()).getByRole('button', { name: 'Record Result' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Save result' }))
  await waitFor(() => expect(service.getFullSchedule).toHaveBeenCalledTimes(2))
  expect(await card()).toHaveTextContent(/Week 2.*Misty/)
  expect(await card()).not.toHaveTextContent('Ember Knights')
  // Back in week 1, which is finished: advancing shows week 2, not the week that was open.
  fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Advance to Week 2' }))
  service.getLeague.mockResolvedValue({ ...(await service.getLeague()), currentWeek: 2 })
  fireEvent.click(within(await screen.findByRole('alertdialog')).getAllByRole('button').at(-1)!)
  await waitFor(() => expect(service.getFullSchedule).toHaveBeenCalledTimes(3))
  expect(await card()).toHaveTextContent(/Week 2.*Misty/)
})

/** Answers each read by hand, in any order. */
const answers = () => {
  const open: { id: string; week: number; answer: (rows: unknown[]) => void }[] = []
  service.getWeekFixtures.mockImplementation((id: string, week: number) => new Promise(answer => { open.push({ id, week, answer }) }))
  return async (id: string, week: number, rows: unknown[]) => {
    await waitFor(() => expect(open.some(r => r.id === id && r.week === week)).toBe(true))
    await act(async () => open.find(r => r.id === id && r.week === week)!.answer(rows))
  }
}

it('the other conference\'s first answer, when late, does not land under the week opened meanwhile', async () => {
  const sibTeams = ['Gary', 'Lance', 'Red'].map((name, i) => ({ id: `b${i}`, name, ownerId: `user_b${i}`, draftOrder: i + 1 }))
  const other = (id: string, week: number, away: number) => ({ ...fixture(id, week, 1), homeTeamId: 'b0', awayTeamId: `b${away}`, homeTeam: sibTeams[0], awayTeam: sibTeams[away] })
  service.getFullSchedule.mockResolvedValue([1, 2].map(weekNumber => ({ weekNumber, matches: [fixture(`m${weekNumber}`, weekNumber, weekNumber)] })))
  service.getSiblingConference.mockResolvedValue({ id: 'B', name: 'Rage B', leagueType: 'split_conference_b', currentWeek: 1, totalWeeks: 3, settings: {}, teams: sibTeams })
  const answer = answers()
  showPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Next week' }))
  await answer('A', 2, [fixture('m2', 2, 2)])
  await answer('B', 2, [other('o2', 2, 2)])
  const section = () => screen.getByRole('heading', { name: /Fixtures$/ }).parentElement!
  await waitFor(() => expect(section()).toHaveTextContent('Red'))
  await answer('B', 1, [other('o1', 1, 1)])
  expect(section()).toHaveTextContent('Red')
  expect(section()).not.toHaveTextContent('Lance')
})

it('of two weeks opened quickly the last one stays, whichever answers first', async () => {
  await myLeague([fixture('one', 1, 1), fixture('two', 2, 2), fixture('three', 3, 1)])
  const answer = answers()
  showPage()
  const next = await screen.findByRole('button', { name: 'Next week' })
  fireEvent.click(next)
  fireEvent.click(next)
  // Until the answer is here the page stays week 1 as a whole, so no match is recorded under another week's heading.
  const open = next.closest('div.mb-6')!
  expect(within(open as HTMLElement).getByRole('heading', { name: /^Week/ })).toHaveTextContent('Week 1')
  expect(open).toHaveTextContent(/Opening week 3.*Ember Knights/)
  await answer('A', 3, [fixture('three', 3, 1)])
  await answer('A', 2, [fixture('two', 2, 2)])
  const card = (await screen.findByRole('button', { name: 'Next week' })).closest('div.mb-6')
  expect(card).toHaveTextContent(/Week 3.*Ember Knights/)
  expect(card).not.toHaveTextContent('Misty')
})

it('says so when the rosters to record with cannot be read, instead of an empty form', async () => {
  const channel: object = { on: () => channel, subscribe: () => channel }
  const down = { data: null, error: { message: 'down' } }
  const rows = Object.assign(Promise.resolve(down), { order: async () => ({ data: [], error: null }) })
  db.client = { channel: () => channel, removeChannel: () => {}, from: () => ({ select: () => ({ eq: () => rows, in: () => rows }) }) }
  await myLeague([fixture('one', 1, 1)])
  service.isLeagueCommissioner.mockResolvedValue(true)
  showPage()
  fireEvent.click((await screen.findAllByRole('button', { name: /^Record result$/i }))[0])
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Could not open the result form', 'The rosters did not load. Try again.'))
  expect(screen.queryByRole('button', { name: 'Save result' })).toBeNull()
})

it('says so when the rosters of the matches cannot be read, instead of teams without Pokemon, and reads them again', async () => {
  const channel: object = { on: () => channel, subscribe: () => channel }
  const order = vi.fn().mockResolvedValue({ data: null, error: { message: 'down' } })
  db.client = { channel: () => channel, removeChannel: () => {}, from: () => ({ select: () => ({ in: () => ({ order }) }) }) }
  await myLeague([fixture('one', 1, 1)])
  showPage()
  const notice = await screen.findByRole('alert')
  expect(notice).toHaveTextContent('did not load')
  expect(screen.queryByText('No Pokemon drafted')).toBeNull()
  order.mockResolvedValue({ data: [{ id: 'p', team_id: 't0', pokemon_id: '445', pokemon_name: 'garchomp' }], error: null })
  fireEvent.click(within(notice).getByRole('button', { name: 'Try again' }))
  expect((await screen.findAllByText('Garchomp')).length).toBeGreaterThan(0)
  expect(screen.queryByRole('alert')).toBeNull()
})
