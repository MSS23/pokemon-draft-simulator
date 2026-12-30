/**
 * League standings: tiebreak modes and division grouping (pure, no I/O).
 *
 * 'ko_diff' keeps the server order from recalculate_league_standings
 * (points, then KO differential, then wins).
 * 'record_game_diff_h2h' is the draft-sheet order: record, then game
 * differential, then head-to-head among the tied teams, then KO
 * differential, then name. It is computed here from the league's matches
 * and match_games rows, so no RPC change is needed.
 */
import { keptSeries, seriesConflict } from '@/lib/scouting'

export type StandingsTiebreak = 'ko_diff' | 'record_game_diff_h2h'

export const DEFAULT_STANDINGS_TIEBREAK: StandingsTiebreak = 'ko_diff'

export const STANDINGS_TIEBREAK_OPTIONS: { value: StandingsTiebreak; label: string; order: string }[] = [
  {
    value: 'ko_diff',
    label: 'Points, then KO difference',
    order: 'Ranked by points (win = 3), then KO difference, then wins.',
  },
  {
    value: 'record_game_diff_h2h',
    label: 'Record, game difference, head-to-head',
    order:
      'Ranked by record (win %, then wins), then game difference (games won minus games lost), ' +
      'then head-to-head record among the tied teams, then KO difference, then team name.',
  },
]

/** Reads `standingsTiebreak` from a league settings object; anything else means the default. */
export function readStandingsTiebreak(settings: unknown): StandingsTiebreak {
  const v = (settings as { standingsTiebreak?: unknown } | null | undefined)?.standingsTiebreak
  return v === 'record_game_diff_h2h' ? v : DEFAULT_STANDINGS_TIEBREAK
}

/** "3-1", or "3-1-1" once there is a draw. */
export const seasonRecord = (s: { wins: number; losses: number; draws: number }): string =>
  `${s.wins}-${s.losses}${s.draws ? `-${s.draws}` : ''}`

export interface StandingsMatch {
  id: string
  homeTeamId: string
  awayTeamId: string
  status: string
  winnerTeamId: string | null
  /** Total KOs (see match-score.ts). */
  homeScore: number | null
  awayScore: number | null
  notes?: string | null
  /** Games won [home, away] counted from match_games, for results whose notes do not say. */
  gameWins?: [number, number]
}

/**
 * Games won [home, away] in a completed match: what the commissioner or an import recorded, else the coaches'
 * kept submission, else the saved games. A pair that contradicts the winner is skipped. Never infer individual games.
 * Null when the coaches sent different series and nobody approved one: the saved games are one coach's too.
 */
export function reportedSeries(m: StandingsMatch): [number, number] | null {
  if (m.status !== 'completed') return null
  let notes: Record<string, unknown> = {}
  try { notes = Object(JSON.parse(m.notes ?? 'null')) } catch { /* legacy plain-text note */ }
  for (const pair of [notes.reportedSeries, keptSeries(notes), seriesConflict(notes) ? null : m.gameWins]) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(n => Number.isInteger(n) && n >= 0 && n <= 3)) continue
    const [home, away] = pair
    if (home !== away && m.winnerTeamId === (home > away ? m.homeTeamId : m.awayTeamId)) return [home, away]
  }
  return null
}

/**
 * The score [home, away] to print for a completed match, the same on every page: games won. homeScore / awayScore
 * are KO totals, so a series entered with game winners only is 0-0 there. A best of one shows its KOs when it has any.
 */
export function matchScore(m: StandingsMatch): [number, number] {
  const kos: [number, number] = [m.homeScore ?? 0, m.awayScore ?? 0]
  const series = reportedSeries(m)
  return series && (series[0] + series[1] > 1 || kos[0] + kos[1] === 0) ? series : kos
}

export interface StandingsGame {
  matchId: string
  winnerTeamId: string | null
}

/**
 * match_games rows as standings games. A failed query returns no games and
 * gamesUnavailable, so the page says standings may be estimated instead of
 * silently counting every result as 1-0.
 */
