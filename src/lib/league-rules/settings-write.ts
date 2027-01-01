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

type DraftUpdate = Database['public']['Tables']['drafts']['Update']
type SettingsUpdate = Omit<DraftUpdate, 'settings'> & { settings: Settings }

/**
 * The only way to write drafts.settings without the service role, and the fallback with it. `change`
 * gets the settings and status as saved now, never the caller's older copy: other writers (Tera
 * Captains, team sheets, price groups) own keys in the same column. The write counts only if the draft
 * did not change in between (`updated_at`, set by a trigger on every update); otherwise it runs again.
 */
export async function changeDraftSettings(
  db: SupabaseClient<Database>, draftId: string,
  change: (current: Settings, status: string | null) => SettingsUpdate | Promise<SettingsUpdate>,
): Promise<Settings> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await db.from('drafts').select('settings, status, updated_at').eq('id', draftId).maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Draft not found')
    const next = await change(isObject(data.settings) ? data.settings : {}, data.status)
    const { data: saved, error: saveError } = await db.from('drafts')
      .update(next as DraftUpdate).eq('id', draftId).eq('updated_at', data.updated_at as string).select('id')
    if (saveError) throw new Error(saveError.message)
    if (saved?.length) return next.settings
  }
  throw new Error('The draft changed while saving, or you are not its host')
}

/**
 * Merges `patch` into drafts.settings with the service role and returns the new settings.
 * merge_draft_settings (migration 20261227140000) does it in one UPDATE; until that is applied
 * changeDraftSettings does it with a compare-and-set.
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
  return changeDraftSettings(db, draftId, current => ({ settings: mergeSettings(current, patch, deep) }))
}
