/**
 * Matchup doc logic (pure): the opponent's moves grouped the way coaches read them,
 * who hits whom super-effectively, and the private per-matchup notes shape.
 * Built on FLAG_CATEGORIES (flags.ts) and typeCell (type-matchups.ts).
 */
import type { PokemonTypeName } from '@/utils/type-effectiveness'
import { FLAG_CATEGORIES } from './flags'
import { toId } from './ids'
import { teamTypeChart, typeCell } from './type-matchups'
import type { PrepData, PrepMon, PrepMove } from './types'

export interface MatchupMoveGroup {
  id: string
  label: string
  /** FLAG_CATEGORIES ids whose moves belong here (ability flags are left out: abilities show on the card). */
  categories: string[]
  /** Extra move ids that no flag category tracks. */
  extra?: string[]
}

export const MATCHUP_MOVE_GROUPS: MatchupMoveGroup[] = [
  { id: 'priority', label: 'Priority', categories: ['priority'] },
  { id: 'setup', label: 'Setup', categories: ['setup'] },
  { id: 'speed', label: 'Speed control', categories: ['speed'] },
  {
    id: 'utility', label: 'Hazards and utility',
    categories: ['screens', 'field', 'haze', 'disruption', 'pivot'],
    extra: ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'helpinghand'],
  },
  { id: 'protect', label: 'Fake Out and Protect', categories: ['fakeout', 'protect', 'redirect'] },
]

/** Short group names for a collapsed move card's one-line summary. */
export const MOVE_GROUP_SHORT: Record<string, string> = {
  priority: 'Priority', setup: 'Setup', speed: 'Speed control', utility: 'Utility', protect: 'Fake Out / Protect', coverage: 'Coverage',
}

/**
 * One line for a collapsed "Their moves" card: the non-empty move groups, then the hit counts,
 * e.g. "Priority, Setup, Fake Out / Protect · You hit it with 4 / It hits 3".
 * groups null = no movepool data (the groups part is left out).
 */
export function moveCardSummary(groups: Pick<GroupedMoves, 'id' | 'moves'>[] | null, hitters: number, threatened: number): string {
  const names = (groups ?? []).filter(g => g.moves.length).map(g => MOVE_GROUP_SHORT[g.id] ?? g.id)
  const hits = `You hit it with ${hitters} / It hits ${threatened}`
  return names.length ? `${names.join(', ')} · ${hits}` : hits
}

/** Coverage moves need at least this base power. */
export const MIN_THREAT_BP = 60

/** A learned (not pasted, not STAB-type) move needs this base power to count as a super-effective hit or threat. */
export const MIN_HIT_BP = 70

const learnset = (data: PrepData | null | undefined, name: string): string[] | null => data?.learnsets[name]?.moves ?? null

const damaging = (m: PrepMove | undefined): m is PrepMove => !!m && m.category !== 'Status'

/** Power x accuracy, the "best move of a type" score. A never-miss move counts as 100%. */
export const moveScore = (m: PrepMove): number => m.basePower * ((m.accuracy ?? 100) / 100)

export interface GroupedMoves {
  id: string
  label: string
  /** Move ids. */
  moves: string[]
}

/**
 * The Pokemon's learnable moves in MATCHUP_MOVE_GROUPS order, plus "Coverage":
 * the best damaging move (BP >= 60) of each type that is not one of its own types.
 * null when the Pokemon has no movepool data.
 */
export function groupMoves(mon: Pick<PrepMon, 'name' | 'types'>, data: PrepData): GroupedMoves[] | null {
  const pool = learnset(data, mon.name)
  if (!pool) return null
  const has = new Set(pool)
  const groups: GroupedMoves[] = MATCHUP_MOVE_GROUPS.map(g => {
    const ids: string[] = []
    for (const c of FLAG_CATEGORIES.filter(c => g.categories.includes(c.id))) {
      if (c.flags) ids.push(...c.flags.filter(f => !f.startsWith('ab:') && has.has(f)))
      else ids.push(...pool.filter(id => data.moves[id] && c.match!(data.moves[id])))
    }
    ids.push(...(g.extra ?? []).filter(id => has.has(id)))
    let moves = [...new Set(ids)].filter(id => data.moves[id])
    if (g.id === 'priority') {
      moves = moves.sort((a, b) => data.moves[b].priority - data.moves[a].priority || data.moves[b].basePower - data.moves[a].basePower)
    }
    return { id: g.id, label: g.label, moves }
  })
  groups.push({ id: 'coverage', label: 'Coverage', moves: coverageMoves(mon, data) })
  return groups
}

