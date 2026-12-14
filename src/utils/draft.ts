import { Draft, Team } from '@/types'

export const generateSnakeDraftOrder = (teams: Team[], rounds: number): number[] => {
  const order: number[] = []
  const teamCount = teams.length

  for (let round = 0; round < rounds; round++) {
    if (round % 2 === 0) {
      // Normal order (1, 2, 3, 4...)
      for (let i = 1; i <= teamCount; i++) {
        order.push(i)
      }
    } else {
      // Reverse order (4, 3, 2, 1...)
      for (let i = teamCount; i >= 1; i--) {
        order.push(i)
      }
    }
  }

  return order
}

export const getCurrentPick = (draftOrder: number[], currentTurn: number): {
  round: number
  pick: number
  teamOrder: number
} => {
  const teamCount = Math.max(...draftOrder)
  const round = Math.floor((currentTurn - 1) / teamCount) + 1
  const pick = currentTurn
  const teamOrder = draftOrder[currentTurn - 1]

  return { round, pick, teamOrder }
}

/**
 * Snake draft_order (1-based) on the clock for a 1-based turn. Unbounded by
 * rounds: the server keeps an active draft going past teams x picks while a
 * team that lost a turn can still pick (get_current_team_id is modulo too).
 */
export const snakeOrderForTurn = (turn: number, teamCount: number): number | null => {
  if (!Number.isInteger(turn) || turn < 1 || teamCount < 1) return null
  const round = Math.floor((turn - 1) / teamCount)
  const pos = (turn - 1) % teamCount
  return round % 2 === 1 ? teamCount - pos : pos + 1
}

/**
 * Team on the clock for a 1-based turn, exactly as get_current_team_id: the
 * snake order, except that in a wishlist_then_skip draft (makeupQueue given,
 * even empty) turns after the regular teams x maxPicks belong to the make-up
 * queue (team ids of skipped picks, in skip order; fetchMakeupQueue in
 * src/lib/draft-picks-service.ts). Null when the queue is used up.
 */
export const teamIdForTurn = ({ turn, teams, maxPicks, makeupQueue }: {
  turn: number
  teams: Array<{ id: string; draftOrder: number }>
  maxPicks: number
  makeupQueue?: string[] | null
}): string | null => {
  const regular = teams.length * maxPicks
  if (makeupQueue && turn > regular) return makeupQueue[turn - regular - 1] ?? null
  const order = snakeOrderForTurn(turn, teams.length)
  return teams.find(t => t.draftOrder === order)?.id ?? null
}

/**
 * Team that nominates on `turn` (1-indexed) of an auction draft: plain rotation
 * in draft order, never snake. Same rule as nominate_auction / auction_advance_after_lot
 * (completed lots and skips % teams, which moves in step with current_turn).
 */
export const auctionNominatorTeamId = (turn: number, teams: Array<{ id: string; draftOrder: number }>): string | null =>
  [...teams].sort((a, b) => a.draftOrder - b.draftOrder)[(Math.max(turn, 1) - 1) % (teams.length || 1)]?.id ?? null

/** True when `turn` is a make-up turn (after the regular rounds) of a wishlist_then_skip draft. */
export const isMakeupTurn = (turn: number, teamCount: number, maxPicks: number, timeoutAction?: string | null): boolean =>
  timeoutAction === 'wishlist_then_skip' && turn > teamCount * maxPicks

/**
 * Next snake turns that will actually be played: teams with no roster slot
 * left are skipped (the server skips them too), and the list ends when every
 * roster is full. The team on the clock is counted as making its pick now.
 * Pass `makeupQueue` for wishlist_then_skip drafts so turns after the regular
 * rounds follow the make-up queue (see teamIdForTurn).
 */
export const upcomingSnakeTurns = <T extends { id: string; draftOrder: number; picks: unknown[] }>(
  teams: T[],
  currentTurn: number,
  currentTeamId: string,
  maxPicks: number,
  count: number,
  makeupQueue?: string[] | null
): Array<{ team: T; pick: number }> => {
  const remaining = new Map(teams.map(t => [t.id, Math.max(0, maxPicks - t.picks.length)]))
  if (remaining.has(currentTeamId)) remaining.set(currentTeamId, Math.max(0, remaining.get(currentTeamId)! - 1))
  const out: Array<{ team: T; pick: number }> = []
  const bound = currentTurn + 2 * teams.length * Math.max(count, 1) + (makeupQueue?.length ?? 0)
  // Any 2 x teams consecutive snake turns visit every team, so this bound is safe.
  for (let turn = currentTurn + 1; out.length < count && turn <= bound; turn++) {
    if (![...remaining.values()].some(n => n > 0)) break
    if (makeupQueue && turn > teams.length * maxPicks && turn - teams.length * maxPicks > makeupQueue.length) break
    const teamId = teamIdForTurn({ turn, teams, maxPicks, makeupQueue })
    const team = teams.find(t => t.id === teamId)
    if (!team || !remaining.get(team.id)) continue
    remaining.set(team.id, remaining.get(team.id)! - 1)
    out.push({ team, pick: turn })
  }
  return out
}

export const getNextTeamTurn = (
  draftOrder: number[],
  currentTurn: number
): number | null => {
  return snakeOrderForTurn(currentTurn + 1, draftOrder.length ? Math.max(...draftOrder) : 0)
}

