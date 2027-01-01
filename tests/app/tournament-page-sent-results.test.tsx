/** The tournament page tells each player what was sent for their match, and links every match to its page. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const { auth, data } = vi.hoisted(() => ({ auth: { user: { id: 'u-ash' } as { id: string } | null }, data: { matches: [] as object[] } }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'T' }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/lib/user-session', () => ({ UserSessionService: { getOrCreateSession: async () => ({ userId: 'guest-1' }) } }))
vi.mock('@/lib/teamsheet-service', () => ({ TeamSheetService: { getAllTeamSheets: async () => ({}) } }))
vi.mock('@/lib/league-service', () => ({ LeagueService: {} }))
vi.mock('@/components/league/MatchRecorderModal', () => ({ MatchRecorderModal: () => null }))
vi.mock('@/components/tournament/TournamentMatchView', () => ({ TournamentMatchView: () => <div role="dialog">match view</div> }))

const team = (id: string, name: string) => ({ id, name, ownerId: `u-${id}`, draftOrder: 1 })
const [ash, gary, misty] = [team('ash', 'Ash'), team('gary', 'Gary'), team('misty', 'Misty')]
vi.mock('@/lib/knockout-service', () => ({
  KnockoutService: {
    getFullTournament: async () => ({
      league: { id: 'T', name: 'Cup', draftId: 'D', status: 'active', leagueType: 'knockout', settings: {}, teams: [ash, gary, misty] },
      tournament: { id: 'x', name: 'Cup', format: 'single-elimination', status: 'in-progress', participants: [], rounds: [], currentRound: 1 },
      matches: data.matches,
    }),
    getTeamPicks: async () => ({}),
    isCommissioner: async () => false,
  },
}))

import TournamentPage from '@/app/tournament/[id]/page'

const match = (id: string, home: object, away: object, over: object = {}) => ({
  id, leagueId: 'T', weekNumber: 1, matchNumber: 1, status: 'scheduled', homeScore: 0, awayScore: 0, winnerTeamId: null, battleFormat: 'best_of_3',
  homeTeamId: (home as { id: string }).id, awayTeamId: (away as { id: string }).id, homeTeam: home, awayTeam: away, notes: null, ...over,
})
const fromAsh = JSON.stringify({ submissions: { home: { homeScore: 2, awayScore: 1, winnerTeamId: 'ash' } }, confirmationStatus: 'pending' })

afterEach(cleanup)
async function open(userId: string) {
  auth.user = { id: userId }
  data.matches = [match('m1', ash, gary, { notes: fromAsh }), match('m0', gary, misty, { status: 'completed', winnerTeamId: 'gary', homeScore: 2 })]
  render(<TournamentPage />)
  return screen.findByRole('link', { name: 'Match page: Ash vs Gary' })
}

it('tells the sender it is waiting, and links the open and the finished match', async () => {
  expect(await open('u-ash')).toHaveAttribute('href', '/match/m1')
  expect(screen.getByRole('link', { name: 'Match page: Gary vs Misty' })).toHaveAttribute('href', '/match/m0')
  expect(screen.getByText('You sent 2-1. Waiting for Gary to confirm.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Confirm or send yours' })).toBeNull()
})

it('asks the opponent to confirm, with a way to do it', async () => {
  await open('u-gary')
  expect(screen.getByText('Ash sent 1-2 (your score first). Confirm it or send yours.')).toBeInTheDocument()
  screen.getByRole('button', { name: 'Confirm or send yours' }).click()
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})

it('shows somebody else neither player\'s result', async () => {
  await open('u-misty')
  expect(screen.queryByText(/2-1|1-2/)).toBeNull()
})