/** Best off-type damaging move per type (BP >= 60), strongest first. */
export function coverageMoves(mon: Pick<PrepMon, 'name' | 'types'>, data: PrepData): string[] {
  const own = new Set(mon.types.map(t => t.toLowerCase()))
  const best = new Map<string, string>()
  for (const id of learnset(data, mon.name) ?? []) {
    const m = data.moves[id]
    if (!damaging(m) || m.basePower < MIN_THREAT_BP) continue
    const type = m.type.toLowerCase()
    if (own.has(type)) continue
    const cur = best.get(type)
    if (!cur || moveScore(m) > moveScore(data.moves[cur])) best.set(type, id)
  }
  return [...best.values()].sort((a, b) => moveScore(data.moves[b]) - moveScore(data.moves[a]))
}

export interface HitVia {
  /** Lower-case attacking type. */
  type: string
  /** Same type as the attacker. */
  stab: boolean
  /** Unset for a plain STAB type (no movepool or set needed). */
  moveId?: string
  /** "STAB Fire" or the move name. */
  label: string
  /** One of the defender's possible abilities blocks or softens it (typeCell `maybe`). */
  unless?: string
  /** The move's base power; unset for a plain STAB type. */
  basePower?: number
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Ways the attacker hits the defender super-effectively, one per attacking type.
 * Sources: a pasted set's damaging moves when it has any (they win), else its STAB types
 * plus its learnset's damaging moves with BP >= minBp. Immunities and resists from the
 * defender's abilities come from typeCell: a certain one removes the hit, a possible one sets `unless`.
 */
export function superEffectiveVia(attacker: PrepMon, defender: PrepMon, data: PrepData | null | undefined, minBp = 1): HitVia[] {
  if (!defender.types.length) return []
  const own = new Set(attacker.types.map(t => t.toLowerCase()))
  const setMoves = attacker.set?.moves.map(n => data?.moves[toId(n)]).filter(damaging) ?? []
  const candidates: { type: string; move?: [string, PrepMove] }[] = []
  if (setMoves.length) {
    for (const m of setMoves) candidates.push({ type: m.type.toLowerCase(), move: [toId(m.name), m] })
  } else {
    for (const t of own) candidates.push({ type: t })
    for (const id of learnset(data, attacker.name) ?? []) {
      const m = data!.moves[id]
      if (damaging(m) && m.basePower >= minBp) candidates.push({ type: m.type.toLowerCase(), move: [id, m] })
    }
  }

  const best = new Map<string, HitVia & { score: number }>()
  const cells = new Map<string, ReturnType<typeof typeCell>>() // a movepool has about 50 moves but at most 18 types
  for (const c of candidates) {
    const stab = own.has(c.type)
    const cell = cells.get(c.type) ?? typeCell(defender, c.type as PokemonTypeName)
    cells.set(c.type, cell)
    if (cell.mult <= 1) continue
    // A plain STAB type outranks any move of that type; otherwise the highest base power wins.
    const score = c.move ? c.move[1].basePower : Infinity
    const prev = best.get(c.type)
    if (prev && prev.score >= score) continue
    best.set(c.type, {
      type: c.type,
      stab,
      moveId: c.move?.[0],
      label: c.move && !(stab && !setMoves.length) ? c.move[1].name : `STAB ${cap(c.type)}`,
      unless: cell.maybe && cell.maybe.mult <= 1 ? cell.maybe.ability : undefined,
      basePower: c.move?.[1].basePower,
      score,
    })
  }
  return [...best.values()]
    .sort((a, b) => Number(b.stab) - Number(a.stab) || b.score - a.score)
    .map(({ score: _score, ...via }) => via)
}

export interface Hit {
  /** The other Pokemon: the attacker in hitters and threatenedBy, the defender in threats. */
  mon: PrepMon
  /** Every super-effective way, STAB first, then by base power. */
  via: HitVia[]
  /** via[0]: the one entry the doc shows. */
  best: HitVia
  /** best is a STAB hit (STAB type or a STAB move); false = move-only. */
  stab: boolean
}

const toHit = (mon: PrepMon, via: HitVia[]): Hit | null => (via.length ? { mon, via, best: via[0], stab: via[0].stab } : null)

/** STAB first, then by best base power (a plain STAB type ranks above any move); ties keep roster order. */
const byStrength = (a: Hit, b: Hit) =>
  Number(b.stab) - Number(a.stab) || (b.best.basePower ?? Infinity) - (a.best.basePower ?? Infinity)

/**
 * My Pokemon that hit the defender super-effectively, one entry each, strongest first.
 * Learned moves count from MIN_HIT_BP; STAB types always; a pasted set's damaging moves replace both.
 */
export function superEffectiveHitters(attackers: PrepMon[], defender: PrepMon, data: PrepData | null | undefined): Hit[] {
  return attackers.map(mon => toHit(mon, superEffectiveVia(mon, defender, data, MIN_HIT_BP))).filter((h): h is Hit => !!h).sort(byStrength)
}

/** The defenders this attacker hits super-effectively (same rules as superEffectiveHitters), most exposed first. */
export function threats(attacker: PrepMon, defenders: PrepMon[], data: PrepData | null | undefined): Hit[] {
  return defenders.map(mon => toHit(mon, superEffectiveVia(attacker, mon, data, MIN_HIT_BP))).filter((h): h is Hit => !!h).sort(byStrength)
}

export interface ThreatMap {
  /** My pickId -> their Pokemon that hit it super-effectively (Hit.mon = attacker), STAB first. */
  threatenedBy: Map<string, Hit[]>
  /** Their pickId -> my Pokemon that hit it super-effectively, STAB first. */
  hitBy: Map<string, Hit[]>
  /** My Pokemon hit by STAB from 3 or more of theirs (move-only threats do not count), most first, at most 4. */
  worries: { mon: PrepMon; count: number }[]
}

export const WORRY_MIN = 3
export const WORRY_MAX = 4

export function threatMap(mine: PrepMon[], theirs: PrepMon[], data: PrepData | null | undefined): ThreatMap {
  const threatenedBy = new Map(mine.map(m => [m.pickId, superEffectiveHitters(theirs, m, data)]))
  const hitBy = new Map(theirs.map(t => [t.pickId, superEffectiveHitters(mine, t, data)]))
  const worries = mine
    .map(mon => ({ mon, count: threatenedBy.get(mon.pickId)!.filter(h => h.stab).length }))
    .filter(w => w.count >= WORRY_MIN)
    .sort((a, b) => b.count - a.count)
    .slice(0, WORRY_MAX)
  return { threatenedBy, hitBy, worries }
}

/** "They are weak to: Ice (4 Pokémon), Fairy (3 Pokémon)": types 2+ of them are weak to, most first. */
export function weakSummary(mons: PrepMon[], max = 4): string {
  const { rows } = teamTypeChart(mons.filter(m => m.types.length))
  const weak = rows.filter(r => r.weak >= 2).sort((a, b) => b.weak - a.weak || b.weak - b.resist - (a.weak - a.resist)).slice(0, max)
  return weak.length ? weak.map(r => `${cap(r.type)} (${r.weak} Pokémon)`).join(', ') : 'no type hits more than one of them'
}

export interface MatchupNotes {
  plan: string
  leads: string
  /** Opponent pickId -> one-line note. */
  mons: Record<string, string>
}

export const EMPTY_NOTES: MatchupNotes = { plan: '', leads: '', mons: {} }

/** localStorage key for one matchup's notes; null keeps them in memory. */
export const matchupNotesKey = (storeKey: string | null, myTeamId: string, opponentId: string): string | null =>
  storeKey ? `${storeKey}:doc-notes:${myTeamId}:${opponentId}` : null

/** Anything read back from storage (wrong shape, old version, hand-edited) becomes valid notes. */
export function sanitizeNotes(raw: unknown): MatchupNotes {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_NOTES
  const r = raw as Record<string, unknown>
  const mons: Record<string, string> = {}
  if (r.mons && typeof r.mons === 'object' && !Array.isArray(r.mons)) {
    for (const [k, v] of Object.entries(r.mons)) if (typeof v === 'string') mons[k] = v
  }
  return {
    plan: typeof r.plan === 'string' ? r.plan : '',
    leads: typeof r.leads === 'string' ? r.leads : '',
    mons,
  }
}

/** Parse stored JSON; corrupt text gives empty notes instead of throwing. */
export function parseNotes(text: string | null): MatchupNotes {
  if (text === null) return EMPTY_NOTES
  try {
    return sanitizeNotes(JSON.parse(text))
  } catch {
    return EMPTY_NOTES
  }
}

export interface DocTeamSummary {
  /** Average base Speed of the Pokemon with known stats; null with none. */
  avgSpeed: number | null
  avgBst: number | null
  /** Type holes (teamTypeChart): 3+ weak and more weak than resist. */
  holes: number
}

/** The Matchup doc's top tiles for one team. Averages are rounded. */
export function docTeamSummary(mons: PrepMon[]): DocTeamSummary {
  const known = mons.filter(m => m.stats)
  const avg = (f: (m: PrepMon) => number) => (known.length ? Math.round(known.reduce((n, m) => n + f(m), 0) / known.length) : null)
  const bst = (m: PrepMon) => { const s = m.stats!; return s.hp + s.atk + s.def + s.spa + s.spd + s.spe }
  return {
    avgSpeed: avg(m => m.stats!.spe),
    avgBst: avg(bst),
    holes: teamTypeChart(mons.filter(m => m.types.length)).holes.length,
  }
}
