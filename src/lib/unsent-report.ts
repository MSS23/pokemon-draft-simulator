import { parseYouTubeUrl, type YouTubeVideo } from '@/lib/match-video'
import type { ReportGame, RosterMon, TeamSide } from '@/lib/match-report'
import type { ParsedGame, Side } from '@/lib/showdown-replay'

/** Name of a match's unsent report in `unsent-input`. */
export const reportForm = (matchId: string) => `report:${matchId}`

export interface GameState {
  report: ReportGame
  parsed?: ParsedGame
  homeSide?: Side
  sidesConfident?: boolean
}

export interface UnsentReport {
  games: GameState[]
  /** When the result of this side that was on the page was sent (null = none yet): a newer one makes this report old. */
  base: string | null
}

export const MAX_GAMES = 5
const CREDITS = ['direct', 'passive', 'none']
const isText = (v: unknown): v is string => typeof v === 'string'
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0
const texts = (v: unknown) => Array.isArray(v) && v.every(isText)

/** The video as the parser builds it, never as it was stored; null when the link and the id do not belong together. */
function savedVideo(saved: YouTubeVideo): YouTubeVideo | null {
  const video = parseYouTubeUrl(saved.url)
  return video && video.videoId === saved.videoId ? video : null
}

/** Every part the page reads, and every Pokemon on the roster of the side it is entered for. Throws on a missing part. */
function gameFits({ report: r, parsed, homeSide }: GameState, number: number, rosters: Record<TeamSide, RosterMon[]>): boolean {
  const on = (team: TeamSide, key: unknown) => isText(key) && (key.startsWith('species:') || rosters[team].some(m => m.pickId === key))
  const sides = (check: (team: TeamSide) => boolean) => check('home') && check('away')
  return r.gameNumber === number
    && ['showdown', 'switch_manual'].includes(r.source)
    && [null, 'home', 'away'].includes(r.winner)
    && (r.youtube === undefined || savedVideo(r.youtube) !== null)
    && sides(team => Array.isArray(r.brought[team]) && r.brought[team].every(key => on(team, key)))
    && (!r.leads || sides(team => Array.isArray(r.leads![team]) && r.leads![team].every(key => on(team, key))))
    && (!r.tera || r.tera.every(t => isText(t.type) && (t.team === 'home' || t.team === 'away') && on(t.team, t.mon)))
    && (!r.revealed || sides(team => Object.entries(r.revealed![team]).every(([key, set]) => on(team, key) && texts(set.moves))))
    && r.events.every(e => {
      if (e.victimTeam !== 'home' && e.victimTeam !== 'away') return false
      const other = e.victimTeam === 'home' ? 'away' : 'home'
      // A KO by its own side is friendly fire, or uncredited.
      const killer = e.killer === undefined || on(other, e.killer) || ((e.cause === 'friendly_fire' || e.credit === 'none') && on(e.victimTeam, e.killer))
      return CREDITS.includes(e.credit) && on(e.victimTeam, e.victim) && killer
    })
    && (!r.quick || Object.entries(r.quick).every(([key, v]) => (on('home', key) || on('away', key)) && isCount(v.k) && isCount(v.d)))
    && (r.revived === undefined || texts(r.revived))
    && texts(r.warnings)
    && (!parsed || ((homeSide === 'p1' || homeSide === 'p2') && texts(parsed.warnings) && Array.isArray(parsed.events) && Array.isArray(parsed.teraUsed)
      && isText(parsed.players.p1) && isText(parsed.players.p2) && Array.isArray(parsed.teams.p1) && Array.isArray(parsed.teams.p2)))
}

/**
 * What to do with a saved report: its games, or why it is not shown. `outdated`: this side has sent a result since,
 * from another device or tab. `unfit`: a Pokemon has left the side it was entered for, or the save is damaged.
 */
export function readReport(raw: unknown, rosters: Record<TeamSide, RosterMon[]>, base: string | null): { games: GameState[] } | 'outdated' | 'unfit' | null {
  if (!raw) return null
  const saved = raw as Partial<UnsentReport>
  if ((saved.base ?? null) !== base) return 'outdated'
  try {
    const games = saved.games!
    if (!games.length || games.length > MAX_GAMES || !games.every((g, i) => gameFits(g, i + 1, rosters))) return 'unfit'
    return { games: games.map(g => g.report.youtube ? { ...g, report: { ...g.report, youtube: savedVideo(g.report.youtube)! } } : g) }
  } catch { return 'unfit' }
}
