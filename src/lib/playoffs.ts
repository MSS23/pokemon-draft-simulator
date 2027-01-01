/**
 * Season playoffs (pure, no I/O): seeding, the lock, and results folded in from real matches.
 *
 * The bracket lives in leagues.settings.playoff. Status 'setup' = unlocked (seeds can be swapped);
 * lockBracket() moves it to 'in-progress'. Each playable pairing also gets a `matches` row whose notes
 * carry { bracketMatchId }, which standings already leave out, so coaches prep and report as usual.
 */
import { isPlayoffMatch, reportedSeries } from '@/lib/league-standings'
import { scoutGames } from '@/lib/scouting'
import type { PlayoffCard } from '@/lib/share-card'
import {
  createTournament, exportTournament, importTournament, reportMatchResult, startTournament,
  type Match as BracketMatch, type Round, type Tournament,
} from '@/lib/tournament-service'

export const PLAYOFF_SIZES = [4, 8] as const

/** Bracket sizes a league can fill; a league of 2 or 3 teams still gets a final. */
export function playoffSizes(teamCount: number): number[] {
  const fit = PLAYOFF_SIZES.filter(n => n <= teamCount)
  return fit.length ? fit : teamCount >= 2 ? [2] : []
}

const copy = (t: Tournament) => importTournament(exportTournament(t))

/** An unlocked bracket of the top `size` teams, seeded in the order given (the standings order shown). */
export function seedPlayoffs(name: string, ranked: readonly { id: string; name: string }[], size: number): Tournament {
  if (!playoffSizes(ranked.length).includes(size)) throw new Error(`A ${size}-team bracket needs ${size} teams`)
  return createTournament(name, 'single-elimination', ranked.slice(0, size).map((t, i) => ({ id: t.id, teamId: t.id, name: t.name, seed: i + 1 })))
}

const assertUnlocked = (t: Tournament) => {
  if (t.status !== 'setup') throw new Error('The bracket is locked, so its seeds cannot change')
}

/** Trades two teams' seeds. Refused once the bracket is locked. */
export function swapSeeds(t: Tournament, teamA: string, teamB: string): Tournament {
  assertUnlocked(t)
  const a = t.participants.find(p => p.id === teamA)
  const b = t.participants.find(p => p.id === teamB)
  if (!a || !b || a === b) throw new Error('Choose two different teams in the bracket')
  return {
    ...t,
    participants: t.participants
      .map(p => (p === a ? { ...p, seed: b.seed } : p === b ? { ...p, seed: a.seed } : p))
      .sort((x, y) => (x.seed ?? 0) - (y.seed ?? 0)),
  }
}

export function lockBracket(t: Tournament): Tournament {
  assertUnlocked(t)
  return startTournament(copy(t))
}

/** Rounds to draw: the pairings the current seeds would give while unlocked. */
export const bracketRounds = (t: Tournament): Round[] =>
  t.status === 'setup' && t.participants.length > 1 ? startTournament(copy(t)).rounds : t.rounds

/** "Quarter-Finals" -> "Quarterfinals". */
export const roundLabel = (name: string): string => name.replace(/-(\w)/, (_, c: string) => c.toLowerCase())

/** The league match a bracket pairing is played as (camelCase, as the pages hold it). */
export interface PlayoffRow {
  id: string
  status: string
  homeTeamId: string
  awayTeamId: string
  winnerTeamId: string | null
  battleFormat?: string
  notes?: string | null
  updatedAt?: string
}

/** Games in a full series of this match: 3 for "best_of_3". */
export const bestOf = (row: Pick<PlayoffRow, 'battleFormat'>): number => Number(/^best_of_(\d+)$/.exec(row.battleFormat ?? '')?.[1] ?? 3)

/** True for a score a finished series can end on: one side has just reached the majority. */
export function isFinalSeries(games: number, a: number, b: number): boolean {
  const need = Math.ceil(games / 2)
  return Number.isInteger(a) && Number.isInteger(b) && Math.max(a, b) === need && Math.min(a, b) >= 0 && a !== b
}

export function bracketMatchId(notes: string | null | undefined): string | null {
  if (!isPlayoffMatch(notes)) return null
  try {
    const id = JSON.parse(notes!)?.bracketMatchId
    return typeof id === 'string' ? id : null
  } catch { return null }
}