export function toStandingsGames(
  rows: { match_id: string; winner_team_id: string | null }[] | null,
  error: { message: string } | null,
): { games: StandingsGame[]; gamesUnavailable: boolean } {
  if (error) return { games: [], gamesUnavailable: true }
  return { games: (rows ?? []).map(g => ({ matchId: g.match_id, winnerTeamId: g.winner_team_id })), gamesUnavailable: false }
}

export interface TeamRecord {
  teamId: string
  played: number
  wins: number
  losses: number
  draws: number
  gamesWon: number
  gamesLost: number
  gameDiff: number
  koFor: number
  koAgainst: number
  koDiff: number
  /** True when at least one counted match had no per-game rows (a win then counts as 1-0 in games). */
  gameDiffEstimated: boolean
}

const emptyRecord = (teamId: string): TeamRecord => ({
  teamId, played: 0, wins: 0, losses: 0, draws: 0,
  gamesWon: 0, gamesLost: 0, gameDiff: 0, koFor: 0, koAgainst: 0, koDiff: 0,
  gameDiffEstimated: false,
})

/** A playoff bracket match (its notes hold bracketMatchId): never counted in season standings. */
export const isPlayoffMatch = (notes: string | null | undefined): boolean => (notes ?? '').includes('bracketMatchId')

/** Completed matches that count for standings (playoff bracket rows excluded, as in the RPC). */
function countedMatches(matches: StandingsMatch[]): StandingsMatch[] {
  return matches.filter(m => m.status === 'completed' && !isPlayoffMatch(m.notes))
}

/**
 * Per-team record from completed matches. Game difference comes from
 * reportedSeries, the series every page prints, so match_games never overrules
 * it. A result with no series that fits its winner counts as 1-0 (0-0 for a
 * draw) and sets gameDiffEstimated.
 */
export function computeTeamRecords(
  teamIds: string[],
  matches: StandingsMatch[],
  games: StandingsGame[] = []
): Map<string, TeamRecord> {
  const records = new Map(teamIds.map(id => [id, emptyRecord(id)]))
  const gamesByMatch = new Map<string, StandingsGame[]>()
  for (const g of games) {
    if (!g.winnerTeamId) continue
    const list = gamesByMatch.get(g.matchId) ?? []
    list.push(g)
    gamesByMatch.set(g.matchId, list)
  }

  for (const m of countedMatches(matches)) {
    const home = records.get(m.homeTeamId)
    const away = records.get(m.awayTeamId)
    const won = (teamId: string) => (gamesByMatch.get(m.id) ?? []).filter(g => g.winnerTeamId === teamId).length
    const gameWins: [number, number] = [won(m.homeTeamId), won(m.awayTeamId)]
    const drawn = !m.winnerTeamId && gameWins[0] > 0 && gameWins[0] === gameWins[1]
    const series = drawn ? gameWins : reportedSeries({ ...m, gameWins })
    const [homeGames, awayGames] = series ?? [m.winnerTeamId === m.homeTeamId ? 1 : 0, m.winnerTeamId === m.awayTeamId ? 1 : 0]
    const sides: [TeamRecord | undefined, string, number, number, number, number][] = [
      [home, m.homeTeamId, homeGames, awayGames, m.homeScore ?? 0, m.awayScore ?? 0],
      [away, m.awayTeamId, awayGames, homeGames, m.awayScore ?? 0, m.homeScore ?? 0],
    ]
    for (const [r, id, gw, gl, kf, ka] of sides) {
      if (!r) continue // cross-conference opponent: only this league's teams are ranked
      r.played++
      if (m.winnerTeamId === id) r.wins++
      else if (m.winnerTeamId) r.losses++
      else r.draws++
      r.gamesWon += gw
      r.gamesLost += gl
      r.koFor += kf
      r.koAgainst += ka
      if (!series) r.gameDiffEstimated = true
    }
  }
  for (const r of records.values()) {
    r.gameDiff = r.gamesWon - r.gamesLost
    r.koDiff = r.koFor - r.koAgainst
  }
  return records
}

