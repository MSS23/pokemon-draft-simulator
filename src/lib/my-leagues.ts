import { supabase } from '@/lib/supabase'

/** The parts of a league row and its open matches that decide the sidebar's status line. */
export interface LeagueActivity {
  league: { id: string; name: string; status: string; league_type: string | null; current_week: number | null; total_weeks: number | null }
  teamId: string
  /** My matches that are not finished. */
  open: { week_number: number; home_team_id: string; away_team_id: string; status: string; scheduled_date: string | null; notes: string | null }[]
  /** Trade offers waiting for my answer. */
  offers: number
}

export interface MyLeague { id: string; name: string; href: string; line: string; needsAction: boolean }

/** The other coach has sent a result and I have not. */
function waitsForMyResult(match: LeagueActivity['open'][number], teamId: string): boolean {
  try {
    const { submissions } = Object(JSON.parse(match.notes ?? 'null')) as { submissions?: { home?: unknown; away?: unknown } }
    const [mine, theirs] = match.home_team_id === teamId ? [submissions?.home, submissions?.away] : [submissions?.away, submissions?.home]
    return !!theirs && !mine
  } catch { return false }
}

/** One league as one sidebar entry: what is next, and whether it waits for me. */
export function leagueEntry({ league, teamId, open, offers }: LeagueActivity, now = Date.now()): MyLeague {
  const base = { id: league.id, name: league.name }
  if (league.league_type === 'knockout') return { ...base, href: `/tournament/${league.id}`, line: 'Knockout tournament', needsAction: false }
  const entry = (line: string, needsAction = false, path = '') => ({ ...base, href: `/league/${league.id}${path}`, line, needsAction })
  const week = league.current_week ?? 1
  const mine = [...open].sort((a, b) => a.week_number - b.week_number)

  if (offers) return entry(offers === 1 ? 'Trade offer to answer' : `${offers} trade offers to answer`, true, '/trades')
  const result = mine.find(m => waitsForMyResult(m, teamId))
  if (result) return entry(`Week ${result.week_number} · Confirm the result`, true)
  if (league.status !== 'active') return entry('Season not started')
  const started = mine.find(m => {
    const start = Date.parse(m.scheduled_date ?? '')
    // Midnight UTC only marks the week (see FixtureClock), so it is no agreed time that can pass.
    return m.status === 'in_progress' || (start < now && start % 86_400_000 !== 0)
  })
  if (started) return entry(`Week ${started.week_number} · Report your result`, true)
  const older = mine.find(m => m.week_number < week)
  if (older) return entry(`Week ${older.week_number} · Match still open`, true)
  if (mine.some(m => m.week_number === week)) return entry(`Week ${week} · Prep your match`)
  return entry(league.total_weeks ? `Week ${week} of ${league.total_weeks}` : `Week ${week}`)
}

/** My running leagues, those waiting for me first. A failed side query only makes the status line less specific. */
export async function fetchMyLeagues(userId: string): Promise<MyLeague[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('league_teams')
    .select('team_id, teams!inner(owner_id), leagues!inner(id, name, status, league_type, current_week, total_weeks)')
    .eq('teams.owner_id', userId) as unknown as { data: { team_id: string; leagues: LeagueActivity['league'] }[] | null; error: unknown }
  if (error) throw error
  const rows = [...new Map((data ?? [])
    .filter(row => ['active', 'upcoming', 'scheduled'].includes(row.leagues.status))
    .map(row => [row.leagues.id, row])).values()]
  if (!rows.length) return []

  const teamIds = rows.map(row => row.team_id)
  const list = teamIds.join(',')
  const [matches, trades] = await Promise.all([
    // By team, not by league: a cross-conference match is stored under the other conference.
    supabase.from('matches').select('week_number, home_team_id, away_team_id, status, scheduled_date, notes')
      .in('status', ['scheduled', 'in_progress']).or(`home_team_id.in.(${list}),away_team_id.in.(${list})`),
    supabase.from('trades' as never).select('team_b_id').in('team_b_id', teamIds).eq('status', 'proposed') as unknown as
      PromiseLike<{ data: { team_b_id: string }[] | null }>,
  ])
  return rows
    .map(row => leagueEntry({
      league: row.leagues,
      teamId: row.team_id,
      open: (matches.data ?? []).filter(m => m.home_team_id === row.team_id || m.away_team_id === row.team_id),
      offers: (trades.data ?? []).filter(t => t.team_b_id === row.team_id).length,
    }))
    .sort((a, b) => Number(b.needsAction) - Number(a.needsAction))
}

/** Trade offers waiting for this team's answer: the badge on the league's Moves tab. */
export async function countTradeOffers(leagueId: string, teamId: string): Promise<number> {
  if (!supabase) return 0
  const { data, error } = await supabase.from('trades' as never).select('id').eq('league_id', leagueId).eq('team_b_id', teamId).eq('status', 'proposed')
  if (error) throw error
  return data?.length ?? 0
}
