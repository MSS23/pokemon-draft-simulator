import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { byeLabel, isMatchDue, teamFixtures, nextOpponent, prepTarget, overrideWinnerId, type ScheduleWeek } from '@/lib/league-schedule-view'
import { DEMO_SCHEDULE, DEMO_TEAMS } from '@/lib/demo-league'
import { TeamFixtureList } from '@/components/league/TeamFixtureList'

const team = (id: string) => ({ id, name: `Team ${id}` }) as never
const match = (id: string, home: string, away: string, over: Record<string, unknown> = {}) => ({
  id, homeTeamId: home, awayTeamId: away, homeTeam: team(home), awayTeam: team(away),
  status: 'scheduled', homeScore: 0, awayScore: 0, winnerTeamId: null, ...over,
}) as never

const schedule: ScheduleWeek[] = [
  { weekNumber: 1, matches: [
    // A wins a best-of-3 with the LOWER KO total: the winner is winnerTeamId, not the score.
    match('m1', 'A', 'B', { status: 'completed', homeScore: 9, awayScore: 10, winnerTeamId: 'A' }),
    match('m2', 'C', 'D', { status: 'completed', homeScore: 6, awayScore: 6 }),
  ] },
  { weekNumber: 2, matches: [match('m3', 'C', 'A', { status: 'cancelled' }), match('m4', 'B', 'D')] },
  { weekNumber: 3, matches: [match('m5', 'A', 'D'), match('m6', 'B', 'C')] },
]

describe('nextOpponent', () => {
  it('skips completed and cancelled fixtures when choosing a prep opponent', () => {
    expect(nextOpponent(schedule, 'A')).toBe('D')
  })

  it('uses week order, includes matches in progress, and handles away teams', () => {
    const weeks = [
      { weekNumber: 4, matches: [match('later', 'A', 'B')] },
      { weekNumber: 3, matches: [match('now', 'C', 'A', { status: 'in_progress' })] },
    ]
    expect(nextOpponent(weeks, 'A')).toBe('C')
    expect(weeks[0].weekNumber).toBe(4)
  })

  it('returns no default for a finished season or unknown team', () => {
    expect(nextOpponent(schedule.slice(0, 2), 'A')).toBeUndefined()
    expect(nextOpponent(schedule, 'missing')).toBeUndefined()
  })
})

describe('prepTarget', () => {
  const done = { status: 'completed', winnerTeamId: 'A' }
  const week = (n: number, ...matches: never[]): ScheduleWeek => ({ weekNumber: n, matches })

  it('pre-season: the week alone, with the opponent in the detail', () => {
    expect(prepTarget([week(1, match('a', 'A', 'B')), week(2, match('b', 'A', 'C'))], 'A'))
      .toEqual({ kind: 'match', week: 1, opponentId: 'B', label: 'Prep Week 1', detail: 'Week 1 vs Team B' })
  })
  it('Week 1 under way: my own unplayed match', () => {
    expect(prepTarget([week(1, match('a', 'A', 'B'), match('b', 'C', 'D', done)), week(2, match('c', 'A', 'C'))], 'A'))
      .toMatchObject({ week: 1, label: 'Prep Week 1 vs Team B' })
  })
  it('mid-season: the next unplayed match, never Week 1', () => {
    expect(prepTarget([1, 2, 3, 4].map(n => week(n, match(`m${n}`, 'A', 'BCDE'[n - 1], n < 4 ? done : {}))), 'A'))
      .toMatchObject({ week: 4, opponentId: 'E', label: 'Prep Week 4 vs Team E' })
  })
  it('bye week: the next match on the schedule', () => {
    expect(prepTarget([week(1, match('a', 'A', 'B', done)), week(2, match('b', 'B', 'C')), week(3, match('c', 'C', 'A'))], 'A'))
      .toMatchObject({ week: 3, opponentId: 'C', label: 'Prep Week 3 vs Team C' })
  })
  it('playoffs: the round', () => {
    const notes = JSON.stringify({ bracketMatchId: 'round-1-match-1' })
    const target = prepTarget([week(1, match('a', 'A', 'B', done)), week(2, match('p', 'A', 'C', { notes }))], 'A')
    expect(target).toMatchObject({ kind: 'match', week: 2, opponentId: 'C' })
    expect(target!.label).toMatch(/^Prep playoffs round 1 vs Team C$/)
  })
  it('completed season: the final standings; a team that is done early sees the current ones', () => {
    const over = [week(1, match('a', 'A', 'B', done), match('b', 'C', 'D', done))]
    expect(prepTarget(over, 'A')).toMatchObject({ kind: 'finished', label: 'View final standings' })
    expect(prepTarget([...over, week(2, match('c', 'C', 'D'))], 'A')).toMatchObject({ kind: 'finished', label: 'View standings' })
  })
  it('no team or no match: nothing to prep', () => {
    expect(prepTarget(schedule, null)).toBeNull()
    expect(prepTarget([], 'A')).toBeNull()
  })
})

