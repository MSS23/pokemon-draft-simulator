import { describe, it, expect } from 'vitest'
import {
  tieExplainer,
  tiebreakSteps,
  computeTeamRecords,
  rankStandings,
  groupByDivision,
  readStandingsTiebreak,
  toStandingsGames,
  type StandingsMatch,
  type StandingsGame,
} from '@/lib/league-standings'

let n = 0
const match = (home: string, away: string, winner: string | null, ko: [number, number] = [0, 0], status = 'completed'): StandingsMatch => ({
  id: `m${++n}`, homeTeamId: home, awayTeamId: away, status, winnerTeamId: winner, homeScore: ko[0], awayScore: ko[1],
})
const games = (m: StandingsMatch, winners: string[]): StandingsGame[] => winners.map(w => ({ matchId: m.id, winnerTeamId: w }))
const row = (teamId: string, name = teamId.toUpperCase()) => ({ teamId, team: { name } })

describe('computeTeamRecords', () => {
  it('counts wins, games and KOs from completed matches only', () => {
    const m1 = match('a', 'b', 'a', [6, 2])
    const m2 = match('a', 'b', null, [0, 0], 'scheduled')
    const recs = computeTeamRecords(['a', 'b'], [m1, m2], games(m1, ['a', 'b', 'a']))
    expect(recs.get('a')).toMatchObject({ played: 1, wins: 1, losses: 0, gamesWon: 2, gamesLost: 1, gameDiff: 1, koDiff: 4, gameDiffEstimated: false })
    expect(recs.get('b')).toMatchObject({ played: 1, wins: 0, losses: 1, gameDiff: -1, koDiff: -4 })
  })

  it('treats a win with no game rows as +1 and flags it', () => {
    const recs = computeTeamRecords(['a', 'b'], [match('a', 'b', 'b')])
    expect(recs.get('b')).toMatchObject({ gameDiff: 1, gameDiffEstimated: true })
    expect(recs.get('a')).toMatchObject({ gameDiff: -1, gameDiffEstimated: true })
  })

  it('skips playoff bracket matches and teams outside the league', () => {
    const bracket = { ...match('a', 'b', 'a'), notes: '{"bracketMatchId":"x"}' }
    const recs = computeTeamRecords(['a'], [bracket, match('a', 'z', 'a')])
    expect(recs.get('a')).toMatchObject({ played: 1, wins: 1 })
    expect(recs.has('z')).toBe(false)
  })
})

