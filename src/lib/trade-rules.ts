/**
 * Trade rules shared by the trades page, the league hub and the admin page: points, roster size, tier slots
 * and price caps for both sides, and the commissioner's veto window. Pure; `execute_trade` (migration 066) enforces the same rules.
 */

import { capLabel, costInCap, type PriceCap } from '@/lib/queue-validity'
import type { TierDefinition } from '@/types'

/** The veto windows a commissioner can choose. 0 = trades go through at once. */
export const VETO_HOURS = [0, 12, 24, 48, 72] as const
const MAX_VETO_HOURS = 168
const MIN_ROSTER = 6

export interface TradeReview {
  requireApproval: boolean
  vetoHours: number
  /** The league is past its trade deadline week. */
  deadlinePassed?: boolean
}

export function readTradeReview(settings: unknown, currentWeek = 1): TradeReview {
  const s = (settings ?? {}) as { requireCommissionerApproval?: unknown; tradeVetoHours?: unknown; tradeDeadlineWeek?: unknown }
  const hours = typeof s.tradeVetoHours === 'number' && Number.isInteger(s.tradeVetoHours) ? s.tradeVetoHours : 0
  return {
    requireApproval: s.requireCommissionerApproval === true,
    vetoHours: hours > 0 && hours <= MAX_VETO_HOURS ? hours : 0,
    deadlinePassed: typeof s.tradeDeadlineWeek === 'number' && currentWeek > s.tradeDeadlineWeek,
  }
}

/** An accepted trade waits when the commissioner must approve it or a veto window is set. */
export const needsReview = (r: TradeReview) => r.requireApproval || r.vetoHours > 0

export interface ReviewableTrade {
  status: string
  responded_at: string | null
  commissioner_approved: boolean | null
  proposed_by?: string
  responded_by?: string | null
  /** The review it was accepted under: when the veto window ends, 'infinity' = needs approval. null = accepted before 066, absent = a database without it. */
  veto_ends_at?: string | null
}

export type ReviewState =
  | { kind: 'approval' }
  | { kind: 'window'; endsAt: number }
  | { kind: 'due' }

/**
 * Where an accepted trade stands. `approval` waits for the commissioner however long that takes, `window`
 * completes at `endsAt` unless vetoed, `due` can complete now and can no longer be vetoed. null = not waiting for
 * anything. The saved deadline decides; `review` (the league's settings now) counts only for a trade from before 066.
 * As `trade_is_due` (066).
 */
export function reviewState(trade: ReviewableTrade, review: TradeReview, now: number): ReviewState | null {
  if (trade.status !== 'accepted') return null
  if (trade.commissioner_approved) return { kind: 'due' }
  if (trade.veto_ends_at) {
    if (trade.veto_ends_at === 'infinity') return { kind: 'approval' }
    const endsAt = Date.parse(trade.veto_ends_at)
    return endsAt > now ? { kind: 'window', endsAt } : { kind: 'due' }
  }
  // Accepted before 066, too late or by nobody we know: the server leaves it to the commissioner.
  const undecided = trade.veto_ends_at === null && (!trade.responded_by || trade.responded_by === trade.proposed_by || review.deadlinePassed)
  if (review.requireApproval || undecided) return { kind: 'approval' }
  const accepted = Date.parse(trade.responded_at ?? '')
  if (review.vetoHours === 0 || !Number.isFinite(accepted)) return { kind: 'due' }
  const endsAt = accepted + review.vetoHours * 3_600_000
  return endsAt > now ? { kind: 'window', endsAt } : { kind: 'due' }
}

/** "1d 3h", "5h 12m", "9m", rounded up so it never says 0m while time is left. */
export function countdown(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000))
  const d = Math.floor(minutes / 1440), h = Math.floor((minutes % 1440) / 60), m = minutes % 60
  if (d) return h ? `${d}d ${h}h` : `${d}d`
  if (h) return m ? `${h}h ${m}m` : `${h}h`
  return `${m}m`
}

export interface RosterRules {
  minRoster: number
  maxRoster: number
  /** Tiered drafts have no points budget. */
  usesBudget: boolean
  /** Tiered drafts only: how many Pokemon a team may hold from each tier. */
  tiers?: RosterTier[]
  /** The draft's limits on how many Pokemon a team may hold in a price range. Absent = none. */
  priceCaps?: PriceCap[]
}

export type RosterTier = Pick<TierDefinition, 'name' | 'minCost' | 'slotsPerTeam'>
interface TieredPick { cost: number; tierName?: string | null }

const tierKey = (name: string) => name.trim().toUpperCase()

/** The tier a Pokemon fills: the one recorded with the pick, else the one its cost falls in. As `draft_tier_of` (066). */
export function tierOf(pick: TieredPick, tiers: RosterTier[]): RosterTier | null {
  const recorded = pick.tierName ? tiers.find(t => tierKey(t.name) === tierKey(pick.tierName!)) : undefined
  return recorded ?? [...tiers].sort((a, b) => b.minCost - a.minCost).find(t => pick.cost >= t.minCost) ?? null
}

/** What a drafted Pokemon cost, for display: its tier in a tiered draft (only those save one), else its points. */
export const pickPrice = (pick: TieredPick): string => (pick.tierName ? `Tier ${pick.tierName}` : `${pick.cost} pts`)

