/**
 * Draft feasibility: can a draft with these settings ever finish?
 *
 * Shared by the create-draft page (live, before submit) and
 * POST /api/draft/create (authoritative, from server-side pool data).
 * Pure: callers supply the pool's per-Pokemon costs.
 *
 * Checks are per team. They do not require every team to afford a distinct
 * cheapest set at the same time.
 */
import { normalizePokemonName } from '@/lib/pokemon-key'
import { getPokemonTier } from '@/lib/tier-utils'
import type { TierDefinition } from '@/types'
import { costInCap, type PriceCap } from '@/lib/queue-validity'

export type { PriceCap }

export type FeasibilityDraftType = 'points' | 'tiered' | 'auction'

export interface FeasibilityInput {
  draftType: FeasibilityDraftType
  maxTeams: number
  /** Picks per team (see rosterSizeFromSettings). */
  rosterSize: number
  /** Ignored for tiered drafts. */
  budgetPerTeam: number
  /** One entry per legal, draftable Pokemon: its cost (format cost for tiered). */
  poolCosts: number[]
  /** Tiered drafts only. */
  tiers?: TierDefinition[]
  /** Custom (CSV/template) pool: per-tier shortages block instead of warn. */
  customPool?: boolean
  /** settings.priceCaps: per-team limits on how many Pokemon in a cost range. */
  priceCaps?: PriceCap[]
}

export interface FeasibilityIssue {
  field: 'pool' | 'budget' | 'tiers' | 'priceCaps'
  message: string
}

export interface FeasibilityResult {
  /** False when any blocking issue exists. Warnings never block. */
  ok: boolean
  issues: FeasibilityIssue[]
  /** Non-blocking (client shows them; the server ignores them). */
  warnings: FeasibilityIssue[]
  /** Smallest workable budget per team (points/auction), when computable. */
  minBudget?: number
}

/** Roster size exactly as the pick RPCs read it. */
export function rosterSizeFromSettings(settings: {
  maxPokemonPerTeam?: number | null
  pokemonPerTeam?: number | null
} | null | undefined): number {
  return settings?.maxPokemonPerTeam ?? settings?.pokemonPerTeam ?? 6
}

/**
 * Costs of a custom (name-keyed) pool, one per species. Keys are matched with
 * normalizePokemonName. `resolveSpecies` maps a normalized key to a species id
 * (return undefined for names the draft page will drop); without it each
 * normalized key counts as its own species. Duplicates keep the lowest cost.
 */
