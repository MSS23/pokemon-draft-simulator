import { playoffRound } from '@/lib/playoffs'
import type { Match, Team } from '@/types'

type ScheduledMatch = Pick<Match, 'id' | 'homeTeamId' | 'awayTeamId' | 'homeScore' | 'awayScore' | 'winnerTeamId' | 'status' | 'notes'>
  & { homeTeam: Pick<Team, 'name'>; awayTeam: Pick<Team, 'name'> }
export interface ScheduleWeek { weekNumber: number; matches: ScheduledMatch[] }

export function nextOpponent(schedule: ScheduleWeek[], teamId: string): string | undefined {
  for (const week of [...schedule].sort((a, b) => a.weekNumber - b.weekNumber)) {
    for (const match of week.matches) {
      if (match.status !== 'scheduled' && match.status !== 'in_progress') continue
      if (match.homeTeamId === teamId) return match.awayTeamId
      if (match.awayTeamId === teamId) return match.homeTeamId
    }
  }
  return undefined
}

export type FixtureOutcome = 'W' | 'L' | 'D' | 'upcoming' | 'cancelled'

export interface TeamFixture {
  matchId: string
  weekNumber: number
  /** 1 for a first-round playoff match, null in the regular season. */
  playoffRound: number | null
  opponentId: string
  opponentName: string
  isHome: boolean
  outcome: FixtureOutcome
  scoreFor: number
  scoreAgainst: number
}

/**
 * One team's season, week by week, for the schedule shown inside the
 * standings table. The winner comes from winnerTeamId, never from the score:
 * scores are KO totals and a best-of-3 winner can have the lower total.
 */
export function teamFixtures(schedule: ScheduleWeek[], teamId: string): TeamFixture[] {
  const fixtures: TeamFixture[] = []
  for (const week of schedule) {
    for (const match of week.matches) {
      const isHome = match.homeTeamId === teamId
      if (!isHome && match.awayTeamId !== teamId) continue
      const outcome: FixtureOutcome =
        match.status === 'cancelled' ? 'cancelled'
          : match.status !== 'completed' ? 'upcoming'
            : !match.winnerTeamId ? 'D'
              : match.winnerTeamId === teamId ? 'W' : 'L'
      fixtures.push({
        matchId: match.id,
        weekNumber: week.weekNumber,
        playoffRound: playoffRound(match.notes),
        opponentId: isHome ? match.awayTeamId : match.homeTeamId,
        opponentName: (isHome ? match.awayTeam : match.homeTeam).name,
        isHome,
        outcome,
        scoreFor: isHome ? match.homeScore : match.awayScore,
        scoreAgainst: isHome ? match.awayScore : match.homeScore,
      })
    }
  }
  return fixtures
}

/** "Week 3", or "Playoffs round 1" for a week made of playoff matches. */
export function weekLabel(week: { weekNumber: number; matches: { notes: string | null }[] }): string {
  const round = playoffRound(week.matches[0]?.notes)
  return round ? `Playoffs round ${round}` : `Week ${week.weekNumber}`
}

/** Winner id for a commissioner override. The commissioner names the winner; the score never decides it. */
export function overrideWinnerId(
  match: { homeTeamId: string; awayTeamId: string },
  winner: 'home' | 'away' | 'draw',
): string | null {
  return winner === 'home' ? match.homeTeamId : winner === 'away' ? match.awayTeamId : null
}
