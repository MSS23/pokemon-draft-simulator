import type { Database } from './supabase'
import { supabase } from './supabase'

type Row = Database['public']['Tables']['user_profiles']['Row']

/**
 * The signed-in user's own profile with its private columns (is_admin, preferences), which only
 * get_my_profile returns since migration 069. A database without it still answers the table read.
 */
export async function readMyProfile(userId: string): Promise<{ data: Row | null; error: { message: string } | null }> {
  if (!supabase) return { data: null, error: { message: 'Supabase not available' } }
  const mine = await supabase.rpc('get_my_profile').maybeSingle()
  if (mine.error?.code !== 'PGRST202' && mine.error?.code !== '42883') return mine as { data: Row | null; error: typeof mine.error }
  return supabase.from('user_profiles').select('*').eq('user_id', userId).maybeSingle()
}
