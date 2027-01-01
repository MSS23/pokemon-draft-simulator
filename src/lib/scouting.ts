/**
 * Opponent scouting from completed match reports (spec batch4 §3.5).
 *
 * One aggregation over normalised game records. A game's Pokemon come from its
 * stored bring list (`source: 'brought'`) or, for reports made before bring
 * lists were saved, from who scored or fainted (`source: 'inferred'`, shown as
 * "Seen scoring or fainting"). Only completed matches are read, and only what
 * was observed in play: never prep, Build sets or team sheets (CTS privacy).
 */

import { matchScore } from '@/lib/league-standings'
import { shownReplayUrl } from '@/lib/showdown-replay'
import { parseYouTubeUrl } from '@/lib/match-video'
import { pasteField } from '@/lib/pokepaste-parser'
import type { RevealedSet } from '@/lib/showdown-replay'

export type BringSource = 'brought' | 'inferred'
type Side = 'home' | 'away'

/** The matches columns scouting reads. */
export interface ScoutMatchRow {
  id: string
  /** The league it was played in: a team's history can cross leagues. */
  league_id?: string
  week_number: number
  status: string
  home_team_id: string
  away_team_id: string
  notes: string | null
  youtube_url?: string | null
  home_score?: number | null
  away_score?: number | null
  winner_team_id?: string | null
  scheduled_date?: string | null
  completed_at?: string | null
  /** Games won [home, away] from match_games, for results saved without a series. */
  gameWins?: [number, number]
}

/** The row as `matchScore` reads it. */
export const scoredMatch = (m: ScoutMatchRow) => ({
  id: m.id, status: m.status, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, homeScore: m.home_score ?? 0,
  awayScore: m.away_score ?? 0, winnerTeamId: m.winner_team_id ?? null, notes: m.notes, gameWins: m.gameWins,
})

/** Per-Pokemon numbers for one game. */
export interface MonLine { direct: number; passive: number; faints: number }

/** One game as scouting sees it, from one team's side. Keys are pick ids or "species:<Name>". */
export interface ScoutGame {
  matchId: string
  weekNumber: number
  /** 0 = whole series (legacy totals without per-game detail). */
  gameNumber: number
  source: BringSource
  mons: string[]
  leads: string[]
  tera: { mon: string; type: string }[]
  stats: Record<string, MonLine>
  /** What each Pokemon showed (replays); null when the report did not record it. */
  revealed: Record<string, RevealedSet> | null
  won: boolean | null
  replayUrl?: string
  /** Each different recording of the game, from either coach; the kept report's first. */
  vodUrls: string[]
}

/** One value seen in replays and the weeks it was seen in, latest first. */
export interface Observed { value: string; weeks: number[] }
/** Everything a Pokemon showed over past weeks, each list ordered latest week first. */
export interface ObservedSet { items: Observed[]; abilities: Observed[]; moves: Observed[]; tera: Observed[] }

export interface ScoutMon {
  key: string
  /** Weeks it appeared in, ascending. */
  weeks: number[]
  revealed: ObservedSet
  /** Games this Pokemon appeared in (brought + seen). */
  games: number
  broughtGames: number
  seenGames: number
  leads: number
  tera: { type: string; week: number }[]
  direct: number
  passive: number
  faints: number
}

export interface ScoutLink { matchId: string; weekNumber: number; gameNumber: number; kind: 'replay' | 'vod'; url: string }

export interface ScoutReport {
  gamesPlayed: number
  /** Games with a known lead (replays). */
  leadGames: number
  inferredGames: number
  mons: ScoutMon[]
  links: ScoutLink[]
  games: ScoutGame[]
}

/**
 * Legacy per-series K/D (match_pokemon_kos rows or league seriesTotals): match id -> team id -> pick id.
 * The team is the one the Pokemon played for in that match, not its current owner.
 */
export type LegacyTotals = Map<string, Record<string, Record<string, { k: number; d: number }>>>

/** A completed trade, as ownerAtMatch reads it. */
export interface PastTrade { team_a_id: string; team_b_id: string; team_a_gives: string[]; team_b_gives: string[]; completed_at: string | null }

