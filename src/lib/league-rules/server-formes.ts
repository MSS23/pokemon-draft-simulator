import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ServerFormatPool } from '@/lib/server-format-pool'
import { planFormesForFormat, type FormeRow } from './forme-pricing'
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
  const dataDir = join(process.cwd(), 'public', 'data')
  const manifest = JSON.parse(await readFile(join(dataDir, 'format-manifest.json'), 'utf8')) as { pokemonFormsHash?: string }
  if (!manifest.pokemonFormsHash) return { pool, groups: {} }
  const rows = JSON.parse(await readFile(join(dataDir, `pokemon_forms_${manifest.pokemonFormsHash}.json`), 'utf8')) as FormeRow[]
  const plan = planFormesForFormat(formatId, pool.entries, rows, pricing)
  const added = plan.added.map(({ form, cost }) => ({ id: form.id, name: form.name, cost }))
  return {
    pool: { ids: [...pool.ids, ...added.map(a => a.id)], entries: [...pool.entries, ...added] },
    groups: plan.groups,
  }
}
