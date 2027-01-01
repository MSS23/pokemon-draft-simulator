/** The parts of the team builder a page needs to show which item each Pokemon holds. No damage calc in here: it is 140 KB. */
import { toId } from './ids'
import type { PrepMon } from './types'

/** Longest item or ability name kept from storage. */
export const MAX_NAME = 60

/** A stored name -> itself, capped; anything else -> ''. */
export const readName = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_NAME) : '')

/** pick id -> item, from a stored Build of a version `readBuild` accepts. Items read the same under every format. */
export function buildItems(raw: unknown): Map<string, string> {
  const build = raw as { v?: unknown; sets?: Record<string, { item?: unknown } | null> } | null
  if (!build || (build.v !== 1 && build.v !== 2) || !build.sets || typeof build.sets !== 'object') return new Map()
  return new Map(Object.entries(build.sets).map(([id, set]) => [id, readName(set?.item)]))
}

/** Roster Pokemon a pasted species name refers to: exact match, then a single unambiguous form. */
export function matchMon<M extends Pick<PrepMon, 'name'>>(species: string, mons: M[]): M | undefined {
  const id = toId(species)
  if (!id) return undefined
  const exact = mons.filter(m => toId(m.name) === id)
  if (exact.length) return exact.length === 1 ? exact[0] : undefined
  // Only allow a form boundary. Mew must never match Mewtwo.
  const baseOf = (base: string, form: string) => form.split(/[- ]/).some((_, i, parts) =>
    i > 0 && toId(parts.slice(0, i).join('')) === base)
  const forms = mons.filter(m => baseOf(id, m.name) || baseOf(toId(m.name), species))
  return forms.length === 1 ? forms[0] : undefined
}
