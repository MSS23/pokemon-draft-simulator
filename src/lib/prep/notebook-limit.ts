import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'

/** About 8 records per matchup, so some 250 matchups. At 128 KB each, one account can still hold 256 MB at the very most. */
export const MAX_NOTEBOOKS = 2000

/**
 * Whether the account holds as many prep records and game notes as it may. Asked only before a new one is created;
 * changing an existing one always works.
 * shortcut: creations at the same moment can pass the limit together; a trigger would count exactly.
 */
export async function notebooksFull(db: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const { count } = await db.from('private_game_notes')
    .select('notebook_key', { count: 'exact', head: true })
    .eq('user_id', userId)
    .like('notebook_key', 'prep:%') // the server's own auto-pick records do not count
  return (count ?? 0) >= MAX_NOTEBOOKS
}