const winPct = (r: TeamRecord) => (r.played > 0 ? (r.wins + r.draws * 0.5) / r.played : 0)

/** Net head-to-head wins for each team, counting only matches between teams in `group`. */
function headToHead(group: string[], matches: StandingsMatch[]): Map<string, number> {
  const inGroup = new Set(group)
  const net = new Map(group.map(id => [id, 0]))
  for (const m of countedMatches(matches)) {
    if (!inGroup.has(m.homeTeamId) || !inGroup.has(m.awayTeamId) || !m.winnerTeamId) continue
    const loser = m.winnerTeamId === m.homeTeamId ? m.awayTeamId : m.homeTeamId
    net.set(m.winnerTeamId, (net.get(m.winnerTeamId) ?? 0) + 1)
    net.set(loser, (net.get(loser) ?? 0) - 1)
  }
  return net
}

export interface RankedRow<T> {
  row: T
  record: TeamRecord
}

/** 'record_game_diff_h2h' before head-to-head: win %, wins, fewer losses, game difference. */
const byRecord = (a: TeamRecord, b: TeamRecord): number =>
  winPct(b) - winPct(a) || b.wins - a.wins || a.losses - b.losses
const byRecordAndGames = (a: TeamRecord, b: TeamRecord): number => byRecord(a, b) || b.gameDiff - a.gameDiff

/**
 * The last tiebreak: team name A to Z, then id. By lower-case code point, not by the viewer's language, so every
 * viewer sees one order and `waiver_priority_order` (066) can reverse it exactly.
 */
function compareTeams(a: { teamId: string; team?: { name: string } | null }, b: typeof a): number {
  const keys = (x: typeof a) => [(x.team?.name ?? '').toLowerCase(), x.teamId]
  const [nameA, idA] = keys(a), [nameB, idB] = keys(b)
  return nameA < nameB ? -1 : nameA > nameB ? 1 : idA < idB ? -1 : idA > idB ? 1 : 0
}

/**
 * Orders standings rows. 'ko_diff' keeps the input order (the server rank);
 * 'record_game_diff_h2h' sorts by record, game difference, head-to-head, KO
 * difference, name. Every row gets its computed record either way.
 */
export function rankStandings<T extends { teamId: string; team?: { name: string } | null }>(
  rows: T[],
  matches: StandingsMatch[],
  tiebreak: StandingsTiebreak,
  games: StandingsGame[] = []
): RankedRow<T>[] {
  const records = computeTeamRecords(rows.map(r => r.teamId), matches, games)
  const ranked = rows.map(row => ({ row, record: records.get(row.teamId)! }))
  if (tiebreak === 'ko_diff') return ranked

  const primary = (a: RankedRow<T>, b: RankedRow<T>) => byRecordAndGames(a.record, b.record)

  ranked.sort(primary)
  const out: RankedRow<T>[] = []
  for (let i = 0; i < ranked.length; ) {
    let j = i + 1
    while (j < ranked.length && primary(ranked[i], ranked[j]) === 0) j++
    const tied = ranked.slice(i, j)
    if (tied.length > 1) {
      const h2h = headToHead(tied.map(t => t.row.teamId), matches)
      tied.sort((a, b) =>
        (h2h.get(b.row.teamId) ?? 0) - (h2h.get(a.row.teamId) ?? 0) ||
        b.record.koDiff - a.record.koDiff ||
        compareTeams(a.row, b.row)
      )
    }
    out.push(...tied)
    i = j
  }
  return out
}

export interface PointsRule { win: number; draw: number }

