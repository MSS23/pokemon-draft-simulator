import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TournamentMatchView } from '@/components/tournament/TournamentMatchView'

vi.mock('@/lib/league-service', () => ({ LeagueService: {} }))
vi.mock('@/lib/knockout-service', () => ({ KnockoutService: {} }))

// Radix logs a console error for a dialog without a title; screen readers announce nothing.
describe('TournamentMatchView', () => {
  it('names the dialog after the two players', () => {
    const team = (id: string, name: string) => ({ id, name }) as never
    render(
      <TournamentMatchView
        isOpen
        onClose={() => {}}
        match={{ id: 'm1', leagueId: 'l1', homeTeamId: 'a', awayTeamId: 'b', status: 'scheduled', homeScore: 0, awayScore: 0, homeTeam: team('a', 'Ash'), awayTeam: team('b', 'Gary') } as never}
        opponentSheet={[] as never}
        opponentName="Gary"
        yourName="Ash"
        yourSheet={null}
        canRecordResult
        currentUserTeamId="a"
        onResultRecorded={() => {}}
      />,
    )
    expect(screen.getByRole('dialog', { name: 'Ash vs Gary' })).toBeTruthy()
  })
})
