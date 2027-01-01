/**
 * Public player career data: profile basics, aggregate record, titles won,
 * and season-by-season history (finish + drafted roster).
 *
 * The player's profile visibility (migration 071) is enforced by RLS: for anyone it
 * hides the player from, user_profiles and user_league_history return no rows,
 * the same as for a player who does not exist. Used by /profile and /player/[userId].
 */

import { supabase } from './supabase'

export interface PlayerSeason {
  leagueId: string
  leagueName: string
  leagueStatus: string
  endDate: string | null
  teamId: string
  teamName: string
  finalPlacement: number | null
  currentRank: number
  totalTeams: number
  wins: number
  losses: number
  draws: number
  pointsFor: number
  pointsAgainst: number
  isTitle: boolean
  picks: { id: string; pokemonId: string; pokemonName: string }[]
}

export interface PlayerCareer {
  profile: {
    userId: string
    displayName: string
    username: string | null
    avatarUrl: string | null
    bio: string | null
    nationality: string | null
    favoritePokemon: string | null
  } | null
  record: { wins: number; losses: number; draws: number }
  titles: number
  leaguesPlayed: number
  seasons: PlayerSeason[]
}

/**
 * A title = finishing 1st: explicit final placement, or rank 1 in a league that
 * has completed without recording placements. Leading a running league is not one.
 * /profile and /history both count titles with this.
 */
export function isLeagueTitle(r: { final_placement: number | null; current_rank: number | null; league_status: string }): boolean {
  return r.final_placement === 1 ||
    (r.league_status === 'completed' && r.final_placement == null && r.current_rank === 1)
}

interface HistoryRow {
  league_id: string
  league_name: string
  league_status: string
  end_date: string | null
  team_id: string
  team_name: string
  final_placement: number | null
  current_rank: number
  total_teams: number
  wins: number
  losses: number
  draws: number
  points_for: number
  points_against: number
}

export class PlayerProfileService {
  /**
   * `publicOnly` is for anyone but the player: only seasons whose draft is public are asked for,
   * so a private league never reaches the visitor's browser, not even in the totals.
   */
  static async getCareer(userId: string, { publicOnly = false } = {}): Promise<PlayerCareer> {
    if (!supabase) throw new Error('Supabase not configured')

    let publicDrafts: string[] | null = null
    if (publicOnly) {
      const { data, error } = await supabase
        .from('teams')
        .select('draft_id, drafts!inner(is_public)')
        .eq('owner_id', userId)
        .eq('drafts.is_public', true)
      if (error) throw new Error('Could not load this player right now. Please try again.')
      publicDrafts = (data ?? []).map(t => t.draft_id)
    }

    let history = supabase
      .from('user_league_history')
      .select('league_id, league_name, league_status, end_date, team_id, team_name, final_placement, current_rank, total_teams, wins, losses, draws, points_for, points_against')
      .eq('user_id', userId)
    if (publicDrafts) history = history.in('draft_id', publicDrafts)

    const [profileRes, historyRes] = await Promise.all([
      supabase
        .from('user_profiles')
        .select('user_id, display_name, username, avatar_url, bio, nationality, favorite_pokemon')
        .eq('user_id', userId)
        .maybeSingle(),
      history.order('end_date', { ascending: false, nullsFirst: false }).limit(50),
    ])

    // A failed read is not "no such player" and not an empty record.
    if (profileRes.error || historyRes.error) throw new Error('Could not load this player right now. Please try again.')
    const profileRow = profileRes.data

    const rows = ((historyRes.data ?? []) as unknown as HistoryRow[])

    // Rosters for every season team in one query
    const teamIds = rows.map(r => r.team_id)
    const picksByTeam = new Map<string, PlayerSeason['picks']>()
    if (teamIds.length > 0) {
      const { data: picks } = await supabase
        .from('picks')
        .select('id, team_id, pokemon_id, pokemon_name')
        .in('team_id', teamIds)
        .order('pick_order', { ascending: true })
      for (const p of picks ?? []) {
        const arr = picksByTeam.get(p.team_id) ?? []
        arr.push({ id: p.id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name })
        picksByTeam.set(p.team_id, arr)
      }
    }

    const seasons: PlayerSeason[] = rows.map(r => ({
      leagueId: r.league_id,
      leagueName: r.league_name,
      leagueStatus: r.league_status,
      endDate: r.end_date,
      teamId: r.team_id,
      teamName: r.team_name,
      finalPlacement: r.final_placement,
      currentRank: r.current_rank,
      totalTeams: Number(r.total_teams) || 0,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      pointsFor: r.points_for,
      pointsAgainst: r.points_against,
      isTitle: isLeagueTitle(r),
      picks: picksByTeam.get(r.team_id) ?? [],
    }))

    return {
      profile: profileRow ? {
        userId: profileRow.user_id,
        displayName: profileRow.display_name || profileRow.username || 'Trainer',
        username: profileRow.username,
        avatarUrl: profileRow.avatar_url,
        bio: profileRow.bio,
        nationality: profileRow.nationality,
        favoritePokemon: profileRow.favorite_pokemon,
      } : null,
      record: {
        wins: rows.reduce((s, x) => s + x.wins, 0),
        losses: rows.reduce((s, x) => s + x.losses, 0),
        draws: rows.reduce((s, x) => s + x.draws, 0),
      },
      titles: rows.filter(isLeagueTitle).length,
      leaguesPlayed: rows.length,
      seasons,
    }
  }

  /** owner_id → nationality for a set of users (for flag badges on standings). A player whose profile is hidden from the viewer has no flag. */
  static async getNationalities(userIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    if (!supabase || userIds.length === 0) return map
    const { data } = await supabase
      .from('user_profiles')
      .select('user_id, nationality')
      .in('user_id', userIds)
      .not('nationality', 'is', null)
    for (const row of (data ?? []) as { user_id: string; nationality: string | null }[]) {
      if (row.nationality) map.set(row.user_id, row.nationality)
    }
    return map
  }
}