/** 1 for a first-round playoff match, null for a regular-season one. */
export function playoffRound(notes: string | null | undefined): number | null {
  const round = /^round-(\d+)-/.exec(bracketMatchId(notes) ?? '')?.[1]
  return round ? Number(round) : null
}

/** Games won [home, away] in a match report. */
export const gamesWon = (games: readonly { winner?: string | null }[]): [number, number] =>
  [games.filter(g => g.winner === 'home').length, games.filter(g => g.winner === 'away').length]

/** Games won [home, away] as the commissioner or the kept match report recorded them, finished or not; null when neither says. */
function playedSeries(row: PlayoffRow): [number, number] | null {
  const reported = reportedSeries({ ...row, homeScore: null, awayScore: null })
  if (reported) return reported
  const games = scoutGames([{
    id: row.id, week_number: 0, status: row.status, home_team_id: row.homeTeamId, away_team_id: row.awayTeamId, notes: row.notes ?? null,
  }], row.homeTeamId)
  return games.length ? [games.filter(g => g.won === true).length, games.filter(g => g.won === false).length] : null
}

/** The series score to show; null when nothing says, or it contradicts the winner. */
export function seriesScore(row: PlayoffRow): [number, number] | null {
  const [home, away] = playedSeries(row) ?? [0, 0]
  return row.winnerTeamId === (home > away ? row.homeTeamId : row.awayTeamId) && home !== away ? [home, away] : null
}

/** True when a match was completed on a series that is known not to be finished (1-0 in a best of three). */
export function endedEarly(row: PlayoffRow): boolean {
  const played = row.status === 'completed' ? playedSeries(row) : null
  return !!played && !isFinalSeries(bestOf(row), ...played)
}

interface SentResult { winnerTeamId?: string | null; homeScore?: number; awayScore?: number; report?: { games?: { winner?: string | null }[] } }

/**
 * The side whose submitted result says the same as a final score [home, away], or null. One with a game report
 * comes first, since its details are what scouting and the MVP read.
 */
export function agreeingSide(sent: { home?: SentResult; away?: SentResult } | undefined, winnerId: string, series: readonly number[]): 'home' | 'away' | null {
  const games = (side: 'home' | 'away') => sent?.[side]?.report?.games ?? []
  const agrees = (['home', 'away'] as const).filter(side => sent?.[side]?.winnerTeamId === winnerId
    && (!games(side).length || gamesWon(games(side)).join() === series.join()))
  return agrees.find(side => games(side).length) ?? agrees[0] ?? null
}

/**
 * Match notes after a commissioner entered a result directly. A confirmed result that keeps its winner keeps its
 * notes: an approval (null included) was a choice, and both coaches can send this same score with different KOs.
 * Otherwise the rule of a bracket score: `approvedSide` is the side whose submission says exactly this result
 * (winner and KO totals), else null. If both do, the side approved before a changed winner, then one with a report.
 */
export function settleSubmissions(
  notes: string | null,
  before: { status: string; winnerTeamId: string | null },
  after: { homeScore: number; awayScore: number; winnerTeamId: string | null },
  at: string,
  /** The caller saves this result's own KO rows too (recorder, live scorer); an override only states the result. */
  savesKos = false,
): string | null {
  let parsed: Record<string, unknown> & { approvedSide?: 'home' | 'away' | null; droppedSide?: 'home' | 'away'; droppedWinner?: string | null; koRowsRejected?: boolean; submissions?: { home?: SentResult; away?: SentResult } }
  try { parsed = JSON.parse(notes!) } catch { return notes }
  const sent = parsed?.submissions
  if (!sent) {
    if (parsed !== null && typeof parsed !== 'object') return notes
    if (savesKos) return parsed?.koRowsRejected ? JSON.stringify({ ...parsed, koRowsRejected: false, droppedWinner: undefined }) : notes
    if (before.status !== 'completed' || before.winnerTeamId === after.winnerTeamId) return notes
    // The saved KO rows belong to the winner they were entered with, and count again when that winner is back.
    const rowsOf = parsed?.droppedWinner === undefined ? before.winnerTeamId : parsed.droppedWinner
    return JSON.stringify({ ...parsed, droppedWinner: rowsOf, koRowsRejected: rowsOf !== after.winnerTeamId })
  }
  const confirmed = before.status === 'completed' && parsed.confirmationStatus === 'confirmed'
  if (confirmed && before.winnerTeamId === after.winnerTeamId) return notes
  const hasReport = (side: 'home' | 'away') => !!sent[side]?.report?.games?.length
  const first = parsed.approvedSide ?? parsed.droppedSide ?? (hasReport('away') && !hasReport('home') ? 'away' : 'home')
  const side = ([first, first === 'home' ? 'away' : 'home'] as const).find(s => sent[s] && (sent[s].winnerTeamId ?? null) === after.winnerTeamId
    && sent[s].homeScore === after.homeScore && sent[s].awayScore === after.awayScore) ?? null
  const dropped = confirmed && parsed.approvedSide !== null && first !== side
  return JSON.stringify({
    ...parsed, confirmationStatus: 'confirmed', approvedSide: side, approvedAt: at,
    // Remembered so changing the winner back restores it.
    ...(dropped && { droppedSide: first }),
    // Its KO rows never count while another result stands. With a report this is never cleared: a report approved
    // later is read itself, not the rows. Without one the rows are all there is, so its result brings them back.
    ...(dropped && { koRowsRejected: true }),
    ...(side && side === parsed.droppedSide && !hasReport('home') && !hasReport('away') && { koRowsRejected: false }),
  })
}

