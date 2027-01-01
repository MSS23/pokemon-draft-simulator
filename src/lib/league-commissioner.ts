/**
 * Who runs a league: the user settings.commissionerId names, else the draft host. The TypeScript
 * twin of the SQL is_league_commissioner (migration 066), where an empty id also counts as none.
 */
export function leagueCommissionerId(settings: unknown, hostId: string | null | undefined): string | null {
  const named = settings && typeof settings === 'object' ? (settings as { commissionerId?: unknown }).commissionerId : null
  return (typeof named === 'string' && named) || hostId || null
}
