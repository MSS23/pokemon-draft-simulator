/**
 * Separate Mega / forme pricing for built-in pools. `shared` (default) keeps the species-only
 * pool, where a species brings its formes. `separate` adds the formes of pool species as their
 * own entries, priced by the commissioner (else by the format), and with `exclusive` one forme
 * per species may be drafted. Pure; the create route (pokemon_tiers + allowedPokemonIds) and the
 * draft room pool run the same plan, and migration 20261227140000 enforces exclusivity.
 */
import { createFormatRulesEngine } from '@/domain/rules'
import { getPrepRules } from '@/lib/prep/format-rules'
import type { Pokemon } from '@/types'
import type { FormePricing } from './schema'

export interface FormeEntry {
  /** Draft id: the PokeAPI id (> 10000). */
  id: string
  /** Catalogue slug, "charizard-mega-x". */
  name: string
  /** Base species slug, "charizard". */
  baseName: string
  isMega: boolean
}

/** Forms that only exist during a battle: never a separate pick. */
export const BATTLE_ONLY_FORMES: ReadonlySet<string> = new Set([
  'aegislash-blade', 'castform-sunny', 'castform-rainy', 'castform-snowy', 'darmanitan-zen', 'darmanitan-galar-zen',
  'meloetta-pirouette', 'greninja-ash', 'zygarde-complete', 'wishiwashi-school', 'minior-red', 'mimikyu-busted',
  'necrozma-ultra', 'cramorant-gulping', 'cramorant-gorging', 'eiscue-noice', 'morpeko-hangry', 'palafin-hero',
  'terapagos-terastal', 'terapagos-stellar',
])

/** A forms-catalogue row (pokemon_forms_<hash>.json) as a FormeEntry. */
export const toFormeEntry = (form: { pokeapiId: number; name: string; baseName: string; flags?: { isMega?: boolean } }): FormeEntry => ({
  id: String(form.pokeapiId),
  name: form.name,
  baseName: form.baseName,
  isMega: !!form.flags?.isMega || form.name.endsWith('-primal'),
})

export interface FormePlan<F extends FormeEntry> {
  /** Formes to add to the pool, with their price. */
  added: Array<{ form: F; cost: number }>
  /** Draft id -> species slug, for species with an added forme and those formes. */
  groups: Record<string, string>
}

/**
 * Which formes join the pool and what each costs. `megas`: the format has Mega Evolution
 * (getPrepRules(formatId).megas); without it Megas are left out.
 */
export function planFormePool<F extends FormeEntry>(
  pool: ReadonlyArray<{ id: string; name: string }>,
  forms: readonly F[],
  pricing: Pick<FormePricing, 'mode' | 'prices'>,
  opts: { megas: boolean; defaultCost: (form: F) => number },
): FormePlan<F> {
  if (pricing.mode !== 'separate') return { added: [], groups: {} }
  const speciesId = new Map(pool.map(p => [p.name.toLowerCase(), p.id]))
  const inPool = new Set(pool.map(p => p.id))
  const added: FormePlan<F>['added'] = []
  const groups: Record<string, string> = {}
  for (const form of forms) {
    const base = speciesId.get(form.baseName)
    if (base === undefined || inPool.has(form.id) || BATTLE_ONLY_FORMES.has(form.name) || (form.isMega && !opts.megas)) continue
    const price = pricing.prices[form.name]
    added.push({ form, cost: Number.isInteger(price) ? price : opts.defaultCost(form) })
    groups[base] = form.baseName
    groups[form.id] = form.baseName
  }
  return { added, groups }
}

/** Undrafted ids that exclusivity takes out of the pool -> the drafted id of the same species. */
export function formeLocks(draftedIds: readonly string[], groups: Readonly<Record<string, string>>): Record<string, string> {
  const takenBy = new Map<string, string>()
  for (const id of draftedIds) if (groups[id]) takenBy.set(groups[id], id)
  const drafted = new Set(draftedIds)
  const locks: Record<string, string> = {}
  for (const [id, species] of Object.entries(groups)) {
    const by = takenBy.get(species)
    if (by && !drafted.has(id)) locks[id] = by
  }
  return locks
}

/** A pokemon_forms_<hash>.json row: what the plan and the format's price need. */
export interface FormeRow {
  pokeapiId: number
  name: string
  baseName: string
  stats: Pokemon['stats']
  flags?: { isMega?: boolean }
}

/**
 * planFormePool for a built-in format: Megas only where the format has Mega Evolution, and a
 * forme without a commissioner price costs what the format's rules price it at. The server
 * (create route) and the draft room call this with the same catalogue, so prices agree.
 */
export function planFormesForFormat<R extends FormeRow>(
  formatId: string,
  pool: ReadonlyArray<{ id: string; name: string }>,
  rows: readonly R[],
  pricing: Pick<FormePricing, 'mode' | 'prices'>,
): FormePlan<FormeEntry & { row: R }> {
  if (pricing.mode !== 'separate') return { added: [], groups: {} }
  const engine = createFormatRulesEngine(formatId)
  return planFormePool(pool, rows.map(row => ({ ...toFormeEntry(row), row })), pricing, {
    megas: getPrepRules(formatId).megas,
    defaultCost: ({ id, name, row }) => engine.getCost({ id, name, stats: row.stats } as Pokemon),
  })
}
