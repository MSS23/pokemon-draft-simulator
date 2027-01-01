/**
 * A week's highlights (pure), worked out from its completed matches on every read, so they follow corrected
 * results. Same source and rules as the MVP table (src/lib/league-mvp.ts), so the two never disagree.
 * Matches compare KO totals, not games: a match without KOs or without a winner is left out, and so is every
 * match when `koScores` is false: a knockout, whose players enter games won as the score (TournamentMatchView).
 */
import { mvpRows, rankMvp, type MvpRow, type MvpSource, type MvpTeam } from '@/lib/league-mvp'
import type { ScoutMatchRow } from '@/lib/scouting'

export interface MonHighlight { mon: MvpRow; count: number; tied: MvpRow[] }
export interface MatchResult { matchId: string; winner: string; loser: string; winnerKos: number; loserKos: number }
export interface MatchHighlight extends MatchResult { tied: MatchResult[] }
export interface WeekHighlights {
  koLeader: MonHighlight | null
  /** At least two faints: one each is nothing to point out. */
  mostFaints: MonHighlight | null
  biggestWin: MatchHighlight | null
  /** Null unless it was closer than the biggest win. */
  closestMatch: MatchHighlight | null
}

/** Weeks with a completed match, latest first. */
export const highlightWeeks = (matches: readonly ScoutMatchRow[]): number[] =>
  [...new Set(matches.filter(m => m.status === 'completed').map(m => m.week_number))].sort((a, b) => b - a)

const margin = (r: MatchResult) => r.winnerKos - r.loserKos

export function weekHighlights(source: MvpSource, teams: readonly MvpTeam[], week: number, koScores = true): WeekHighlights {
  const matches = source.matches.filter(m => m.status === 'completed' && m.week_number === week)
  const ranked = rankMvp(mvpRows({ ...source, matches }, teams), 'kos')
  const most = (count: (r: MvpRow) => number, least: number): MonHighlight | null => {
    const best = Math.max(0, ...ranked.map(count))
    const [mon, ...tied] = ranked.filter(r => count(r) === best)
    return mon && best >= least ? { mon, count: best, tied } : null
  }

  const names = new Map(teams.map(t => [t.id, t.name]))
  const results = (koScores ? matches : []).flatMap((m): MatchResult[] => {
    const kos = [m.home_score ?? 0, m.away_score ?? 0]
    const sides = [names.get(m.home_team_id), names.get(m.away_team_id)]
    const won = [m.home_team_id, m.away_team_id].indexOf(m.winner_team_id ?? '')
    const [winner, loser] = [sides[won], sides[1 - won]]
    return won < 0 || !winner || !loser || kos[0] + kos[1] === 0 ? []
      : [{ matchId: m.id, winner, loser, winnerKos: kos[won], loserKos: kos[1 - won] }]
  }).sort((a, b) => b.winnerKos - a.winnerKos || a.winner.localeCompare(b.winner))
  const pick = (score: (r: MatchResult) => number): MatchHighlight | null => {
    const best = Math.max(...results.map(score))
    const [first, ...tied] = results.filter(r => score(r) === best)
    return first ? { ...first, tied } : null
  }
  const biggest = pick(margin)
  const biggestWin = biggest && margin(biggest) > 0 ? biggest : null
  const closest = pick(r => -Math.abs(margin(r)))
  return {
    koLeader: most(r => r.kos, 1),
    mostFaints: most(r => r.deaths, 2),
    biggestWin,
    closestMatch: closest && (!biggestWin || Math.abs(margin(closest)) < margin(biggestWin)) ? closest : null,
  }
}