/** Why a roster change overfills a tier. A tier that was already over is refused only when it grows. */
export function tierError(team: string, before: TieredPick[], after: TieredPick[], tiers: RosterTier[] = []): string | null {
  const count = (picks: TieredPick[], t: RosterTier) => picks.filter(p => tierOf(p, tiers) === t).length
  const full = tiers.find(t => count(after, t) > t.slotsPerTeam && count(after, t) > count(before, t))
  return full ? `${team} would have ${count(after, full)} Pokémon in tier ${full.name}. The limit is ${full.slotsPerTeam}.` : null
}

/** Why a roster change breaks a price cap. A cap that was already broken refuses only a change that makes it worse. As `roster_price_cap_error` (066). */
export function priceCapsError(team: string, before: { cost: number }[], after: { cost: number }[], caps: PriceCap[] = []): string | null {
  const count = (picks: { cost: number }[], cap: PriceCap) => picks.filter(p => costInCap(p.cost, cap)).length
  const broken = caps.find(c => count(after, c) > c.maxCount && count(after, c) > count(before, c))
  return broken ? `${team} would have ${count(after, broken)} Pokémon at ${capLabel(broken)}. The limit is ${broken.maxCount}.` : null
}

/** `settings.priceCaps` as the database reads it: entries without a numeric limit do not count, no upper price = open ended. */
function readPriceCaps(raw: unknown): PriceCap[] {
  return (Array.isArray(raw) ? raw : []).flatMap(c => typeof c?.maxCount !== 'number' ? [] : [{
    minCost: Number(c.minCost ?? 0), maxCount: c.maxCount, ...(typeof c.maxCost === 'number' && { maxCost: c.maxCost }),
  }])
}

/** Roster bounds from the draft's settings: its Pokemon per team, and 6 (a full team) at the bottom. */
export function rosterRules(draftSettings: unknown): RosterRules {
  const s = (draftSettings ?? {}) as { maxPokemonPerTeam?: unknown; pokemonPerTeam?: unknown; scoringSystem?: unknown; priceCaps?: unknown; tierConfig?: { tiers?: RosterTier[] } | null }
  const size = [s.maxPokemonPerTeam, s.pokemonPerTeam].map(Number).find(n => Number.isInteger(n) && n > 0) ?? MIN_ROSTER
  const tiered = s.scoringSystem === 'tiered'
  const priceCaps = readPriceCaps(s.priceCaps)
  return {
    minRoster: Math.min(MIN_ROSTER, size), maxRoster: size, usesBudget: !tiered,
    ...(tiered && { tiers: s.tierConfig?.tiers ?? [] }), ...(priceCaps.length > 0 && { priceCaps }),
  }
}

export interface TradeSide {
  name: string
  /** Points left before the trade; null = unknown, so not checked. */
  budgetRemaining: number | null
  roster: ({ id: string } & TieredPick)[]
  /** Pick ids this side gives. */
  gives: string[]
}

export interface SideImpact {
  budgetAfter: number | null
  rosterAfter: number
  errors: string[]
}

export interface TradeImpact {
  a: SideImpact
  b: SideImpact
  /** Both sides give something and neither side breaks a rule. */
  valid: boolean
}

function impact(side: TradeSide, other: TradeSide, rules: RosterRules): SideImpact {
  const gifts = (s: TradeSide) => s.roster.filter(p => s.gives.includes(p.id))
  const sum = (s: TradeSide) => gifts(s).reduce((n, p) => n + p.cost, 0)
  const given = sum(side), received = sum(other)
  const before = side.roster.length
  const rosterAfter = before - side.gives.length + other.gives.length
  const budgetAfter = rules.usesBudget && side.budgetRemaining !== null ? side.budgetRemaining + given - received : null
  const missing = side.gives.filter(id => !side.roster.some(p => p.id === id)).length
  // Its price is unknown here, so the points below would be wrong: say only this.
  if (missing) return { budgetAfter, rosterAfter, errors: [`${side.name} no longer has ${missing === 1 ? 'a Pokémon' : `${missing} Pokémon`} in this trade.`] }
  const errors: string[] = []
  // A trade is refused only when it makes a side worse: a short roster may still trade one for one.
  if (budgetAfter !== null && budgetAfter < 0 && received > given) {
    errors.push(`${side.name} would be ${-budgetAfter} ${budgetAfter === -1 ? 'point' : 'points'} over budget.`)
  }
  if (rosterAfter > rules.maxRoster && rosterAfter > before) {
    errors.push(`${side.name} would have ${rosterAfter} Pokémon. The limit is ${rules.maxRoster}.`)
  }
  if (rosterAfter < rules.minRoster && rosterAfter < before) {
    errors.push(`${side.name} would have ${rosterAfter} Pokémon. The minimum is ${rules.minRoster}.`)
  }
  const after = [...side.roster.filter(p => !side.gives.includes(p.id)), ...gifts(other)]
  for (const e of [tierError(side.name, side.roster, after, rules.tiers), priceCapsError(side.name, side.roster, after, rules.priceCaps)]) if (e) errors.push(e)
  return { budgetAfter, rosterAfter, errors }
}

export function tradeImpact(a: TradeSide, b: TradeSide, rules: RosterRules): TradeImpact {
  const sideA = impact(a, b, rules), sideB = impact(b, a, rules)
  return {
    a: sideA,
    b: sideB,
    valid: a.gives.length > 0 && b.gives.length > 0 && sideA.errors.length === 0 && sideB.errors.length === 0,
  }
}
