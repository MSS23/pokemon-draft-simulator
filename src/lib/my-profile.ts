import type { Database } from './supabase'
import { supabase } from './supabase'

type Row = Database['public']['Tables']['user_profiles']['Row']
export type ProfileVisibility = 'public' | 'league_only' | 'private'

/** The database has no such function: its migration is not applied yet. */
const notApplied = (error: { code?: string } | null) => error?.code === 'PGRST202' || error?.code === '42883'

/**
 * The signed-in user's own profile with its private columns (is_admin, preferences), which only
 * get_my_profile returns since migration 069. A database without it still answers the table read.
 */
export async function readMyProfile(userId: string): Promise<{ data: Row | null; error: { message: string } | null }> {
  if (!supabase) return { data: null, error: { message: 'Supabase not available' } }
  const mine = await supabase.rpc('get_my_profile').maybeSingle()
  if (!notApplied(mine.error)) return mine as { data: Row | null; error: typeof mine.error }
  return supabase.from('user_profiles').select('*').eq('user_id', userId).maybeSingle()
}

/**
 * Who can see the signed-in user's profile. null = migration 071 is not applied: nothing enforces a
 * choice, the profile is public and the page must not offer one. Throws when it cannot be read.
 */
export async function readProfileVisibility(): Promise<ProfileVisibility | null> {
  if (!supabase) throw new Error('Supabase not available')
  const { data, error } = await supabase.rpc('get_profile_visibility')
  if (notApplied(error)) return null
  if (error) throw error
  return data
}

/** Changes this one setting on the saved row; every other preference stays as it is in the database. */
export async function saveProfileVisibility(visibility: ProfileVisibility): Promise<void> {
  if (!supabase) throw new Error('Supabase not available')
  const { error } = await supabase.rpc('set_profile_visibility', { p_visibility: visibility })
  if (error) throw error
}
