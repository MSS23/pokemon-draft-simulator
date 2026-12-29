/**
 * Draft grades (pure, deterministic): an A-D grade per team with the reason behind every point.
 *
 * Score out of 100 = roles (40) + type balance (20) + value (40).
 * - Roles: the format's key roles (NEED_ROLES), equal shares.
 * - Defence (type balance): -5 for each type hole (3+ weak, and more weak than resist).
 * - Value: points paid against the average pool price of the Pokemon's strength tier.
 *   Even value is 20; 10% under the average is 40, 10% over is 0.
 * A part that cannot be judged (movepools not loaded, a draft without points) is left out and the
 * rest is scaled to 100, so a missing part never counts against a team.
 */
import type { PrepData } from '@/lib/prep/types'
import { teamTypeChart } from '@/lib/prep/type-matchups'
import { draftNeeds, SHARED_WEAKNESS } from '@/lib/team-analysis/draft-needs'
import type { PokemonTypeName } from '@/utils/type-effectiveness'

export type Grade = 'A' | 'B' | 'C' | 'D'

export interface GradePick {
  /** Pokemon id. */
  id: string
  name: string
  types: string[]
  abilities?: string[]
  /** Base Speed. */
  speed?: number
  /** Base stat total; 0 = unknown, so the pick has no value score. */
  bst: number
  /** Points paid. */
  cost: number
}
export interface GradeTeamInput { id: string; name: string; picks: GradePick[] }
export interface PoolEntry { id: string; bst: number; /** List price in this format. */ cost: number }

export interface GradeOptions {
  pool: PoolEntry[]
  /** Movepools; null while they load or when they failed. */
  prepData: PrepData | null
  doubles: boolean
  /** 'tiered' drafts have no points, so value is not graded. */
  draftType: 'points' | 'tiered' | 'auction'
}

export interface GradeReason {
  part: 'roles' | 'types' | 'value' | 'roster'
  tone: 'good' | 'bad' | 'neutral'
  text: string
  /** Points earned out of `max`. */
  points: number
  max: number
}

export interface PickValue { teamId: string; pick: GradePick; /** Going rate of similar Pokemon. */ expected: number; /** expected - paid: above 0 is a bargain. */ delta: number }

export type Gap =
  | { kind: 'role'; id: string; label: string }
  | { kind: 'type'; type: PokemonTypeName; weak: number; resist: number }

export interface SpeedGroups { fast: GradePick[]; mid: GradePick[]; slow: GradePick[] }

export interface TeamGrade {
  teamId: string
  /** null = nothing drafted, so nothing to grade. */
  grade: Grade | null
  /** 0-100. */
  score: number
  reasons: GradeReason[]
  gaps: Gap[]
  roles: { id: string; label: string; have: string[] | null }[]
  speed: SpeedGroups
  spent: number
  /** Three highest-priced picks; the first three in a draft without points. */
  keyPicks: GradePick[]
}

export interface DraftGrades { teams: TeamGrade[]; steals: PickValue[] }

const CATEGORIES = [['roles', 'Roles'], ['types', 'Defence'], ['value', 'Value'], ['roster', 'Roster']] as const

export interface GradeCategory { part: GradeReason['part']; /** "Roles 30/40"; the name alone when nothing was scored. */ label: string; reasons: GradeReason[] }

/** The reasons under their category with its total, for the recap page and the share card. */
export function gradeCategories(reasons: GradeReason[]): GradeCategory[] {
  return CATEGORIES.flatMap(([part, name]) => {
    const mine = reasons.filter(r => r.part === part)
    const max = Math.round(sum(mine.map(r => r.max)))
    return mine.length ? [{ part, label: max ? `${name} ${Math.round(sum(mine.map(r => r.points)))}/${max}` : name, reasons: mine }] : []
  })
}

/** Pokemon this close in base stat total count as the same strength tier. */
export const TIER_WIDTH = 25
/** Base Speed for "fast" and the lowest for "mid". */
export const FAST = 100
export const MID = 60
const ROLE_MAX = 40
const TYPE_MAX = 20
const HOLE_COST = 5
const VALUE_MAX = 40
const VALUE_SPAN = 0.1

export const gradeFor = (score: number): Grade => (score >= 75 ? 'A' : score >= 60 ? 'B' : score >= 45 ? 'C' : 'D')

const round1 = (n: number) => Math.round(n * 10) / 10
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '')
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)

/**
 * Average pool price of the pick's strength tier; null when it cannot be judged.
 * Built-in prices step up with base stats, so the tier slides with the Pokemon instead of using fixed bands.
 * When the format prices a Pokemon more than 20% away from its tier (Slow Start Regigigas, Goodra), its stats
 * mislead and its own list price is the going rate.
 */
export function tierAverage(pick: Pick<GradePick, 'id' | 'bst'>, pool: PoolEntry[]): number | null {
  if (!(pick.bst > 0)) return null
  const tier = pool.filter(p => p.bst > 0 && Math.abs(p.bst - pick.bst) <= TIER_WIDTH)
  if (!tier.length) return null
  const average = sum(tier.map(p => p.cost)) / tier.length
  const own = pool.find(p => p.id === pick.id)?.cost
  return own !== undefined && Math.abs(own - average) > average * 0.2 ? own : average
}