export const rowsByBracketMatch = <R extends PlayoffRow>(rows: readonly R[]): Map<string, R> =>
  new Map(rows.flatMap(r => { const id = bracketMatchId(r.notes); return id ? [[id, r] as const] : [] }))

export const sameTeams = (m: BracketMatch, r: PlayoffRow) =>
  !!m.participant1 && !!m.participant2 && [r.homeTeamId, r.awayTeamId].sort().join() === [m.participant1.id, m.participant2.id].sort().join()

/** The bracket with every completed league match entered, except a series that ended early. Same object when there is nothing new. */
export function foldResults(t: Tournament, rows: readonly PlayoffRow[]): Tournament {
  if (t.status !== 'in-progress') return t
  const linked = rowsByBracketMatch(rows)
  let out = t
  // In round order, so a semifinal result is in place before the final is looked at.
  for (const id of t.rounds.flatMap(r => r.matches.map(m => m.id))) {
    const m = out.rounds.flatMap(r => r.matches).find(x => x.id === id)!
    const row = linked.get(id)
    if (!row || row.status !== 'completed' || m.status !== 'pending' || !row.winnerTeamId || !sameTeams(m, row) || endedEarly(row)) continue
    const s = seriesScore(row)
    const home1 = m.participant1!.id === row.homeTeamId
    out = reportMatchResult(out === t ? copy(t) : out, id, row.winnerTeamId,
      s ? { participant1: home1 ? s[0] : s[1], participant2: home1 ? s[1] : s[0] } : undefined)
  }
  return out
}

/** Playable pairings that have no league match yet. */
export function missingRows(t: Tournament, rows: readonly PlayoffRow[]): BracketMatch[] {
  const linked = rowsByBracketMatch(rows)
  return t.status === 'setup' ? [] : t.rounds.flatMap(r => r.matches)
    .filter(m => m.status === 'pending' && m.participant1?.teamId && m.participant2?.teamId && !linked.has(m.id))
}

/** True when a commissioner's visit should bring the bracket and the league's matches back in step. */
export const needsSync = (t: Tournament, rows: readonly PlayoffRow[]): boolean =>
  missingRows(t, rows).length > 0 || foldResults(t, rows) !== t

/** The bracket as a share card: its last three rounds, and the champion once there is one. */
export function playoffCard(league: string, t: Tournament, mvp: PlayoffCard['mvp'], colorOf: (teamId: string) => string): PlayoffCard {
  const side = (m: BracketMatch, n: 1 | 2) => {
    const p = n === 1 ? m.participant1 : m.participant2
    return p ? { name: p.name, seed: p.seed, score: n === 1 ? m.score?.participant1 : m.score?.participant2, won: m.winner?.id === p.id } : null
  }
  return {
    kind: 'playoff', league, mvp: mvp ?? null,
    champion: t.winner ? { name: t.winner.name, color: colorOf(t.winner.id) } : null,
    rounds: bracketRounds(t).slice(-3).map(r => ({ name: roundLabel(r.name), matches: r.matches.map(m => [side(m, 1), side(m, 2)] as const) })),
  }
}
