import { isPlayoffMatch, matchScore, reportedSeries } from '@/lib/league-standings'
import { bestOf, playoffRound } from '@/lib/playoffs'
import type { Match, Team } from '@/types'

type ScheduledMatch = Pick<Match, 'id' | 'homeTeamId' | 'awayTeamId' | 'homeScore' | 'awayScore' | 'winnerTeamId' | 'status' | 'notes'>
  & { homeTeam: Pick<Team, 'name'>; awayTeam: Pick<Team, 'name'> }
export interface ScheduleWeek { weekNumber: number; matches: ScheduledMatch[] }

/** What a coach should prep next; null = this team has no match on the schedule. */
export type PrepTarget =
  | { kind: 'match'; week: number; opponentId: string; /** "Week 4 vs Ember Knights" */ detail: string; /** The action's name. */ label: string }
  /** No match left to play. */
  | { kind: 'finished'; detail: string; label: string }

const isOpen = (m: Pick<Match, 'status'>) => m.status === 'scheduled' || m.status === 'in_progress'

/** The season has begun once any match is being or has been played. */
export const seasonStarted = (schedule: ScheduleWeek[]): boolean =>
  schedule.some(w => w.matches.some(m => m.status === 'in_progress' || m.status === 'completed'))

/**
 * The one answer to "what do I prep next", used by every prep action: the team's earliest unplayed
 * match (after a bye, the next one it plays; playoff rounds included), or the standings once it has
 * none left. Before anything is played the label is the week alone.
 */
export function prepTarget(schedule: ScheduleWeek[], teamId: string | null): PrepTarget | null {
  if (!teamId) return null
  const mine = [...schedule].sort((a, b) => a.weekNumber - b.weekNumber)
    .flatMap(week => week.matches.filter(m => m.status !== 'cancelled' && (m.homeTeamId === teamId || m.awayTeamId === teamId)).map(match => ({ week: week.weekNumber, match })))
  if (!mine.length) return null
  const next = mine.find(x => isOpen(x.match))
  if (!next) {
    return schedule.some(w => w.matches.some(isOpen))
      ? { kind: 'finished', label: 'View standings', detail: 'You have no matches left to play.' }
      : { kind: 'finished', label: 'View final standings', detail: 'Every match has been played.' }
  }
  const { week, match } = next
  const home = match.homeTeamId === teamId
  const round = playoffRound(match.notes)
  const when = round ? `playoffs round ${round}` : `Week ${week}`
  const versus = `${when} vs ${(home ? match.awayTeam : match.homeTeam).name}`
  return {
    kind: 'match',
    week,
    opponentId: home ? match.awayTeamId : match.homeTeamId,
    detail: versus.charAt(0).toUpperCase() + versus.slice(1),
    label: `Prep ${seasonStarted(schedule) ? versus : when}`,
  }
}

export function nextOpponent(schedule: ScheduleWeek[], teamId: string): string | undefined {
  const target = prepTarget(schedule, teamId)
  return target?.kind === 'match' ? target.opponentId : undefined
}

export type FixtureOutcome = 'W' | 'L' | 'D' | 'upcoming' | 'cancelled' | 'bye'

const isCross = (m: Pick<Match, 'notes'>) => (m.notes ?? '').includes('Cross-conference')

/**
 * What to show for a team without a match in a season week, or null when it plays or the week is a playoff week.
 * `schedule` is the whole season. With an odd number of teams one never meets the other conference: its
 * cross-conference weeks say that, since "Bye" alone reads as if the match comes in another week.
 */
export function byeLabel(schedule: ScheduleWeek[], week: ScheduleWeek, teamId: string): 'Bye' | 'No cross-conference match' | null {
  const mine = (m: ScheduledMatch) => m.homeTeamId === teamId || m.awayTeamId === teamId
  const season = week.matches.filter(m => !isPlayoffMatch(m.notes))
  if (!season.length || week.matches.some(mine)) return null
  return season.every(isCross) && !schedule.some(w => w.matches.some(m => isCross(m) && mine(m))) ? 'No cross-conference match' : 'Bye'
}

export interface TeamFixture {
  /** Not a match id for a bye: it has no page. */
  matchId: string
  weekNumber: number
  /** 1 for a first-round playoff match, null in the regular season. */
  playoffRound: number | null
  opponentId: string
  /** byeLabel() for a bye. */
  opponentName: string
  isHome: boolean
  outcome: FixtureOutcome
  /** matchScore() from this team's side. */
  scoreFor: number
  scoreAgainst: number
}