/**
 * The side of a past match a Pokemon played for: its current owner with every later trade undone.
 * A match counts as played on the earlier of its scheduled and completed dates, because sheet results
 * are entered afterwards. Null when neither side is known to have owned it.
 */
export function ownerAtMatch(
  match: Pick<ScoutMatchRow, 'home_team_id' | 'away_team_id' | 'scheduled_date' | 'completed_at'>,
  pickId: string, currentTeamId: string | undefined, trades: readonly PastTrade[],
): string | null {
  const played = Math.min(...[match.scheduled_date, match.completed_at].flatMap(d => (d ? [Date.parse(d)] : [])))
  const inMatch = (team: string | undefined): team is string => team === match.home_team_id || team === match.away_team_id
  const at = (t: PastTrade) => (t.completed_at ? Date.parse(t.completed_at) : 0)
  let owner = currentTeamId
  for (const t of [...trades].sort((a, b) => at(b) - at(a))) {
    if (inMatch(owner) && at(t) <= played) break
    if (t.team_a_gives.includes(pickId)) owner = t.team_a_id
    else if (t.team_b_gives.includes(pickId)) owner = t.team_b_id
  }
  return inMatch(owner) ? owner : null
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [])
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
const https = (v: unknown): string | undefined => (typeof v === 'string' && /^https:\/\/\S+$/.test(v) ? v : undefined)

const MAX_TEXT = 60
const MAX_MOVES = 12 // over 4 only for oddities such as Mimic; bounds a hand-edited report

/** A stored name (item, ability, move, Tera Type) as one bounded line; undefined when nothing is left. */
const text = (x: unknown): string | undefined => (typeof x === 'string' && pasteField(x).slice(0, MAX_TEXT).trim()) || undefined
const isText = (x: string | undefined): x is string => !!x

/** Stored `revealed[side]` -> valid sets; null when the report has none (older or Switch reports). */
function readRevealed(v: unknown): Record<string, RevealedSet> | null {
  if (!isObj(v)) return null
  const out: Record<string, RevealedSet> = {}
  for (const [key, set] of Object.entries(v)) {
    if (!isObj(set)) continue
    const item = text(set.item)
    const ability = text(set.ability)
    const tera = text(set.tera)
    out[key] = {
      moves: strings(set.moves).map(text).filter(isText).slice(0, MAX_MOVES),
      ...(item && { item }), ...(ability && { ability }), ...(tera && { tera }),
    }
  }
  return out
}

function parseNotes(notes: string | null): Record<string, unknown> {
  if (!notes) return {}
  try {
    const parsed: unknown = JSON.parse(notes)
    return isObj(parsed) ? parsed : {}
  } catch {
    return {} // legacy plain-text note
  }
}

/**
 * The submission a completed match keeps, when it `has` what the caller needs. Once a side is approved, only
 * that side counts, even when it lacks it: the other one describes a result that was rejected. `approvedSide:
 * null` = the commissioner entered another score than either coach, so neither counts. No approval recorded =
 * the coaches agreed: the side that has it, home first.
 */
