/**
 * One match-report model for Showdown replays and Switch / YouTube games.
 * A game is a list of faints (victim, optional killer, credit); the KO matrix,
 * the quick K/D steppers and a parsed replay all produce it, so standings,
 * K/D and the MVP race treat every platform the same.
 */
import { matchRosterEntry, sameSpecies, type FaintCause, type KillType, type ParsedGame, type RevealedSet, type Side } from '@/lib/showdown-replay'
import type { YouTubeVideo } from '@/lib/match-video'
import type { GameKOSides } from '@/lib/match-score'
import { formatPokemonName } from '@/utils/pokemon'

export type TeamSide = 'home' | 'away'
export const otherTeam = (t: TeamSide): TeamSide => (t === 'home' ? 'away' : 'home')

/** Revealed sets by pick id or "species:<Name>", per team. */
export type RevealedByTeam = Record<TeamSide, Record<string, RevealedSet>>

/** A drafted Pokemon as the report sees it. */
export interface RosterMon { pickId: string; pokemonId: string; name: string }

export interface ReportKO {
  victim: string // pick id, or "species:<Name>" for a Pokemon not on the roster
  victimTeam: TeamSide
  killer?: string
  credit: KillType
  cause?: FaintCause
  detail?: string
  turn?: number
  /** A Revival Blessing brought the victim back after this faint. */
  undone?: boolean
}

export interface ReportGame {
  gameNumber: number
  source: 'showdown' | 'switch_manual'
  winner: TeamSide | null
  replayId?: string
  replayUrl?: string
  youtube?: YouTubeVideo
  /** Pick ids each coach brought (Switch games; replays fill it from the log). */
  brought: Record<TeamSide, string[]>
  /** Pokemon on the field at the start (replays only). */
  leads?: Record<TeamSide, string[]>
  /** Terastallizations seen in the game (replays only). */
  tera?: { team: TeamSide; mon: string; type: string }[]
  /** Moves, item, ability and Tera each Pokemon showed (replays only). Present but empty = nothing shown; absent = not recorded. */
  revealed?: RevealedByTeam
  events: ReportKO[]
  /** Quick mode: per-pick kills and deaths instead of who-killed-whom. */
  quick?: Record<string, { k: number; d: number }>
  /** Victims a Revival Blessing reopened (may die once more). */
  revived?: string[]
  warnings: string[]
}

export const emptyGame = (gameNumber: number, youtube?: YouTubeVideo): ReportGame => ({
  gameNumber, source: 'switch_manual', winner: null, youtube, brought: { home: [], away: [] }, events: [], warnings: [],
})

const live = (g: ReportGame) => g.events.filter(e => !e.undone)
const faintsOf = (g: ReportGame, victim: string) => live(g).filter(e => e.victim === victim).length
const maxFaints = (g: ReportGame, victim: string) => (g.revived?.includes(victim) ? 2 : 1)

// ---------------------------------------------------------------------------
// Matrix
// ---------------------------------------------------------------------------

/**
 * Tap a matrix cell: `killer` KO'd `victim` (killer null = the "No credit"
 * column, e.g. a self-KO). Tapping the same cell again removes it. A victim
 * dies once unless Revival reopened it, so credited KOs never exceed faints.
 */
export function tapMatrix(game: ReportGame, victim: string, victimTeam: TeamSide, killer: string | null, credit: KillType = 'direct'): { game: ReportGame; error?: string } {
  const existing = game.events.findIndex(e => !e.undone && e.victim === victim && (e.killer ?? null) === killer)
  if (existing >= 0) {
    return { game: { ...game, events: game.events.filter((_, i) => i !== existing) } }
  }
  if (faintsOf(game, victim) >= maxFaints(game, victim)) {
    return { game, error: 'That Pokémon has already fainted. Tap its KO again to remove it, or mark a Revival.' }
  }
  const event: ReportKO = { victim, victimTeam, credit: killer ? credit : 'none', ...(killer ? { killer } : {}) }
  return { game: { ...game, events: [...game.events, event], quick: undefined } }
}

/** Sets the Direct / Passive / None credit of the KO in a cell. */
export function setCredit(game: ReportGame, victim: string, killer: string, credit: KillType): ReportGame {
  return { ...game, events: game.events.map(e => (!e.undone && e.victim === victim && e.killer === killer ? { ...e, credit } : e)) }
}

/** Revival Blessing: lets a fainted Pokemon die once more (toggle). */
export function toggleRevival(game: ReportGame, victim: string): ReportGame {
  const revived = new Set(game.revived ?? [])
  if (revived.has(victim)) {
    revived.delete(victim)
    // Drop a second faint the revival allowed.
    let seen = 0
    const events = game.events.filter(e => (e.victim !== victim || e.undone ? true : ++seen <= 1))
    return { ...game, revived: [...revived], events }
  }
  revived.add(victim)
  return { ...game, revived: [...revived] }
}

// ---------------------------------------------------------------------------
// Quick mode
// ---------------------------------------------------------------------------