describe('rankStandings', () => {
  it('ko_diff keeps the server order', () => {
    const rows = [row('b'), row('a')]
    const ranked = rankStandings(rows, [match('a', 'b', 'a')], 'ko_diff')
    expect(ranked.map(r => r.row.teamId)).toEqual(['b', 'a'])
    expect(ranked[1].record.wins).toBe(1)
  })

  it('orders by record, then game difference', () => {
    const m1 = match('a', 'c', 'a'); const m2 = match('b', 'd', 'b')
    const g = [...games(m1, ['a', 'c', 'a']), ...games(m2, ['b', 'b'])]
    const ranked = rankStandings([row('a'), row('b'), row('c'), row('d')], [m1, m2], 'record_game_diff_h2h', g)
    expect(ranked.map(r => r.row.teamId)).toEqual(['b', 'a', 'c', 'd'])
  })

  it('breaks a three-way tie on game difference first, then head-to-head', () => {
    // a, b, c all 2-1. a and b have GD +2, c has GD 0 -> c third.
    // a beat b head-to-head -> a first. d is 0-3.
    const ms = [
      match('a', 'b', 'a', [3, 4]), // a 2-1
      match('b', 'c', 'b'),         // b 2-0
      match('c', 'a', 'c'),         // c 2-1
      match('a', 'd', 'a'),         // a 2-0
      match('b', 'd', 'b'),         // b 2-1
      match('c', 'd', 'c'),         // c 2-1
    ]
    const g = [
      ...games(ms[0], ['a', 'b', 'a']),
      ...games(ms[1], ['b', 'b']),
      ...games(ms[2], ['c', 'a', 'c']),
      ...games(ms[3], ['a', 'a']),
      ...games(ms[4], ['b', 'd', 'b']),
      ...games(ms[5], ['c', 'd', 'c']),
    ]
    const ranked = rankStandings([row('d'), row('c'), row('b'), row('a')], ms, 'record_game_diff_h2h', g)
    expect(ranked.map(r => r.row.teamId)).toEqual(['a', 'b', 'c', 'd'])
    expect(ranked.map(r => r.record.gameDiff)).toEqual([2, 2, 0, -4])
  })

  it('uses KO difference when a three-way head-to-head is circular', () => {
    // a beat b, b beat c, c beat a, all 2-1; each beat d 2-0. Equal record, GD and H2H.
    const ms = [
      match('a', 'b', 'a', [4, 2]), match('b', 'c', 'b', [4, 2]), match('c', 'a', 'c', [4, 2]),
      match('a', 'd', 'a', [6, 0]), match('b', 'd', 'b', [5, 0]), match('c', 'd', 'c', [4, 0]),
    ]
    const g = ms.flatMap((m, i) => games(m, i < 3 ? [m.winnerTeamId!, m.homeTeamId === m.winnerTeamId ? m.awayTeamId : m.homeTeamId, m.winnerTeamId!] : [m.winnerTeamId!, m.winnerTeamId!]))
    const ranked = rankStandings([row('c'), row('b'), row('a'), row('d')], ms, 'record_game_diff_h2h', g)
    expect(ranked.map(r => r.row.teamId)).toEqual(['a', 'b', 'c', 'd'])
    expect(ranked.slice(0, 3).map(r => r.record.koDiff)).toEqual([6, 5, 4])
  })

  it('falls back to KO difference, then name, when head-to-head is level', () => {
    // a and b never met, same record and GD.
    const ms = [match('a', 'c', 'a', [2, 1]), match('b', 'd', 'b', [5, 1])]
    const ranked = rankStandings([row('a'), row('b'), row('c'), row('d')], ms, 'record_game_diff_h2h')
    expect(ranked.slice(0, 2).map(r => r.row.teamId)).toEqual(['b', 'a'])
    const named = rankStandings([row('y', 'Zed'), row('x', 'Abe')], [], 'record_game_diff_h2h')
    expect(named.map(r => r.row.teamId)).toEqual(['x', 'y'])
  })

  it('puts a better win rate first when teams played different numbers', () => {
    const ms = [match('a', 'c', 'a'), match('a', 'd', 'a'), match('b', 'c', 'b'), match('b', 'd', 'b'), match('b', 'e', 'e')]
    const ranked = rankStandings([row('b'), row('a')], ms, 'record_game_diff_h2h')
    expect(ranked.map(r => r.row.teamId)).toEqual(['a', 'b'])
  })
})

describe('groupByDivision', () => {
  const rows = [
    { id: '1', d: 'Moxie' }, { id: '2', d: null }, { id: '3', d: 'Intimidate' }, { id: '4', d: 'Moxie' }, { id: '5', d: '  ' },
  ]
  it('orders divisions by name, unassigned last, keeping row order', () => {
    const groups = groupByDivision(rows, r => r.d)!
    expect(groups.map(g => g.division)).toEqual(['Intimidate', 'Moxie', null])
    expect(groups[1].rows.map(r => r.id)).toEqual(['1', '4'])
    expect(groups[2].rows.map(r => r.id)).toEqual(['2', '5'])
  })
  it('returns null when no team has a division', () => {
    expect(groupByDivision([{ d: null }, { d: '' }], r => r.d)).toBeNull()
    expect(groupByDivision([], () => 'x')).toBeNull()
  })
})

describe('toStandingsGames', () => {
  it('maps match_games rows', () => {
    expect(toStandingsGames([{ match_id: 'm1', winner_team_id: 'a' }], null))
      .toEqual({ games: [{ matchId: 'm1', winnerTeamId: 'a' }], gamesUnavailable: false })
  })

  it('a failed query flags the data as unavailable instead of returning no games silently', () => {
    expect(toStandingsGames(null, { message: 'permission denied' })).toEqual({ games: [], gamesUnavailable: true })
  })
})