/** The order this league really uses, one step per line, for the Tiebreakers popover. */
export function tiebreakSteps(tiebreak: StandingsTiebreak, points: PointsRule = { win: 3, draw: 1 }): { steps: string[]; note: string } {
  return tiebreak === 'ko_diff'
    ? {
        steps: [`Points (${points.win} per win, ${points.draw} per draw)`, 'KO difference (+/-)', 'Match wins'],
        note: 'Head-to-head is not used in this order. Teams level on all three have no set order between them.',
      }
    : {
        steps: ['Match record (win %, then wins, then fewer losses)', 'Game difference (games won minus games lost)', 'Head-to-head among the tied teams', 'KO difference', 'Team name, A to Z'],
        note: 'Head-to-head counts only matches between the teams that are still tied.',
      }
}

type StandingLike = { teamId: string; wins: number; losses: number; draws: number; pointDifferential: number; team?: { name: string } | null }
const plus = (n: number) => `${n > 0 ? '+' : ''}${n}`

/**
 * Why `upper` is listed above `lower` when the two are tied on record (points in 'ko_diff'), by the same
 * comparisons that made the order. Null when they are not tied, or nobody has played.
 */
export function tieExplainer<T extends StandingLike>(
  ranked: RankedRow<T>[], matches: StandingsMatch[], tiebreak: StandingsTiebreak, points: PointsRule = { win: 3, draw: 1 },
): (upper: RankedRow<T>, lower: RankedRow<T>) => string | null {
  const name = (x: RankedRow<T>) => x.row.team?.name ?? 'the team below'
  if (tiebreak === 'ko_diff') {
    const pts = (x: RankedRow<T>) => x.row.wins * points.win + x.row.draws * points.draw
    const played = (x: RankedRow<T>) => x.row.wins + x.row.losses + x.row.draws > 0
    return (a, b) => {
      if (pts(a) !== pts(b) || !(played(a) || played(b))) return null
      const [ka, kb] = [a.row.pointDifferential, b.row.pointDifferential]
      if (ka !== kb) return ka > kb ? `KO diff ${plus(ka)} to ${plus(kb)} vs ${name(b)}` : null
      if (a.row.wins !== b.row.wins) return a.row.wins > b.row.wins ? `More wins vs ${name(b)}` : null
      return `Fully tied with ${name(b)}`
    }
  }
  return (a, b) => {
    if (byRecord(a.record, b.record) !== 0 || a.record.played === 0) return null
    if (a.record.gameDiff !== b.record.gameDiff) return `Game diff ${plus(a.record.gameDiff)} to ${plus(b.record.gameDiff)} vs ${name(b)}`
    const group = ranked.filter(x => byRecordAndGames(x.record, a.record) === 0).map(x => x.row.teamId)
    const h2h = headToHead(group, matches)
    if ((h2h.get(a.row.teamId) ?? 0) > (h2h.get(b.row.teamId) ?? 0)) {
      return group.length === 2 ? `Wins H2H vs ${name(b)}` : `Better H2H than ${name(b)} among ${group.length} tied teams`
    }
    if (a.record.koDiff !== b.record.koDiff) return `KO diff ${plus(a.record.koDiff)} to ${plus(b.record.koDiff)} vs ${name(b)}`
    return `Fully tied with ${name(b)}, listed A to Z`
  }
}

export interface DivisionGroup<T> {
  /** null = teams without a division. */
  division: string | null
  rows: T[]
}

/**
 * Splits already-ranked rows into divisions, keeping their order (so the
 * in-division rank is index + 1). Divisions are sorted by name, unassigned
 * last. Returns null when no row has a division: show the single table.
 */
export function groupByDivision<T>(
  rows: T[],
  divisionOf: (row: T) => string | null | undefined
): DivisionGroup<T>[] | null {
  const groups = new Map<string | null, T[]>()
  for (const row of rows) {
    const d = divisionOf(row)?.trim() || null
    const list = groups.get(d) ?? []
    list.push(row)
    groups.set(d, list)
  }
  if (![...groups.keys()].some(k => k !== null)) return null
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, undefined, { sensitivity: 'base' })))
    .map(([division, list]) => ({ division, rows: list }))
}