/** Steps one Pokemon's K or D. Deaths cap at 1 (2 with Revival); a side's
 *  kills cap at the other side's deaths. */
export function quickStep(game: ReportGame, team: TeamSide, pickId: string, field: 'k' | 'd', delta: 1 | -1): ReportGame {
  const quick = { ...(game.quick ?? quickFromEvents(game)) }
  const current = quick[pickId] ?? { k: 0, d: 0 }
  const next = { ...current, [field]: Math.max(0, current[field] + delta) }
  if (field === 'd' && next.d > maxFaints(game, pickId)) return game
  const teamOf = (id: string) => (game.brought.home.includes(id) ? 'home' : game.brought.away.includes(id) ? 'away' : null)
  quick[pickId] = next
  const sum = (t: TeamSide, f: 'k' | 'd') => Object.entries(quick).filter(([id]) => teamOf(id) === t).reduce((n, [, v]) => n + v[f], 0)
  if (field === 'k' && sum(team, 'k') > sum(otherTeam(team), 'd')) return game
  if (field === 'd' && delta < 0 && sum(otherTeam(team), 'k') > sum(team, 'd')) return game
  return { ...game, quick, events: [] }
}

function quickFromEvents(game: ReportGame): Record<string, { k: number; d: number }> {
  const out: Record<string, { k: number; d: number }> = {}
  for (const e of live(game)) {
    out[e.victim] = { k: out[e.victim]?.k ?? 0, d: (out[e.victim]?.d ?? 0) + 1 }
    if (e.killer && e.credit !== 'none') out[e.killer] = { k: (out[e.killer]?.k ?? 0) + 1, d: out[e.killer]?.d ?? 0 }
  }
  return out
}

// ---------------------------------------------------------------------------
// Tallies, score and checks
// ---------------------------------------------------------------------------

export interface MonTally { pickId: string; koCount: number; faintedCount: number; direct: number; passive: number }

/** Per-Pokemon K/D for one game, in the shape MatchKOService records. */
export function gameTally(game: ReportGame): Record<TeamSide, MonTally[]> {
  const out: Record<TeamSide, Map<string, MonTally>> = { home: new Map(), away: new Map() }
  const get = (team: TeamSide, id: string) => {
    let t = out[team].get(id)
    if (!t) { t = { pickId: id, koCount: 0, faintedCount: 0, direct: 0, passive: 0 }; out[team].set(id, t) }
    return t
  }
  if (game.quick) {
    for (const [id, v] of Object.entries(game.quick)) {
      const team = game.brought.home.includes(id) ? 'home' : game.brought.away.includes(id) ? 'away' : null
      if (!team || (!v.k && !v.d)) continue
      const t = get(team, id)
      t.koCount = v.k
      t.direct = v.k
      t.faintedCount = v.d
    }
  } else {
    for (const e of live(game)) {
      get(e.victimTeam, e.victim).faintedCount += 1
      if (!e.killer || e.credit === 'none') continue
      const t = get(otherTeam(e.victimTeam), e.killer)
      t.koCount += 1
      if (e.credit === 'direct') t.direct += 1
      else t.passive += 1
    }
  }
  return { home: [...out.home.values()], away: [...out.away.values()] }
}

/** Pokemon still standing (the usual "4-2" game score). */
export function survivors(game: ReportGame, bringSize: number): Record<TeamSide, number> {
  const tally = gameTally(game)
  const down = (t: TeamSide) => tally[t].reduce((n, m) => n + Math.min(m.faintedCount, 1), 0)
  const size = (t: TeamSide) => Math.max(game.brought[t].length, bringSize)
  return { home: Math.max(0, size('home') - down('home')), away: Math.max(0, size('away') - down('away')) }
}

/** Problems that block submitting this game. */
export function gameErrors(game: ReportGame, bringSize: number): string[] {
  const errors: string[] = []
  const label = `Game ${game.gameNumber}`
  if (!game.winner) errors.push(`${label}: pick the winner.`)
  const tally = gameTally(game)
  for (const team of ['home', 'away'] as const) {
    const kills = tally[team].reduce((n, m) => n + m.koCount, 0)
    const deaths = tally[otherTeam(team)].reduce((n, m) => n + m.faintedCount, 0)
    if (kills > deaths) errors.push(`${label}: more KOs credited than opposing Pokémon fainted.`)
    if (game.brought[team].length > bringSize) errors.push(`${label}: more than ${bringSize} Pokémon brought.`)
  }
  if (game.winner && tally[game.winner].reduce((n, m) => n + m.faintedCount, 0) >= Math.max(bringSize, game.brought[game.winner].length) && game.source === 'switch_manual') {
    errors.push(`${label}: the winner cannot lose every Pokémon.`)
  }
  return errors
}

/** GameKOSides for computeCanonicalScore / buildMatchGameRows. */
export function toGameKOSides(game: ReportGame): GameKOSides & { home: MonTally[]; away: MonTally[] } {
  return gameTally(game)
}

