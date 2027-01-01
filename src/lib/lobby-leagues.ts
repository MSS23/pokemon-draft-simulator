import { isTestRoom, listedName } from './public-listing'
import { supabase } from './supabase'

/** The lobby polls this list, so count teams without downloading their rosters. Apart from LeagueService, which the lobby needs for nothing else. */
export async function getLobbyLeagues() {
  if (!supabase) throw new Error('Supabase not configured')

  const { data, error } = await supabase.from('leagues')
    .select('id, name, status, current_week, drafts!inner(is_public), league_teams(count)')
    .eq('drafts.is_public', true)
    .is('drafts.deleted_at', null)
    .in('status', ['active', 'scheduled'])
    .order('updated_at', { ascending: false })
    .limit(30)
  if (error) throw new Error('Failed to fetch public leagues')

  return (data ?? []).filter(row => !isTestRoom(row)).map(row => ({
    id: row.id,
    name: listedName(row.name),
    status: row.status,
    currentWeek: row.current_week,
    teamCount: (row.league_teams as unknown as { count: number }[])[0]?.count ?? 0,
  }))
}
