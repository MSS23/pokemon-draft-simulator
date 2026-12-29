/** Pure helpers for putting a refetched draft on screen. */

interface PickRow { id: string; pokemon_id: string; pick_order: number }

/**
 * One row per pick, in pick order. A refetch that races an insert, or replays one, must never
 * show a pick or a Pokemon twice; the first row wins. pick_order is only a sort key: two
 * different picks can share one (imported rosters, claims made before migration 066).
 */
export function uniquePicks<T extends PickRow>(picks: readonly T[]): T[] {
  const ids = new Set<string>()
  const mons = new Set<string>()
  return [...picks].sort((a, b) => a.pick_order - b.pick_order).filter(p => {
    if (ids.has(p.id) || mons.has(p.pokemon_id)) return false
    ids.add(p.id)
    mons.add(p.pokemon_id)
    return true
  })
}

export type Presence = 'online' | 'away' | 'unknown'
export interface PresenceEntry { teamId: string; name: string; presence: Presence; isViewer: boolean; onClock: boolean }

/** Who is in the room, in draft order. Without a live channel only the viewer's own state is known. */
export function presenceRows({ teams, participants, onlineUsers, connected, browserOnline, viewerTeamId, currentTeamId }: {
  teams: ReadonlyArray<{ id: string; name: string; draftOrder: number }>
  participants: ReadonlyArray<{ userId: string | null; team_id: string | null }>
  onlineUsers: ReadonlySet<string>
  connected: boolean
  browserOnline: boolean
  viewerTeamId?: string | null
  currentTeamId?: string | null
}): PresenceEntry[] {
  return [...teams].sort((a, b) => a.draftOrder - b.draftOrder).map(team => {
    const isViewer = !!viewerTeamId && team.id === viewerTeamId
    const here = participants.some(p => p.team_id === team.id && !!p.userId && onlineUsers.has(p.userId))
    const presence: Presence = isViewer ? (browserOnline ? 'online' : 'away') : !connected ? 'unknown' : here ? 'online' : 'away'
    return { teamId: team.id, name: team.name, presence, isViewer, onClock: team.id === currentTeamId }
  })
}