describe('readStandingsTiebreak', () => {
  it('defaults to ko_diff', () => {
    expect(readStandingsTiebreak(null)).toBe('ko_diff')
    expect(readStandingsTiebreak({ standingsTiebreak: 'nope' })).toBe('ko_diff')
    expect(readStandingsTiebreak({ standingsTiebreak: 'record_game_diff_h2h' })).toBe('record_game_diff_h2h')
  })
})

describe('tiebreak explanations', () => {
  const team = (teamId: string, wins = 0, draws = 0, pointDifferential = 0, losses = 0) => ({ teamId, wins, losses, draws, pointDifferential, team: { name: teamId } })
  const played = (home: string, away: string, winner: string, ko: [number, number] = [4, 0], id = `${home}${away}`): StandingsMatch =>
    ({ id, homeTeamId: home, awayTeamId: away, status: 'completed', winnerTeamId: winner, homeScore: ko[0], awayScore: ko[1], notes: null })
  const notes = (rows: ReturnType<typeof team>[], matches: StandingsMatch[], mode: 'ko_diff' | 'record_game_diff_h2h', games: { matchId: string; winnerTeamId: string }[] = []) => {
    const ranked = rankStandings(rows, matches, mode, games)
    const explain = tieExplainer(ranked, matches, mode)
    return ranked.slice(0, -1).map((r, i) => `${r.row.teamId}: ${explain(r, ranked[i + 1])}`)
  }

  it('lists the steps each order really uses', () => {
    expect(tiebreakSteps('ko_diff', { win: 2, draw: 1 }).steps).toEqual(['Points (2 per win, 1 per draw)', 'KO difference (+/-)', 'Match wins'])
    expect(tiebreakSteps('ko_diff').note).toContain('Head-to-head is not used')
    expect(tiebreakSteps('record_game_diff_h2h').steps.map(s => s.split(' (')[0])).toEqual(['Match record', 'Game difference', 'Head-to-head among the tied teams', 'KO difference', 'Team name, A to Z'])
  })

  it('default order: KO difference, then wins, then says fully tied', () => {
    expect(notes([team('A', 3, 0, 9), team('B', 2, 0, 7), team('C', 2, 0, 3), team('D', 1, 3, 3), team('E', 1, 3, 3)], [], 'ko_diff')).toEqual([
      'A: null', 'B: KO diff +7 to +3 vs C', 'C: More wins vs D', 'D: Fully tied with E',
    ])
    expect(notes([team('A'), team('B')], [], 'ko_diff')).toEqual(['A: null'])
    // Level on zero points after playing still needs a reason.
    expect(notes([team('A', 0, 0, -2, 1), team('B', 0, 0, -6, 1), team('C', 0, 0, -6, 1)], [], 'ko_diff')).toEqual(['A: KO diff -2 to -6 vs B', 'B: Fully tied with C'])
  })

  it('record order: head-to-head decides after game difference', () => {
    const level = [played('B', 'A', 'B'), played('A', 'C', 'A'), played('C', 'B', 'C')]
    expect(notes([team('A'), team('B')], [played('B', 'A', 'B'), played('A', 'X', 'A'), played('Y', 'B', 'Y')], 'record_game_diff_h2h')).toEqual(['B: Wins H2H vs A'])
    // A three-way circle: nobody leads head-to-head, so KO difference decides.
    expect(notes([team('A'), team('B'), team('C')], [{ ...level[0], homeScore: 1 }, level[1], { ...level[2], homeScore: 2 }], 'record_game_diff_h2h')).toEqual(['A: KO diff +3 to -1 vs B', 'B: KO diff -1 to -2 vs C'])
    expect(notes([team('B'), team('A')], [played('A', 'X', 'A'), played('B', 'Y', 'B')], 'record_game_diff_h2h')).toEqual(['A: Fully tied with B, listed A to Z'])
  })

  it('record order: game difference comes first', () => {
    const matches = [played('A', 'X', 'A'), played('B', 'Y', 'B')]
    const games = [['AX', 'A'], ['AX', 'A'], ['BY', 'B'], ['BY', 'B'], ['BY', 'Y']].map(([matchId, winnerTeamId]) => ({ matchId, winnerTeamId }))
    expect(notes([team('B'), team('A')], matches, 'record_game_diff_h2h', games)).toEqual(['A: Game diff +2 to +1 vs B'])
  })
})
