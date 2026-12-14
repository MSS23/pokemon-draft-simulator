/**
 * Roster stat helpers for Team HQ (the sheet's DRAFT HQ stat table, "Average Stats" and points box).
 */
import type { Pokemon } from '@/types'

/** Keys of Pokemon.stats; 'total' is the BST. */
export type StatKey = 'hp' | 'attack' | 'defense' | 'specialAttack' | 'specialDefense' | 'speed' | 'total'

export const STAT_KEYS: StatKey[] = ['hp', 'attack', 'defense', 'specialAttack', 'specialDefense', 'speed', 'total']

/**
 * New array sorted by one base stat (the sheet's "SORT BY", default Speed in the UI).
 * Stable: ties keep roster (pick) order. Default direction is descending.
 */
export function sortRoster(roster: Pokemon[], key: StatKey, dir: 'desc' | 'asc' = 'desc'): Pokemon[] {
  const sign = dir === 'desc' ? -1 : 1
  return [...roster].sort((a, b) => sign * (a.stats[key] - b.stats[key]))
}

/** Rounded mean of every stat, or null for an empty roster. */
export function averageStats(roster: Pokemon[]): Record<StatKey, number> | null {
  if (!roster.length) return null
  const out = {} as Record<StatKey, number>
  for (const key of STAT_KEYS) out[key] = Math.round(roster.reduce((sum, p) => sum + p.stats[key], 0) / roster.length)
  return out
}

export interface SpendSummary {
  spent: number
  /** Points left; null when the draft has no points budget (tiered drafts). */
  left: number | null
  slotsLeft: number
  /**
   * Most the next pick may cost while every later slot can still be filled at
   * 1 point each, the reserve make_draft_pick enforces: left - (slotsLeft - 1),
   * never below 0. 0 when the roster is full, null when there is no budget.
   */
  maxPerSlot: number | null
}

/** Points spent and left, slots left and the most the next pick can cost. */
export function spendSummary(input: { budgetTotal: number | null; costs: number[]; maxPicks: number }): SpendSummary {
  const spent = input.costs.reduce((sum, c) => sum + c, 0)
  const slotsLeft = Math.max(0, input.maxPicks - input.costs.length)
  if (input.budgetTotal == null) return { spent, left: null, slotsLeft, maxPerSlot: null }
  const left = input.budgetTotal - spent
  const maxPerSlot = slotsLeft === 0 ? 0 : Math.max(0, left - (slotsLeft - 1))
  return { spent, left, slotsLeft, maxPerSlot }
}