/**
 * One team's season, week by week, for the schedule shown inside the
 * standings table. The winner comes from winnerTeamId, never from the score:
 * it can be a KO total, and a best-of-3 winner can have the lower one.
 */
export function teamFixtures(schedule: ScheduleWeek[], teamId: string): TeamFixture[] {
  const fixtures: TeamFixture[] = []
  for (const week of schedule) {
    const bye = byeLabel(schedule, week, teamId)
    if (bye) {
      fixtures.push({
        matchId: `bye-${week.weekNumber}`, weekNumber: week.weekNumber, playoffRound: null, opponentId: '', opponentName: bye,
        isHome: false, outcome: 'bye', scoreFor: 0, scoreAgainst: 0,
      })
    }
    for (const match of week.matches) {
      const isHome = match.homeTeamId === teamId
      if (!isHome && match.awayTeamId !== teamId) continue
      const outcome: FixtureOutcome =
        match.status === 'cancelled' ? 'cancelled'
          : match.status !== 'completed' ? 'upcoming'
            : !match.winnerTeamId ? 'D'
              : match.winnerTeamId === teamId ? 'W' : 'L'
      const [home, away] = matchScore(match)
      fixtures.push({
        matchId: match.id,
        weekNumber: week.weekNumber,
        playoffRound: playoffRound(match.notes),
        opponentId: isHome ? match.awayTeamId : match.homeTeamId,
        opponentName: (isHome ? match.awayTeam : match.homeTeam).name,
        isHome,
        outcome,
        scoreFor: isHome ? home : away,
        scoreAgainst: isHome ? away : home,
      })
    }
  }
  return fixtures.some(f => f.outcome !== 'bye') ? fixtures : []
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

/** "Tue, 1 Dec, 7:30 PM GMT" in the viewer's zone. */
export const matchTimeLabel = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

/** The agreed start in ms, or null. Midnight UTC only marks the week (see FixtureClock): the coaches still have to agree a time. */
export function agreedStart(scheduledDate: string | null): number | null {
  const start = Date.parse(scheduledDate ?? '')
  return Number.isFinite(start) && start % 86_400_000 !== 0 ? start : null
}

/**
 * Should an open match be recorded now rather than prepped for? Yes once it is being played, its agreed
 * time has passed, a coach has sent a result, or the league has moved on to a later week.
 */
export function isMatchDue(match: Pick<Match, 'status' | 'scheduledDate' | 'weekNumber' | 'notes'>, currentWeek: number, now = Date.now()): boolean {
  if (match.status !== 'scheduled') return match.status === 'in_progress'
  const start = agreedStart(match.scheduledDate)
  if ((start !== null && start <= now) || match.weekNumber < currentWeek) return true
  try {
    const { submissions } = Object(JSON.parse(match.notes ?? 'null')) as { submissions?: { home?: unknown; away?: unknown } }
    return !!submissions?.home || !!submissions?.away
  } catch { return false }
}

const STATUS_LABEL: Record<Match['status'], string> = { scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Final', cancelled: 'Cancelled' }

/** The banner's one-line facts: series length, agreed time while it is still to be played, status. */
export function matchFacts(match: Pick<Match, 'battleFormat' | 'scheduledDate' | 'status'>): string[] {
  const time = agreedStart(match.scheduledDate) !== null ? matchTimeLabel(match.scheduledDate!) : 'Time to be agreed'
  return [`Best of ${bestOf(match)}`, ...(match.status === 'scheduled' ? [time] : []), STATUS_LABEL[match.status]]
}

/** Games won [home, away] in a finished match: the reported series, else the saved games. Null when nobody recorded it. */
export function matchSeries(match: Match, games: { winnerTeamId: string | null }[]): [number, number] | null {
  const reported = reportedSeries(match)
  if (reported || match.status !== 'completed') return reported
  const length = bestOf(match)
  const wins = [match.homeTeamId, match.awayTeamId].map(id => games.filter(g => g.winnerTeamId === id).length) as [number, number]
  if (wins.some(n => n > length / 2)) return wins
  return length === 1 && match.winnerTeamId ? [Number(match.winnerTeamId === match.homeTeamId), Number(match.winnerTeamId === match.awayTeamId)] : null
}
