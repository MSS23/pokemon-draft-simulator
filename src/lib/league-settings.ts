import type { ExtendedLeagueSettings } from '@/types'

/**
 * `leagues.settings` as stored -> with the defaults every page uses. The raw settings are spread FIRST so
 * keys not listed here (playoff, tournament, announcements, waiver config, roomCode, ...) survive
 * read-modify-write saves.
 */
export function withSettingDefaults(stored: unknown): ExtendedLeagueSettings {
  const s = stored as Partial<ExtendedLeagueSettings> | null
  return {
    ...(s ?? {}),
    matchFormat: s?.matchFormat ?? 'best_of_3',
    pointsPerWin: s?.pointsPerWin ?? 3,
    pointsPerDraw: s?.pointsPerDraw ?? 1,
    commissionerId: s?.commissionerId ?? undefined,
    freeAgentPicksAllowed: s?.freeAgentPicksAllowed ?? 3,
    enableTrades: s?.enableTrades ?? true,
    tradeDeadlineWeek: s?.tradeDeadlineWeek ?? undefined,
    weeklyTradeDeadline: s?.weeklyTradeDeadline ?? true,
    adminOverrideTradeDeadline: s?.adminOverrideTradeDeadline ?? false,
    requireCommissionerApproval: s?.requireCommissionerApproval ?? false,
  }
}
