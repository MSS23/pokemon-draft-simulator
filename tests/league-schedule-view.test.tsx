import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { teamFixtures, nextOpponent, overrideWinnerId, type ScheduleWeek } from '@/lib/league-schedule-view'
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
