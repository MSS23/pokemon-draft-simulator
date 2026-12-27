/**
 * Opponent scouting from completed match reports (spec batch4 §3.5).
 *
 * One aggregation over normalised game records. A game's Pokemon come from its
 * stored bring list (`source: 'brought'`) or, for reports made before bring
 * lists were saved, from who scored or fainted (`source: 'inferred'`, shown as
 * "Seen scoring or fainting"). Only completed matches are read, and only what
 * was observed in play: never prep, Build sets or team sheets (CTS privacy).
 */

export type BringSource = 'brought' | 'inferred'
type Side = 'home' | 'away'

/** The matches columns scouting reads. */
export interface ScoutMatchRow {
  id: string
  week_number: number
  status: string
  home_team_id: string
  away_team_id: string
  notes: string | null
  youtube_url?: string | null
}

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
  won: boolean | null
  replayUrl?: string
  vodUrl?: string
}

export interface ScoutMon {
  key: string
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

/** Legacy per-series K/D for one team (match_pokemon_kos rows or league seriesTotals), keyed by pick id. */
export type LegacyTotals = Map<string, Record<string, { k: number; d: number }>>

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [])
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
const https = (v: unknown): string | undefined => (typeof v === 'string' && /^https:\/\/\S+$/.test(v) ? v : undefined)

function parseNotes(notes: string | null): Record<string, unknown> {
  if (!notes) return {}
  try {
    const parsed: unknown = JSON.parse(notes)
    return isObj(parsed) ? parsed : {}
  } catch {
    return {} // legacy plain-text note
  }
}

/** The submission whose report a completed match keeps: the approved side, else the side that sent a report. */
function reportOf(notes: Record<string, unknown>): Record<string, unknown> | null {
  const subs = isObj(notes.submissions) ? notes.submissions : {}
  const withReport = (s: unknown) => (isObj(s) && isObj(s.report) && Array.isArray(s.report.games) ? s : null)
  const approved = notes.approvedSide === 'home' || notes.approvedSide === 'away' ? withReport(subs[notes.approvedSide]) : null
  return approved ?? withReport(subs.home) ?? withReport(subs.away)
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
    const games = report && Array.isArray(report.games) ? report.games.filter(isObj) : []
    const gameKOs = report && isObj(report.gameKOs) ? report.gameKOs : {}

    games.forEach((g, i) => {
      const gameNumber = num(g.gameNumber) || i + 1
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
      const youtube = isObj(g.youtube) ? g.youtube : null
      out.push({
        matchId: match.id,
        weekNumber: match.week_number,
        gameNumber,
        source: brought.length ? 'brought' : 'inferred',
        mons: brought.length ? brought : seen,
        leads: isObj(g.leads) ? strings(g.leads[side]) : [],
        tera: (Array.isArray(g.tera) ? g.tera.filter(isObj) : [])
          .filter(t => t.team === side && typeof t.mon === 'string' && typeof t.type === 'string')
          .map(t => ({ mon: t.mon as string, type: t.type as string })),
        stats,
        won: g.winner === side ? true : g.winner === other ? false : null,
        replayUrl: https(g.replayUrl),
        vodUrl: https(youtube?.url),
      })
    })

    if (!games.length) {
      // No report detail: a whole-series record from legacy KO totals, if any.
      const totals = legacy?.get(match.id) ?? {}
      const stats: Record<string, MonLine> = {}
      for (const [key, t] of Object.entries(totals)) {
        if (!num(t.k) && !num(t.d)) continue
        stats[key] = { direct: num(t.k), passive: 0, faints: num(t.d) }
      }
      const replays = sub && isObj(sub.replayUrls) ? Object.values(sub.replayUrls).map(https).filter((u): u is string => !!u) : []
      if (Object.keys(stats).length || replays.length || https(match.youtube_url)) {
        out.push({
          matchId: match.id, weekNumber: match.week_number, gameNumber: 0, source: 'inferred',
          mons: Object.keys(stats), leads: [], tera: [], stats,
          won: null, replayUrl: replays[0], vodUrl: https(match.youtube_url),
        })
      }
    }
  }
  return out.sort((a, b) => a.weekNumber - b.weekNumber || a.gameNumber - b.gameNumber)
}

/** Per-Pokemon totals and every replay / VOD link over a team's games. */
export function aggregateScouting(games: readonly ScoutGame[]): ScoutReport {
  const mons = new Map<string, ScoutMon>()
  const links: ScoutLink[] = []
  const seenUrls = new Set<string>()
  for (const g of games) {
    for (const key of new Set([...g.mons, ...Object.keys(g.stats)])) {
      const m = mons.get(key) ?? { key, games: 0, broughtGames: 0, seenGames: 0, leads: 0, tera: [], direct: 0, passive: 0, faints: 0 }
      if (g.mons.includes(key)) {
        m.games += 1
        if (g.source === 'brought') m.broughtGames += 1
        else m.seenGames += 1
      }
      if (g.leads.includes(key)) m.leads += 1
      const s = g.stats[key]
      if (s) { m.direct += s.direct; m.passive += s.passive; m.faints += s.faints }
      for (const t of g.tera) if (t.mon === key) m.tera.push({ type: t.type, week: g.weekNumber })
      mons.set(key, m)
    }
    for (const [kind, url] of [['replay', g.replayUrl], ['vod', g.vodUrl]] as const) {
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

/** Pick ids a set of games refers to (for loading names); species keys are left out. */
export const pickKeys = (games: readonly ScoutGame[]): string[] =>
  [...new Set(games.flatMap(g => [...g.mons, ...g.leads, ...Object.keys(g.stats), ...g.tera.map(t => t.mon)]))].filter(k => !k.startsWith('species:'))

/** Display name for a key: the pick's Pokemon, or the species after "species:". */
export function keyName(key: string, picks: ReadonlyMap<string, { name: string }>): string {
  return key.startsWith('species:') ? key.slice('species:'.length) : picks.get(key)?.name ?? 'Unknown'
}
