/**
 * Saved prices for a built-in draft that has none (server only, service role).
 *
 * /api/draft/create has written them to pokemon_tiers since 2026-10-10. An older draft gets the
 * same rows on its first free agent claim, from the same functions: getServerFormatPool, plus
 * applyServerFormePricing where formes are priced separately (with its species groups when the
 * draft stored none). Only Pokemon in the draft's saved allowlist get one. SQL then prices every
 * claim from those rows, so no price ever comes from a client.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getFormatById } from './formats'
import { formeLocks } from './league-rules/forme-pricing'
import { readLeagueRules } from './league-rules/schema'
import { applyServerFormePricing } from './league-rules/server-formes'
import { mergeDraftSettings } from './league-rules/settings-write'
import { isMissingRpc } from './missing-rpc'
import { getServerFormatPool } from './server-format-pool'
import type { Database } from './supabase'
import { savedAllowlist } from './waiver-rules'

// Not in the generated Database types yet (migration 20261229120000).
type UntypedRpc = (fn: string, args: object) => Promise<{ error: { message: string; code?: string } | null }>

export type DraftPrices = { ready: true } | { ready: false; reason: string }

/** Throws when the prices cannot be read or saved now; `ready: false` means they can never be worked out. */
export async function ensureDraftPrices(db: SupabaseClient<Database>, draftId: string): Promise<DraftPrices> {
  const [draftRead, saved] = await Promise.all([
    db.from('drafts').select('settings, ruleset, custom_format_id').eq('id', draftId).maybeSingle(),
    db.from('pokemon_tiers').select('pokemon_id').eq('draft_id', draftId).limit(1),
  ])
  if (draftRead.error || saved.error) throw new Error((draftRead.error ?? saved.error)!.message)
  const draft = draftRead.data
  if (!draft) return { ready: false, reason: 'the draft was deleted' }
  if (draft.custom_format_id || saved.data?.length) return { ready: true }

  const settings = (draft.settings ?? {}) as { formatId?: string }
  // The free agents page reads the format the same way.
  const formatId = settings.formatId || draft.ruleset
  if (!formatId || !getFormatById(formatId)) return { ready: false, reason: 'this draft has no saved Pokémon prices and its format has no price list' }

  const { formePricing } = readLeagueRules(settings)
  const base = await getServerFormatPool(formatId)
  let entries = base.entries
  // Which formes exclude each other, as the draft stored it at creation; worked out here when it stored none.
  let groups = formePricing.groups
  const stored = Object.keys(groups).length > 0
  if (formePricing.mode === 'separate') {
    const priced = await applyServerFormePricing(formatId, base, formePricing)
    // As the draft room: the stored groups say which formes are in this draft.
    entries = [...base.entries, ...priced.pool.entries.slice(base.entries.length).filter(e => !stored || groups[e.id])]
    if (!stored) groups = priced.groups
  }
  // SQL refuses anything outside the draft's saved pool, so a price for it would only advertise it.
  const allowed = savedAllowlist(settings)
  if (allowed) entries = entries.filter(e => allowed.has(e.id))
  if (!entries.length) return { ready: false, reason: 'the price list of its format has none of the Pokémon this draft allows' }

  const rows = entries.map(e => ({ pokemon_id: e.id, pokemon_name: e.name, cost: e.cost }))
  const newGroups = formePricing.mode === 'separate' && !stored ? groups : null
  // Prices, groups and the locks on drafted Pokemon's other formes in one transaction, under the draft lock.
  const save = await (db.rpc.bind(db) as unknown as UntypedRpc)('system_save_draft_prices', { p_draft_id: draftId, p_prices: rows, p_groups: newGroups })
  if (!save.error) return { ready: true }
  if (!isMissingRpc(save.error)) throw new Error(save.error.message)

  // A database without migration 20261229120000. Groups first: picks_forme_exclusivity then refuses a
  // sibling from here on, so a pick made between these steps cannot break the rule.
  if (newGroups) await mergeDraftSettings(db, draftId, { formePricing: { groups } }, true)
  let locks: Record<string, string> = {}
  if (formePricing.mode === 'separate' && formePricing.exclusive) {
    const picks = await db.from('picks').select('pokemon_id').eq('draft_id', draftId)
    if (picks.error) throw new Error(picks.error.message)
    locks = formeLocks((picks.data ?? []).map(p => p.pokemon_id), groups)
  }
  const { error } = await db.from('pokemon_tiers').upsert(
    rows.map(r => ({ draft_id: draftId, ...r, is_legal: !locks[r.pokemon_id] })),
    { onConflict: 'draft_id,pokemon_id', ignoreDuplicates: true },
  )
  if (error) throw new Error(error.message)
  return { ready: true }
}
