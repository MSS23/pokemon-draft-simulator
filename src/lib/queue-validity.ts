/**
 * Pure validity rules for a coach's pick queue (wishlist).
 *
 * Every item is judged against the team's CURRENT roster and budget, the same
 * state the server sees when it auto-picks the first valid queued Pokémon on
 * the coach's turn or on timeout. Queue order never changes an item's verdict.
 */

/** "At most maxCount Pokémon costing minCost..maxCost (inclusive)". maxCost omitted = no upper bound. */
export interface PriceCap {
  minCost: number
  maxCost?: number
  maxCount: number
}

export type QueueIssueCode = 'drafted' | 'roster-full' | 'unaffordable' | 'price-cap' | 'reserve'

export interface QueueIssue {
  code: QueueIssueCode
  message: string
}

export interface QueueItemLike {
  id: string
  pokemonId: string
  cost: number
  isAvailable: boolean
}

export interface QueueContext {
  /** Points the team has left right now. */
  budgetRemaining: number
  /** Costs of the Pokémon already on the roster (one entry per pick). */
  rosterCosts?: number[]
  /** Roster size when rosterCosts is unknown (falls back to rosterCosts.length). */
  rosterCount?: number
  maxPokemonPerTeam?: number
  priceCaps?: PriceCap[]
  /** Cheapest legal cost; reserved for every slot still empty after this pick. */
  minPokemonCost?: number
  /** Pokémon after which the rest of the roster cannot be filled (unsafePicks: one forme per species). */
  unsafeIds?: ReadonlySet<string>
  /** Pokémon already drafted by any team (entry ids, so forms are distinct). */
  draftedPokemonIds?: Iterable<string>
}

export interface QueueItemVerdict {
  valid: boolean
  drafted: boolean
  issues: QueueIssue[]
}

export interface QueueEvaluation {
  verdicts: Record<string, QueueItemVerdict>
  /** First queued item the server would draft right now, or null. */
  firstValidId: string | null
  /** Sum of every queued item's cost. */
  totalCost: number
  /** Sum of the costs of items not yet drafted. */
  openCost: number
  draftedIds: string[]
  validCount: number
}

export const capLabel = (cap: PriceCap) =>
  cap.maxCost === undefined ? `${cap.minCost}+ pts` : cap.minCost === cap.maxCost ? `${cap.minCost} pts` : `${cap.minCost}-${cap.maxCost} pts`

export const costInCap = (cost: number, cap: PriceCap) =>
  cost >= cap.minCost && (cap.maxCost === undefined || cost <= cap.maxCost)

export function evaluateQueueItem(
  item: QueueItemLike,
  ctx: QueueContext,
  drafted: ReadonlySet<string> = new Set(ctx.draftedPokemonIds ?? [])
): QueueItemVerdict {
  if (!item.isAvailable || drafted.has(item.pokemonId)) {
    return { valid: false, drafted: true, issues: [{ code: 'drafted', message: 'Already drafted' }] }
  }

  const issues: QueueIssue[] = []
  const rosterCosts = ctx.rosterCosts ?? []
  const rosterCount = ctx.rosterCosts ? rosterCosts.length : ctx.rosterCount ?? 0
  const max = ctx.maxPokemonPerTeam

  if (max !== undefined && rosterCount >= max) {
    issues.push({ code: 'roster-full', message: 'Your roster is full' })
  }

  if (item.cost > ctx.budgetRemaining) {
    issues.push({
      code: 'unaffordable',
      message: `Costs ${item.cost} pts, you have ${ctx.budgetRemaining}`,
    })
  }

  for (const cap of ctx.priceCaps ?? []) {
    if (!costInCap(item.cost, cap)) continue
    const held = rosterCosts.filter(c => costInCap(c, cap)).length
    if (held >= cap.maxCount) {
      issues.push({
        code: 'price-cap',
        message: `Price cap: max ${cap.maxCount} at ${capLabel(cap)} (you have ${held})`,
      })
      break
    }
  }

  const minCost = ctx.minPokemonCost ?? 0
  if (max !== undefined && minCost > 0 && item.cost <= ctx.budgetRemaining) {
    const slotsAfter = Math.max(0, max - rosterCount - 1)
    const reserve = slotsAfter * minCost
    const left = ctx.budgetRemaining - item.cost
    if (left < reserve) {
      issues.push({
        code: 'reserve',
        message: `Leaves ${left} pts for ${slotsAfter} more slot${slotsAfter === 1 ? '' : 's'} (need ${reserve})`,
      })
    }
  }

  // The flat reserve cannot see that a forme takes its cheaper sibling out of the pool.
  if (issues.length === 0 && ctx.unsafeIds?.has(item.pokemonId)) {
    issues.push({ code: 'reserve', message: 'Leaves too few points to fill your roster' })
  }

  return { valid: issues.length === 0, drafted: false, issues }
}

export function evaluateQueue(items: QueueItemLike[], ctx: QueueContext): QueueEvaluation {
  const drafted = new Set(ctx.draftedPokemonIds ?? [])
  const verdicts: Record<string, QueueItemVerdict> = {}
  let firstValidId: string | null = null
  let totalCost = 0
  let openCost = 0
  let validCount = 0
  const draftedIds: string[] = []

  for (const item of items) {
    const verdict = evaluateQueueItem(item, ctx, drafted)
    verdicts[item.id] = verdict
    totalCost += item.cost
    if (verdict.drafted) draftedIds.push(item.id)
    else openCost += item.cost
    if (verdict.valid) {
      validCount++
      if (firstValidId === null) firstValidId = item.id
    }
  }

  return { verdicts, firstValidId, totalCost, openCost, draftedIds, validCount }
}

/** "Mega" / "Form" badge for alternate-form entries (PokeAPI ids > 10000), else null. */
export function queueEntryBadge(pokemonId: string, pokemonName: string): 'Mega' | 'Form' | null {
  if (/\bmega\b/i.test(pokemonName.replace(/[-_]/g, ' '))) return 'Mega'
  return Number(pokemonId) > 10000 ? 'Form' : null
}

/** True when the entry id (form-aware) is already queued. */
export const isQueued = (items: Pick<QueueItemLike, 'pokemonId'>[], pokemonId: string) =>
  items.some(i => i.pokemonId === pokemonId)

/** Returns the items with `index` moved to `to`, priorities renumbered 1..n. */
export function moveQueueItem<T extends { priority: number }>(items: T[], index: number, to: number): T[] {
  if (index < 0 || index >= items.length) return items
  const target = Math.max(0, Math.min(items.length - 1, to))
  const next = [...items]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  return next.map((item, i) => ({ ...item, priority: i + 1 }))
}