export const isDraftComplete = (
  draft: Draft,
  teams: Team[],
  _draftOrder: number[]
): boolean => {
  if (draft.format === 'snake') {
    // The server completes a snake draft when no team can pick, not by turn count.
    return draft.status === 'completed'
  }

  if (draft.format === 'auction') {
    // Check if all teams have spent their budget or reached max picks
    const maxPicks = draft.settings.maxPokemonPerTeam || 10
    return teams.every(team =>
      team.budgetRemaining === 0 || team.picks.length >= maxPicks
    )
  }

  return false
}

export const canTeamAffordPokemon = (team: Team, cost: number): boolean => {
  return team.budgetRemaining >= cost
}

export const getTeamByOrder = (teams: Team[], order: number): Team | null => {
  return teams.find(team => team.draftOrder === order) || null
}

export const formatTimeRemaining = (seconds: number): string => {
  // Multi-hour pick timers read h:mm:ss instead of "240:00".
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)
    return `${hours}:${mins.toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
  }
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export const generateDraftId = (): string => {
  return Math.random().toString(36).substring(2, 8).toUpperCase()
}

export const createShareableLink = (draftId: string): string => {
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/draft/${draftId}`
  }
  return `/draft/${draftId}`
}

export const validateTeamName = (name: string): string | null => {
  if (!name.trim()) return 'Team name is required'
  if (name.length < 2) return 'Team name must be at least 2 characters'
  if (name.length > 30) return 'Team name must be less than 30 characters'
  if (!/^[a-zA-Z0-9\s-_]+$/.test(name)) {
    return 'Team name can only contain letters, numbers, spaces, hyphens, and underscores'
  }
  return null
}

export const validateDraftName = (name: string): string | null => {
  if (!name.trim()) return 'Draft name is required'
  if (name.length < 3) return 'Draft name must be at least 3 characters'
  if (name.length > 50) return 'Draft name must be less than 50 characters'
  return null
}

export const getAuctionTimeRemaining = (endTime: string): number => {
  const end = new Date(endTime).getTime()
  const now = Date.now()
  return Math.max(0, Math.floor((end - now) / 1000))
}

export const calculateTeamValue = (team: Team): number => {
  return team.picks.reduce((total, pick) => total + pick.cost, 0)
}

export const getTeamStats = (team: Team) => {
  return {
    totalSpent: calculateTeamValue(team),
    remainingBudget: team.budgetRemaining,
    pokemonCount: team.picks.length,
    averageCost: team.picks.length > 0
      ? Math.round(calculateTeamValue(team) / team.picks.length)
      : 0
  }
}

export const getRoundInfo = (currentTurn: number, teamCount: number) => {
  const round = Math.floor((currentTurn - 1) / teamCount) + 1
  const pickInRound = ((currentTurn - 1) % teamCount) + 1
  const isReverseRound = round % 2 === 0

  return {
    round,
    pickInRound,
    isReverseRound,
    totalPicks: currentTurn
  }
}
export type PokemonPickAction = 'draft' | 'nominate' | 'details'

/**
 * What a Pokémon card click (or the details modal's primary button) does in
 * the draft room. Auction nominators select the card for AuctionNomination;
 * everyone else who cannot act gets the read-only details view.
 */
export function resolvePokemonPickAction({
  status,
  isAuctionDraft,
  isSpectator,
  hasTeam,
  isUserTurn,
  canNominate,
}: {
  status?: string
  isAuctionDraft: boolean
  isSpectator: boolean
  hasTeam: boolean
  isUserTurn: boolean
  canNominate: boolean
}): PokemonPickAction {
  if (status !== 'drafting' || isSpectator || !hasTeam) return 'details'
  if (isAuctionDraft) return canNominate ? 'nominate' : 'details'
  return isUserTurn ? 'draft' : 'details'
}

/**
 * Host Undo button gate. undoLastPick() refuses unless settings.allowUndos is
 * on, so showing the button without it only produced an error toast.
 */
export function canUndoLastPick(allowUndos: boolean | undefined, teams: Array<{ picks: unknown[] }>): boolean {
  return !!allowUndos && teams.some(team => team.picks.length > 0)
}

/** A public draft is shown as "Live" only while active with activity (any drafts row update) in the last 24 hours. */
export const isDraftLive = (status: string, lastActivityAt?: string | null, now: number = Date.now()): boolean =>
  status === 'active' && !!lastActivityAt && now - new Date(lastActivityAt).getTime() < 24 * 60 * 60 * 1000

/** Header badge text for the draft room's UI status. */
export function draftStatusBadgeLabel(status?: string): string {
  if (status === 'waiting') return 'Waiting'
  if (status === 'drafting') return 'Live'
  if (status === 'paused') return 'Paused'
  return 'Done'
}

/**
 * A knockout tournament keeps a placeholder draft (settings.tournamentOnly) that
 * nobody drafts in. Draft lists leave it out: it showed as a finished snake
 * draft with 0 picks. The tournament itself is listed with the leagues.
 */
export function isTournamentPlaceholder(settings: unknown): boolean {
  return !!settings && typeof settings === 'object' && (settings as { tournamentOnly?: unknown }).tournamentOnly === true
}