describe('teamFixtures', () => {
  it("lists one team's season in week order with opponent, side and outcome", () => {
    expect(teamFixtures(schedule, 'A').map(f => [f.weekNumber, f.opponentName, f.isHome, f.outcome])).toEqual([
      [1, 'Team B', true, 'W'],
      [2, 'Team C', false, 'cancelled'],
      [3, 'Team D', true, 'upcoming'],
    ])
  })

  it('reads the result from winnerTeamId, and scores from the team side', () => {
    const [loss] = teamFixtures(schedule, 'B')
    expect(loss).toMatchObject({ outcome: 'L', scoreFor: 10, scoreAgainst: 9 })
    expect(teamFixtures(schedule, 'C')[0].outcome).toBe('D')
  })

  it('returns nothing for a team with no matches (bye-only or unknown team)', () => {
    expect(teamFixtures(schedule, 'Z')).toEqual([])
  })
})

describe('weeks without a match', () => {
  const cross = { notes: JSON.stringify({ note: 'Cross-conference' }) }
  const bracket = { notes: JSON.stringify({ bracketMatchId: 'round-1-match-1' }) }
  // A, B and C in one conference, X and Y in the other: C never meets them.
  const season: ScheduleWeek[] = [
    { weekNumber: 1, matches: [match('a', 'A', 'B')] },
    { weekNumber: 2, matches: [match('b', 'B', 'C')] },
    { weekNumber: 3, matches: [match('c', 'A', 'X', cross)] },
    { weekNumber: 4, matches: [match('d', 'B', 'Y', cross)] },
    { weekNumber: 5, matches: [match('e', 'A', 'B', bracket)] },
  ]
  const outcomes = (id: string) => teamFixtures(season, id).map(f => [f.weekNumber, f.outcome, f.opponentName])

  it('says Bye, or No cross-conference match for the team that never gets one, and nothing in the playoffs', () => {
    expect(outcomes('C')).toEqual([
      [1, 'bye', 'Bye'], [2, 'upcoming', 'Team B'], [3, 'bye', 'No cross-conference match'], [4, 'bye', 'No cross-conference match'],
    ])
    expect(outcomes('A').map(([week, , name]) => [week, name])).toEqual([[1, 'Team B'], [2, 'Bye'], [3, 'Team X'], [4, 'Bye'], [5, 'Team B']])
    expect(byeLabel(season, season[4], 'C')).toBeNull()
    expect(byeLabel(season, { weekNumber: 6, matches: [] }, 'C')).toBeNull()
  })

  it('is not a match: no link, and prep skips it', () => {
    render(<TeamFixtureList hrefFor={f => `/m/${f.matchId}`} fixtures={teamFixtures(season, 'C')} currentWeek={1} />)
    expect(screen.getAllByRole('link').map(l => l.getAttribute('href'))).toEqual(['/m/b'])
    expect(screen.getAllByText('No cross-conference match')).toHaveLength(2)
    expect(nextOpponent(season, 'C')).toBe('B')
  })

  it('never appears in the demo league, where every team plays every week', () => {
    for (const t of DEMO_TEAMS) expect(teamFixtures(DEMO_SCHEDULE, t.id).every(f => f.outcome !== 'bye')).toBe(true)
  })
})

describe('overrideWinnerId', () => {
  const m = { homeTeamId: 'A', awayTeamId: 'B' }
  it('follows the commissioner choice, never the score', () => {
    expect(overrideWinnerId(m, 'home')).toBe('A')
    expect(overrideWinnerId(m, 'away')).toBe('B')
    expect(overrideWinnerId(m, 'draw')).toBeNull()
  })
})

