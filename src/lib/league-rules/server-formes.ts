import { loadServerForms, type ServerFormatPool } from '@/lib/server-format-pool'
import { planFormesForFormat } from './forme-pricing'
import type { FormePricing } from './schema'

/**
 * A built-in pool with separate forme pricing applied (server only): the formes of pool species
 * appended to ids and entries (for allowedPokemonIds and pokemon_tiers), and the species groups
 * stored as settings.formePricing.groups. Never mutates `pool` (getServerFormatPool caches it).
 */
export async function applyServerFormePricing(
  formatId: string,
  pool: ServerFormatPool,
  pricing: Pick<FormePricing, 'mode' | 'prices'>,
): Promise<{ pool: ServerFormatPool; groups: Record<string, string> }> {
  const rows = await loadServerForms()
  if (!rows) return { pool, groups: {} }
  const plan = planFormesForFormat(formatId, pool.entries, rows, pricing)
  const added = plan.added.map(({ form, cost }) => ({ id: form.id, name: form.name, cost }))
  return {
    pool: { ids: [...pool.ids, ...added.map(a => a.id)], entries: [...pool.entries, ...added] },
    groups: plan.groups,
  }
}