export function customPoolCosts(
  pricing: Record<string, number>,
  resolveSpecies?: (normalizedName: string) => string | undefined,
): number[] {
  const bySpecies = new Map<string, number>()
  for (const [name, cost] of Object.entries(pricing)) {
    const key = normalizePokemonName(name)
    if (!key || !Number.isFinite(cost)) continue
    const species = resolveSpecies ? resolveSpecies(key) : key
    if (!species) continue
    const prev = bySpecies.get(species)
    if (prev === undefined || cost < prev) bySpecies.set(species, cost)
  }
  return [...bySpecies.values()]
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const priceCapLabel = (cap: PriceCap): string =>
  cap.maxCost == null ? `${cap.minCost}+ pts` : cap.minCost === cap.maxCost ? `${cap.minCost} pts` : `${cap.minCost}-${cap.maxCost} pts`

/**
 * Friendly reason a team cannot add a Pokemon of `cost` under the draft's price
 * caps (same rule as draft_price_cap_error in SQL), or null when it fits.
 * `rosterCosts`: costs of the Pokemon the team already has.
 */
export function priceCapError(cost: number, rosterCosts: number[], priceCaps: PriceCap[] | null | undefined): string | null {
  for (const cap of priceCaps ?? []) {
    if (!costInCap(cost, cap)) continue
    const have = rosterCosts.filter((c) => costInCap(c, cap)).length
    if (have >= cap.maxCount) {
      return `Price cap: teams can have at most ${cap.maxCount} Pokemon at ${priceCapLabel(cap)}, and you already have ${have}.`
    }
  }
  return null
}

/**
 * Cheapest roster of up to `n` picks that respects the price caps (greedy,
 * cheapest first; exact for non-overlapping ranges). `floor` applies to each cost.
 */
function cheapestUnderCaps(costs: number[], n: number, floor: number, caps: PriceCap[]): { count: number; sum: number } {
  const picked: number[] = []
  for (const cost of [...costs].sort((a, b) => a - b)) {
    if (picked.length >= n) break
    if (priceCapError(cost, picked, caps)) continue
    picked.push(cost)
  }
  return { count: picked.length, sum: picked.reduce((sum, c) => sum + Math.max(floor, c), 0) }
}

/** Sum of the n cheapest values after applying `floor` to each cost. */
function cheapestSum(costs: number[], n: number, floor: number): number {
  return costs
    .map((c) => Math.max(floor, c))
    .sort((a, b) => a - b)
    .slice(0, n)
    .reduce((sum, c) => sum + c, 0)
}

export function checkDraftFeasibility(input: FeasibilityInput): FeasibilityResult {
  const { draftType, maxTeams, rosterSize, budgetPerTeam, poolCosts } = input
  const issues: FeasibilityIssue[] = []
  const warnings: FeasibilityIssue[] = []
  // Shape errors (NaN, out of range) are reported by the callers' own checks.
  if (!Number.isInteger(maxTeams) || maxTeams < 1 || !Number.isInteger(rosterSize) || rosterSize < 1) {
    return { ok: true, issues, warnings }
  }
  const needed = maxTeams * rosterSize

  if (draftType === 'tiered') {
    const tiers = input.tiers ?? []
    const slotTotal = tiers.reduce((sum, t) => sum + Math.max(0, t.slotsPerTeam || 0), 0)
    if (slotTotal < rosterSize) {
      issues.push({
        field: 'tiers',
        message: `Tier slots add up to ${slotTotal}, but each team drafts ${rosterSize} Pokemon. Add tier slots or lower picks per team.`,
      })
    }
    const perTier = new Map<string, number>()
    let draftable = 0
    for (const cost of poolCosts) {
      const tier = getPokemonTier(cost, tiers)
      if (!tier || !(tier.slotsPerTeam > 0)) continue
      draftable += 1
      perTier.set(tier.name, (perTier.get(tier.name) ?? 0) + 1)
    }
    if (draftable < needed) {
      issues.push({
        field: 'pool',
        message: `This pool has ${draftable} draftable Pokemon, but ${maxTeams} teams x ${rosterSize} picks needs ${needed}+.`,
      })
    }
    if (input.priceCaps?.length) {
      const fit = cheapestUnderCaps(poolCosts, rosterSize, 0, input.priceCaps)
      if (fit.count < rosterSize) {
        issues.push({
          field: 'priceCaps',
          message: `With these price caps a team can only draft ${fit.count} of its ${rosterSize} Pokemon. Raise a cap's max count or widen the pool.`,
        })
      }
    }
    // Custom pools block (the host priced every Pokemon). Built-in formats
    // only warn: their costs often leave default tiers empty, and blocking
    // would stop every tiered built-in draft.
    const tierBucket = input.customPool ? issues : warnings
    for (const tier of tiers) {
      if (!(tier.slotsPerTeam > 0)) continue
      const have = perTier.get(tier.name) ?? 0
      const need = maxTeams * tier.slotsPerTeam
      if (have < need) {
        tierBucket.push({
          field: 'tiers',
          message: `${tier.label || tier.name} has ${have} Pokemon but ${maxTeams} teams x ${plural(tier.slotsPerTeam, 'slot')} need ${need}; ${input.customPool ? 'rosters cannot fill. Add Pokemon to this tier or lower its slots.' : 'some rosters may not fill. Adjust tier thresholds.'}`,
        })
      }
    }
    return { ok: issues.length === 0, issues, warnings }
  }

  if (poolCosts.length < needed) {
    issues.push({
      field: 'pool',
      message: `This pool has ${poolCosts.length} Pokemon, but ${maxTeams} teams x ${rosterSize} picks needs ${needed}+. Add Pokemon to the pool, or lower the number of teams or picks per team.`,
    })
    return { ok: false, issues, warnings }
  }

  // Points: free (<= 0) Pokemon cost 0. Auction: every lot opens at
  // max(1, server cost) (nominate_auction), so each Pokemon costs at least that.
  const floor = draftType === 'auction' ? 1 : 0
  let minBudget = cheapestSum(poolCosts, rosterSize, floor)
  if (input.priceCaps?.length) {
    const fit = cheapestUnderCaps(poolCosts, rosterSize, floor, input.priceCaps)
    if (fit.count < rosterSize) {
      issues.push({
        field: 'priceCaps',
        message: `With these price caps a team can only draft ${fit.count} of its ${rosterSize} Pokemon. Raise a cap's max count or lower picks per team.`,
      })
      return { ok: false, issues, warnings }
    }
    minBudget = fit.sum
  }
  if (Number.isFinite(budgetPerTeam) && budgetPerTeam < minBudget) {
    const verb = draftType === 'auction' ? 'win' : 'draft'
    issues.push({
      field: 'budget',
      message: `Each team needs at least ${minBudget} points to ${verb} ${rosterSize} Pokemon (the ${rosterSize} cheapest cost ${minBudget}${draftType === 'auction' ? ' at their minimum bids' : ''}). Raise the budget to ${minBudget} or lower picks per team.`,
    })
  }
  return { ok: issues.length === 0, issues, warnings, minBudget }
}