function keptSubmission(notes: Record<string, unknown>, has: (sub: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  const subs = isObj(notes.submissions) ? notes.submissions : {}
  const pick = (s: unknown) => (isObj(s) && has(s) ? s : null)
  if (notes.approvedSide !== undefined) return pick(subs[String(notes.approvedSide)])
  // Completed over a dispute without an approval (overrides saved before they recorded one).
  if (notes.confirmationStatus === 'disputed') return null
  return pick(subs.home) ?? pick(subs.away)
}

const reportOf = (notes: Record<string, unknown>) => keptSubmission(notes, s => isObj(s.report) && Array.isArray(s.report.games))

/** The games of a submission that has a report. */
const gamesOf = (sub: unknown): Record<string, unknown>[] =>
  (isObj(sub) && isObj(sub.report) && Array.isArray(sub.report.games) ? sub.report.games.filter(isObj) : [])
const gameNo = (g: Record<string, unknown>, i: number) => num(g.gameNumber) || i + 1

/** Every different video both coaches attached, by game number; the kept report's first. */
function videosByGame(notes: Record<string, unknown>): Map<number, string[]> {
  const subs = isObj(notes.submissions) ? notes.submissions : {}
  const out = new Map<number, string[]>()
  const idOf = (url: string) => parseYouTubeUrl(url)?.videoId ?? url
  for (const sub of new Set([reportOf(notes), subs.home, subs.away])) {
    gamesOf(sub).forEach((g, i) => {
      const url = isObj(g.youtube) ? https(g.youtube.url) : undefined
      const urls = out.get(gameNo(g, i)) ?? []
      if (url && !urls.some(u => idOf(u) === idOf(url))) out.set(gameNo(g, i), [...urls, url])
    })
  }
  return out
}

/** Games won [home, away] in one submission: its report's games, else the series sent without one. Not validated. */
export function sentSeries(sub: unknown): unknown {
  const games = gamesOf(sub)
  if (games.length) return (['home', 'away'] as const).map(side => games.filter(g => g.winner === side).length)
  return isObj(sub) ? sub.series : undefined
}

/** The coaches sent different series and nobody approved a side. Only results confirmed before migration 069: confirm_match_side compares the series since. */
export function seriesConflict(notes: Record<string, unknown>): boolean {
  if (notes.approvedSide !== undefined || !isObj(notes.submissions)) return false
  const [home, away] = [sentSeries(notes.submissions.home), sentSeries(notes.submissions.away)]
  return Array.isArray(home) && Array.isArray(away) && home.join() !== away.join()
}

/** sentSeries() of the submission a completed match keeps; nothing when seriesConflict(). */
export const keptSeries = (notes: Record<string, unknown>): unknown =>
  (seriesConflict(notes) ? null : sentSeries(keptSubmission(notes, s => Array.isArray(sentSeries(s)))))

/** The match has a per-game report, so older KO totals are not needed for it. */
export const hasGameReport = (match: Pick<ScoutMatchRow, 'notes'>): boolean => {
  return gamesOf(reportOf(parseNotes(match.notes))).length > 0
}

function line(stats: Record<string, MonLine>, key: string): MonLine {
  return (stats[key] ??= { direct: 0, passive: 0, faints: 0 })
}

/** Normalised games for one team from its completed matches. */
export function scoutGames(matches: readonly ScoutMatchRow[], teamId: string, legacy?: LegacyTotals): ScoutGame[] {
  const out: ScoutGame[] = []
  for (const match of matches) {
    if (match.status !== 'completed') continue
    const side: Side | null = match.home_team_id === teamId ? 'home' : match.away_team_id === teamId ? 'away' : null
    if (!side) continue
    const other: Side = side === 'home' ? 'away' : 'home'
    const notes = parseNotes(match.notes)
    const sub = reportOf(notes)
    const report = sub && isObj(sub.report) ? sub.report : null
    const games = gamesOf(sub)
    const videos = videosByGame(notes)
    const gameKOs = report && isObj(report.gameKOs) ? report.gameKOs : {}

    games.forEach((g, i) => {
      const gameNumber = gameNo(g, i)
      const stats: Record<string, MonLine> = {}
      const tally = isObj(gameKOs[gameNumber]) ? gameKOs[gameNumber] as Record<string, unknown> : null
      const rows = tally && Array.isArray(tally[side]) ? (tally[side] as unknown[]).filter(isObj) : null
      const events = Array.isArray(g.events) ? g.events.filter(isObj).filter(e => !e.undone) : []
      if (rows) {
        for (const r of rows) {
          if (typeof r.pickId !== 'string') continue
          const l = line(stats, r.pickId)
          l.direct += num(r.direct)
          l.passive += num(r.passive)
          l.faints += num(r.faintedCount)
        }
      } else {
        for (const e of events) {
          if (e.victimTeam === side && typeof e.victim === 'string') line(stats, e.victim).faints += 1
          if (e.victimTeam === other && typeof e.killer === 'string' && e.credit !== 'none') {
            line(stats, e.killer)[e.credit === 'passive' ? 'passive' : 'direct'] += 1
          }
        }
      }
      const brought = isObj(g.brought) ? strings(g.brought[side]) : []
      const seen = Object.entries(stats).filter(([, l]) => l.direct + l.passive + l.faints > 0).map(([k]) => k)
      out.push({
        matchId: match.id,
        weekNumber: match.week_number,
        gameNumber,
        source: brought.length ? 'brought' : 'inferred',
        mons: brought.length ? brought : seen,
        leads: isObj(g.leads) ? strings(g.leads[side]) : [],
        tera: (Array.isArray(g.tera) ? g.tera.filter(isObj) : [])
          .flatMap(t => {
            const type = text(t.type)
            return t.team === side && typeof t.mon === 'string' && type ? [{ mon: t.mon, type }] : []
          }),
        stats,
        revealed: isObj(g.revealed) ? readRevealed(g.revealed[side]) : null,
        won: g.winner === side ? true : g.winner === other ? false : null,
        replayUrl: shownReplayUrl(g.replayUrl),
        vodUrls: videos.get(gameNumber) ?? [],
      })
    })

    if (!games.length) {
      // No report detail: a whole-series record from legacy KO totals, if any.
      // koRowsRejected: a changed result dropped the report these rows were saved from.
      const totals = notes.koRowsRejected ? {} : legacy?.get(match.id)?.[teamId] ?? {}
      const stats: Record<string, MonLine> = {}
      for (const [key, t] of Object.entries(totals)) {
        if (!num(t.k) && !num(t.d)) continue
        stats[key] = { direct: num(t.k), passive: 0, faints: num(t.d) }
      }
      const replays = sub && isObj(sub.replayUrls) ? Object.values(sub.replayUrls).map(shownReplayUrl).filter((u): u is string => !!u) : []
      const vod = https(match.youtube_url)
      if (Object.keys(stats).length || replays.length || vod) {
        out.push({
          matchId: match.id, weekNumber: match.week_number, gameNumber: 0, source: 'inferred',
          mons: Object.keys(stats), leads: [], tera: [], stats, revealed: null,
          won: null, replayUrl: replays[0], vodUrls: vod ? [vod] : [],
        })
      }
    }
  }
  return out.sort((a, b) => a.weekNumber - b.weekNumber || a.gameNumber - b.gameNumber)
}

const latestFirst = (a: Observed, b: Observed) => b.weeks[0] - a.weeks[0] || b.weeks.length - a.weeks.length

function observe(list: Observed[], value: string | undefined, week: number) {
  if (!value) return
  const seen = list.find(o => o.value.toLowerCase() === value.toLowerCase())
  if (!seen) list.push({ value, weeks: [week] })
  else if (!seen.weeks.includes(week)) seen.weeks = [...seen.weeks, week].sort((a, b) => b - a)
}

/** What one Pokemon showed over a set of games. Tera comes from the game's Tera list too, which older reports have. */
export function observedSet(games: readonly ScoutGame[], key: string): ObservedSet {
  const out: ObservedSet = { items: [], abilities: [], moves: [], tera: [] }
  for (const g of games) {
    const set = g.revealed?.[key]
    observe(out.items, set?.item, g.weekNumber)
    observe(out.abilities, set?.ability, g.weekNumber)
    for (const m of set?.moves ?? []) observe(out.moves, m, g.weekNumber)
    for (const t of g.tera) if (t.mon === key) observe(out.tera, t.type, g.weekNumber)
    observe(out.tera, set?.tera, g.weekNumber)
  }
  for (const list of Object.values(out) as Observed[][]) list.sort(latestFirst)
  return out
}

/** Per-Pokemon totals and every replay / VOD link over a team's games. */
export function aggregateScouting(games: readonly ScoutGame[]): ScoutReport {
  const mons = new Map<string, ScoutMon>()
  const links: ScoutLink[] = []
  const seenUrls = new Set<string>()
  for (const g of games) {
    for (const key of new Set([...g.mons, ...Object.keys(g.stats)])) {
      const m = mons.get(key) ?? { key, weeks: [], revealed: observedSet(games, key), games: 0, broughtGames: 0, seenGames: 0, leads: 0, tera: [], direct: 0, passive: 0, faints: 0 }
      if (g.mons.includes(key)) {
        m.games += 1
        if (!m.weeks.includes(g.weekNumber)) m.weeks.push(g.weekNumber)
        if (g.source === 'brought') m.broughtGames += 1
        else m.seenGames += 1
      }
      if (g.leads.includes(key)) m.leads += 1
      const s = g.stats[key]
      if (s) { m.direct += s.direct; m.passive += s.passive; m.faints += s.faints }
      for (const t of g.tera) if (t.mon === key) m.tera.push({ type: t.type, week: g.weekNumber })
      mons.set(key, m)
    }
    for (const [kind, url] of [['replay', g.replayUrl] as const, ...g.vodUrls.map(u => ['vod', u] as const)]) {
      if (!url || seenUrls.has(url)) continue
      seenUrls.add(url)
      links.push({ matchId: g.matchId, weekNumber: g.weekNumber, gameNumber: g.gameNumber, kind, url })
    }
  }
  return {
    gamesPlayed: games.length,
    leadGames: games.filter(g => g.leads.length > 0).length,
    inferredGames: games.filter(g => g.source === 'inferred').length,
    mons: [...mons.values()].sort((a, b) => b.games - a.games || (b.direct + b.passive) - (a.direct + a.passive) || a.key.localeCompare(b.key)),
    links,
    games: [...games],
  }
}

/** One completed match as the history shows it, from the scouted team's side. */
export interface ScoutWeek {
  matchId: string
  /** The league the match belongs to, which can differ from the one being prepped. */
  leagueId?: string
  weekNumber: number
  /** The team they faced. */
  opponentTeamId: string
  /** Match score, theirs first; null when none was saved. */
  score: [number, number] | null
  /** From the match's winner, never the score. */
  result: 'won' | 'lost' | null
  /** Empty when the match has no report. */
  games: ScoutGame[]
  /** Videos of games the kept report does not have: the other coach reported more games. */
  otherVods: { gameNumber: number; url: string }[]
}

/** Every completed match of a team, latest week first, with its games. */
export function scoutWeeks(matches: readonly ScoutMatchRow[], teamId: string, games: readonly ScoutGame[]): ScoutWeek[] {
  return matches
    .filter(m => m.status === 'completed' && (m.home_team_id === teamId || m.away_team_id === teamId))
    .map((m): ScoutWeek => {
      const home = m.home_team_id === teamId
      const played = games.filter(g => g.matchId === m.id)
      const saved = typeof m.home_score === 'number' && typeof m.away_score === 'number'
      const [homeScore, awayScore] = matchScore(scoredMatch(m))
      return {
        matchId: m.id,
        leagueId: m.league_id,
        weekNumber: m.week_number,
        opponentTeamId: home ? m.away_team_id : m.home_team_id,
        score: !saved ? null : home ? [homeScore, awayScore] : [awayScore, homeScore],
        result: !m.winner_team_id ? null : m.winner_team_id === teamId ? 'won' : 'lost',
        games: played,
        otherVods: [...videosByGame(parseNotes(m.notes))].flatMap(([gameNumber, urls]) =>
          (played.some(g => g.gameNumber === gameNumber) ? [] : urls.map(url => ({ gameNumber, url })))),
      }
    })
    .sort((a, b) => b.weekNumber - a.weekNumber || a.matchId.localeCompare(b.matchId))
}

/** Pick ids a set of games refers to (for loading names); species keys are left out. */
export const pickKeys = (games: readonly ScoutGame[]): string[] =>
  [...new Set(games.flatMap(g => [...g.mons, ...g.leads, ...Object.keys(g.stats), ...g.tera.map(t => t.mon), ...Object.keys(g.revealed ?? {})]))].filter(k => !k.startsWith('species:'))

/** Display name for a key: the pick's Pokemon, or the species after "species:". */
export function keyName(key: string, picks: ReadonlyMap<string, { name: string }>): string {
  return key.startsWith('species:') ? key.slice('species:'.length) : picks.get(key)?.name ?? 'Unknown'
}