// ---------------------------------------------------------------------------
// Showdown replay -> report game
// ---------------------------------------------------------------------------

/** Maps a parsed replay onto the two coaches' rosters (homeSide = the home
 *  coach's Showdown side). Pokemon not on a roster keep their species key. */
export function fromParsedGame(
  parsed: ParsedGame,
  homeSide: Side,
  rosters: Record<TeamSide, RosterMon[]>,
  gameNumber: number,
): ReportGame {
  const teamOf = (side: Side): TeamSide => (side === homeSide ? 'home' : 'away')
  const keyOf = new Map<string, string>()
  const brought: Record<TeamSide, string[]> = { home: [], away: [] }
  const revealed: RevealedByTeam = { home: {}, away: {} }
  for (const side of ['p1', 'p2'] as const) {
    const team = teamOf(side)
    const roster = rosters[team].map(r => ({ id: r.pickId, name: r.name }))
    for (const mon of parsed.teams[side]) {
      const entry = matchRosterEntry(mon.species, roster)
      const key = entry?.id ?? `species:${mon.species}`
      keyOf.set(mon.id, key)
      if (mon.brought && !brought[team].includes(key)) brought[team].push(key)
      if (mon.revealed) revealed[team][key] ??= mon.revealed
    }
  }
  const leads: Record<TeamSide, string[]> = { home: [], away: [] }
  for (const side of ['p1', 'p2'] as const) {
    for (const id of parsed.leads?.[side] ?? []) {
      const key = keyOf.get(id)
      if (key && !leads[teamOf(side)].includes(key)) leads[teamOf(side)].push(key)
    }
  }
  const tera = parsed.teraUsed.map(t => {
    const mon = parsed.teams[t.side].find(m => sameSpecies(m.species, t.pokemon))
    return { team: teamOf(t.side), mon: (mon && keyOf.get(mon.id)) ?? `species:${t.pokemon}`, type: t.type }
  })
  const events: ReportKO[] = parsed.events.map(e => ({
    victim: keyOf.get(e.victimId) ?? `species:${e.victim}`,
    victimTeam: teamOf(e.victimSide),
    ...(e.killerId ? { killer: keyOf.get(e.killerId) ?? `species:${e.killer}` } : {}),
    credit: e.killerId ? e.credit : 'none',
    cause: e.cause,
    detail: e.causeDetail,
    turn: e.turn,
    ...(e.undoneByRevival ? { undone: true } : {}),
  }))
  return {
    gameNumber,
    source: 'showdown',
    winner: parsed.result === 'tie' ? null : teamOf(parsed.result),
    replayId: parsed.replayId,
    replayUrl: parsed.replayUrl,
    brought,
    ...(parsed.leads ? { leads } : {}),
    ...(tera.length ? { tera } : {}),
    revealed,
    events,
    warnings: [...parsed.warnings],
  }
}

// ---------------------------------------------------------------------------
// Submission payload
// ---------------------------------------------------------------------------

export interface SubmittedReport {
  games: Array<{
    gameNumber: number
    source: ReportGame['source']
    winner: TeamSide | null
    replayUrl?: string
    youtube?: YouTubeVideo
    /** Who each side brought (pick ids or species:<Name>); absent in reports made before Batch 4. */
    brought?: Record<TeamSide, string[]>
    leads?: Record<TeamSide, string[]>
    tera?: { team: TeamSide; mon: string; type: string }[]
    /** Absent in Switch games and in reports made before Batch 5. */
    revealed?: RevealedByTeam
    kills: { name: string; direct: number; passive: number }[]
    events: ReportKO[]
    warnings: string[]
  }>
  gameKOs: Record<number, { home: MonTally[]; away: MonTally[] }>
}

/** What rides in this side's submission (matches.notes) for the opponent and
 *  commissioner to review, and for Discord's result post. */
export function buildSubmittedReport(games: ReportGame[], rosters: Record<TeamSide, RosterMon[]>): SubmittedReport {
  const nameOf = (id: string) => {
    const mon = [...rosters.home, ...rosters.away].find(r => r.pickId === id)
    return formatPokemonName(mon?.name ?? id.replace(/^species:/, ''))
  }
  return {
    games: games.map(g => {
      const tally = gameTally(g)
      return {
        gameNumber: g.gameNumber,
        source: g.source,
        winner: g.winner,
        ...(g.replayUrl ? { replayUrl: g.replayUrl } : {}),
        ...(g.youtube ? { youtube: g.youtube } : {}),
        brought: g.brought,
        ...(g.leads ? { leads: g.leads } : {}),
        ...(g.tera?.length ? { tera: g.tera } : {}),
        ...(g.revealed ? { revealed: g.revealed } : {}),
        kills: [...tally.home, ...tally.away].filter(m => m.koCount > 0).map(m => ({ name: nameOf(m.pickId), direct: m.direct, passive: m.passive })),
        events: g.events,
        warnings: g.warnings,
      }
    }),
    gameKOs: Object.fromEntries(games.map(g => [g.gameNumber, gameTally(g)])),
  }
}
