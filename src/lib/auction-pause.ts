/** Auction row fields behind its clock. `paused_at` and the trigger that fills it come with migration 067. */
export interface PausableLot {
  auction_end: string
  /** Undefined before migration 067, null while the clock runs. */
  paused_at?: string | null
  updated_at?: string | null
}

/**
 * Whether a live lot's clock stands still, and since when (server time; null = not known).
 * The draft row and the auction row reach the browser separately, in either order.
 */
export function lotPause(
  lot: PausableLot | null | undefined,
  draftPaused: boolean,
  turnPausedAt?: unknown,
): { paused: boolean; at: string | null } {
  if (lot?.paused_at) return { paused: true, at: lot.paused_at }
  // Before 067 (no paused_at) a draft pause does not stop the lot: it still ends, and sells, at auction_end.
  if (!lot || !draftPaused || lot.paused_at === undefined) return { paused: false, at: null }
  const at = typeof turnPausedAt === 'string' ? turnPausedAt : null
  // Resumed on the server (067 clears paused_at and moves auction_end) while this draft status is still the old one.
  const resumed = !!at && !!lot.updated_at && Date.parse(lot.updated_at) > Date.parse(at)
  return resumed ? { paused: false, at: null } : { paused: true, at }
}
