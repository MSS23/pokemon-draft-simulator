/**
 * Canonical custom draft pool: the pricing keys a pick can actually be made
 * against. The server prices a custom pick in resolve_draft_pick_rule by
 * comparing the SQL-normalised pick name with the SQL-normalised pricing key,
 * so a key only counts when the dex resolves it AND its SQL key equals the
 * SQL key of the name a pick submits for that Pokemon. Numeric keys ("25"),
 * aliases and legacy keys ("flabb") resolve in the dex but can never be
 * picked, so they are dropped. Used by /api/draft/create (settings.customPoolKeys
 * and the feasibility pool) and draft-tick (backfill + auto-pick candidates).
 */
import { normalizePokemonName } from '@/lib/pokemon-key'

/** Exact mirror of the SQL normaliser:
 *  regexp_replace(lower(replace(replace(x, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') */
export const sqlPickKey = (name: string): string =>
  name.replace(/♀/g, 'f').replace(/♂/g, 'm').toLowerCase().replace(/[^a-z0-9]+/g, '')

/** pokemon_name a pick submits for a catalogue slug (pokemonFromIndex: "chi-yu" -> "Chi-Yu"). */
export const pickNameFromSlug = (slug: string): string =>
  slug.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('-')

export interface CanonicalPoolEntry {
  /** Raw pricing key as stored in custom_formats.pokemon_pricing */
  key: string
  /** Draft id: National Dex number, or PokeAPI id for forms */
  id: string
  /** pokemon_name a pick submits */
  name: string
  cost: number
}

/**
 * @param lookup normalizePokemonName(key) -> catalogue { id, slug name }, or undefined.
 */
export function canonicalCustomPool(
  pricing: Record<string, number>,
  lookup: (normalizedKey: string) => { id: string; name: string } | undefined,
): CanonicalPoolEntry[] {
  // jsonb keeps object keys sorted by length, then bytes; resolve_draft_pick_rule's
  // LIMIT 1 then sees duplicates in that order, so keep the first in the same order.
  const keys = Object.keys(pricing).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
  const seen = new Set<string>()
  const out: CanonicalPoolEntry[] = []
  for (const key of keys) {
    const cost = pricing[key]
    if (!Number.isFinite(cost)) continue
    const entry = lookup(normalizePokemonName(key))
    if (!entry) continue
    const name = pickNameFromSlug(entry.name)
    const sqlKey = sqlPickKey(key)
    if (!sqlKey || sqlKey !== sqlPickKey(name) || seen.has(sqlKey)) continue
    seen.add(sqlKey)
    out.push({ key, id: entry.id, name, cost })
  }
  return out
}
