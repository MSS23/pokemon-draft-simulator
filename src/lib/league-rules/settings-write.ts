import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'

type Settings = Record<string, unknown>
const isObject = (v: unknown): v is Settings => !!v && typeof v === 'object' && !Array.isArray(v)

/** Pure: `patch` merged into `settings`; with `deep`, object values merge one level down. null values stay (rule off). */
export function mergeSettings(settings: unknown, patch: Settings, deep = false): Settings {
  const current = isObject(settings) ? settings : {}
  const next: Settings = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    next[key] = deep && isObject(value) && isObject(current[key]) ? { ...current[key], ...value } : value
  }
  return next
}

/**
 * Merges `patch` into drafts.settings with the service role and returns the new settings.
 * merge_draft_settings (migration 20261227140000) does it in one UPDATE; until that is applied
 * this reads, merges and writes (a concurrent write to another key could be lost in between).
 */
export async function mergeDraftSettings(db: SupabaseClient<Database>, draftId: string, patch: Settings, deep = false): Promise<Settings> {
  // shortcut: the RPC is not in the generated Database types yet; regenerate them after applying the migration.
  const rpc = await (db.rpc as unknown as (fn: string, args: object) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>)(
    'merge_draft_settings', { p_draft_id: draftId, p_patch: patch, p_deep: deep },
  )
  if (!rpc.error) {
    if (!isObject(rpc.data)) throw new Error('Draft not found')
    return rpc.data
  }
  if (rpc.error.code !== 'PGRST202' && rpc.error.code !== '42883') throw new Error(rpc.error.message)
  const { data, error } = await db.from('drafts').select('settings').eq('id', draftId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Draft not found')
  const next = mergeSettings(data.settings, patch, deep)
  const update = await db.from('drafts').update({ settings: next as Database['public']['Tables']['drafts']['Update']['settings'] }).eq('id', draftId)
  if (update.error) throw new Error(update.error.message)
  return next
}