function pickValues(teams: GradeTeamInput[], { pool, draftType }: GradeOptions): PickValue[] {
  if (draftType === 'tiered') return []
  const priced = teams.flatMap(t => t.picks.flatMap(pick => {
    const average = tierAverage(pick, pool)
    return average === null ? [] : [{ teamId: t.id, pick, average }]
  }))
  // Auction prices follow the budgets, not the list: compare with what this draft paid overall.
  const level = draftType === 'auction' ? sum(priced.map(p => p.pick.cost)) / (sum(priced.map(p => p.average)) || 1) : 1
  return priced.map(({ teamId, pick, average }) => {
    const expected = average * level
    return { teamId, pick, expected: round1(expected), delta: round1(expected - pick.cost) }
  })
}

function gradeTeam(team: GradeTeamInput, values: PickValue[], opts: GradeOptions): TeamGrade {
  const { picks } = team
  const spent = sum(picks.map(p => p.cost))
  const bySpeed = picks.filter(p => p.speed !== undefined).sort((a, b) => b.speed! - a.speed!)
  const speed: SpeedGroups = {
    fast: bySpeed.filter(p => p.speed! >= FAST),
    mid: bySpeed.filter(p => p.speed! >= MID && p.speed! < FAST),
    slow: bySpeed.filter(p => p.speed! < MID),
  }
  const keyPicks = (opts.draftType === 'tiered' ? picks : [...picks].sort((a, b) => b.cost - a.cost)).slice(0, 3)
  const { roles } = draftNeeds(picks, opts.prepData, opts.doubles)
  if (!picks.length) {
    return {
      teamId: team.id, grade: null, score: 0, gaps: [], roles, speed, spent, keyPicks,
      reasons: [{ part: 'roster', tone: 'neutral', text: 'No Pokémon drafted, so there is nothing to grade.', points: 0, max: 0 }],
    }
  }

  const reasons: GradeReason[] = []
  const known = roles.filter(r => r.have)
  const share = ROLE_MAX / roles.length
  const covered = known.filter(r => r.have!.length)
  const missing = known.filter(r => !r.have!.length)
  if (covered.length) reasons.push({ part: 'roles', tone: 'good', text: `Covers ${list(covered.map(r => r.label))}`, points: covered.length * share, max: covered.length * share })
  if (missing.length) reasons.push({ part: 'roles', tone: 'bad', text: `Missing ${list(missing.map(r => r.label))}`, points: 0, max: missing.length * share })

  const { holes } = teamTypeChart(picks.map(p => ({ name: p.name, types: p.types.map(t => t.toLowerCase()), abilities: p.abilities ?? [] })))
  reasons.push({
    part: 'types',
    tone: holes.length ? 'bad' : 'good',
    text: holes.length ? holes.map(h => `${cap(h.type)}: ${h.weak} weak, ${h.resist} resist`).join('; ') : `No type hits ${SHARED_WEAKNESS} or more of the team while fewer resist it`,
    points: Math.max(0, TYPE_MAX - holes.length * HOLE_COST),
    max: TYPE_MAX,
  })

  if (values.length) {
    const delta = sum(values.map(v => v.delta))
    const expected = sum(values.map(v => v.expected))
    const ratio = expected > 0 ? delta / expected : 0
    const points = Math.min(VALUE_MAX, Math.max(0, VALUE_MAX / 2 * (1 + ratio / VALUE_SPAN)))
    const shown = Math.round(Math.abs(delta))
    reasons.push({
      part: 'value',
      tone: shown === 0 ? 'neutral' : delta > 0 ? 'good' : 'bad',
      text: shown === 0 ? 'Paid the going rate for similar Pokémon'
        : `Paid ${shown} ${shown === 1 ? 'point' : 'points'} ${delta > 0 ? 'less' : 'more'} than the going rate for similar Pokémon`,
      points: Math.round(points),
      max: VALUE_MAX,
    })
  }

  const max = sum(reasons.map(r => r.max))
  const score = max ? Math.round(sum(reasons.map(r => r.points)) / max * 100) : 0
  return {
    teamId: team.id, grade: gradeFor(score), score, reasons, roles, speed, spent, keyPicks,
    gaps: [
      ...missing.map((r): Gap => ({ kind: 'role', id: r.id, label: r.label })),
      ...holes.map((h): Gap => ({ kind: 'type', type: h.type, weak: h.weak, resist: h.resist })),
    ],
  }
}

/** Grades every team and lists the draft's best bargains (at least one point under the going rate, best first, five at most). */
export function gradeDraft(teams: GradeTeamInput[], opts: GradeOptions): DraftGrades {
  const values = pickValues(teams, opts)
  return {
    teams: teams.map(t => gradeTeam(t, values.filter(v => v.teamId === t.id), opts)),
    steals: values.filter(v => v.delta >= 1)
      .sort((a, b) => b.delta - a.delta || b.pick.bst - a.pick.bst || a.pick.name.localeCompare(b.pick.name))
      .slice(0, 5),
  }
}