describe('TeamFixtureList (schedule inside the standings table)', () => {
  it('links every week to its matchup document, Prep before and Recap after', () => {
    render(<TeamFixtureList hrefFor={f => `/league/L1/matchup/${f.matchId}`} fixtures={teamFixtures(schedule, 'A')} currentWeek={3} />)
    const links = screen.getAllByRole('link')
    expect(links.map(l => l.getAttribute('href'))).toEqual([
      '/league/L1/matchup/m1', '/league/L1/matchup/m3', '/league/L1/matchup/m5',
    ])
    expect(links[0].textContent).toContain('Recap')
    expect(links[0].textContent).toContain('9-10')
    expect(links[1].textContent).toContain('Cancelled')
    expect(links[1].textContent).not.toContain('Prep')
    expect(links[2].textContent).toContain('Prep')
    expect(links[2].textContent).toContain('vs Team D')
  })

  it('starts phones on the latest three matches, with a button for the rest', () => {
    const season = [1, 2, 3, 4, 5, 6, 7].map(n => ({ weekNumber: n, matches: [match(`w${n}`, 'A', 'B', { status: 'completed', winnerTeamId: 'A' })] }))
    render(<TeamFixtureList hrefFor={f => `/m/${f.matchId}`} fixtures={teamFixtures(season, 'A')} currentWeek={7} />)
    const folded = () => screen.getAllByRole('listitem').filter(li => li.className.includes('max-sm:hidden')).length
    expect(folded()).toBe(4)
    expect(screen.getAllByRole('listitem')[6].className).not.toContain('hidden')
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }))
    expect(folded()).toBe(0)
  })

  it('says so when the team has no matches', () => {
    render(<TeamFixtureList hrefFor={f => `/league/L1/matchup/${f.matchId}`} fixtures={[]} currentWeek={1} />)
    expect(screen.getByText(/No matches scheduled/)).toBeTruthy()
  })
})

describe('standings recalculation and the generated point_differential column', () => {
  it('migration 058 never assigns point_differential directly (regression: no league result could be recorded)', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const sql = readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261211130000_standings_generated_differential.sql'), 'utf8')
    const body = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION'))
    expect(body).toContain('recalculate_league_standings')
    expect(body).not.toMatch(/point_differential = 0/)
    // Must keep the knockout filter from 20261211091250, or tournament records go back to 0-0-0.
    expect(body.match(/v_league\.league_type = 'knockout' OR m\.notes IS NULL/g)).toHaveLength(2)
    // The only write is the dynamic one, guarded by is_generated = 'NEVER'.
    expect(body.match(/SET point_differential =/g)).toHaveLength(1)
    expect(body).toMatch(/is_generated = 'NEVER'[\s\S]*EXECUTE 'UPDATE public\.standings SET point_differential/)
  })
})

describe('isMatchDue', () => {
  const now = Date.parse('2026-12-10T18:00:00Z')
  const open = (over: Record<string, unknown> = {}) => ({ status: 'scheduled', scheduledDate: null, weekNumber: 4, notes: null, ...over }) as Parameters<typeof isMatchDue>[0]

  it.each([
    ['this week, no time agreed', open(), false],
    ['agreed for later', open({ scheduledDate: '2026-12-10T19:00:00Z' }), false],
    ['the agreed time has passed', open({ scheduledDate: '2026-12-10T17:00:00Z' }), true],
    ['midnight UTC only marks the week', open({ scheduledDate: '2026-12-07T00:00:00Z' }), false],
    ['an earlier week', open({ weekNumber: 3 }), true],
    ['being played', open({ status: 'in_progress' }), true],
    ['one coach sent a result', open({ notes: JSON.stringify({ submissions: { away: { homeScore: 1 } } }) }), true],
    ['notes that are not JSON', open({ notes: 'bring snacks' }), false],
    ['played', open({ status: 'completed', weekNumber: 1 }), false],
    ['cancelled', open({ status: 'cancelled', weekNumber: 1 }), false],
  ])('%s', (_name, match, due) => {
    expect(isMatchDue(match, 4, now)).toBe(due)
  })
})
