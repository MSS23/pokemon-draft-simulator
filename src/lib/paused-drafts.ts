/**
 * In-app nudge for paused drafts (no email/push). Hosts forget to resume, so
 * the dashboard lists the drafts they host that sit in status 'paused'.
 */

export interface PausableDraft {
  id: string
  name: string
  status: string
  host_id: string
  room_code: string | null
  /** No paused_at column exists; updated_at is bumped by the drafts update trigger when the host pauses. */
  updated_at: string
}

export const PAUSED_NUDGE_LIMIT = 3

/** Paused drafts hosted by `userId`, longest-paused first, capped at `limit`. */
export function selectPausedHostedDrafts<T extends PausableDraft>(
  drafts: T[],
  userId: string | null | undefined,
  limit = PAUSED_NUDGE_LIMIT
): { shown: T[]; hiddenCount: number } {
  if (!userId) return { shown: [], hiddenCount: 0 }
  const paused = drafts
    .filter(d => d.status === 'paused' && d.host_id === userId && d.room_code)
    .sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))
  return { shown: paused.slice(0, limit), hiddenCount: Math.max(0, paused.length - limit) }
}

/** "paused for 6 days" / "paused for 3 hours" / "paused just now". */
export function formatPausedFor(since: string, now: number = Date.now()): string {
  const ms = now - Date.parse(since)
  if (!Number.isFinite(ms) || ms < 60_000) return 'paused just now'
  const minutes = Math.floor(ms / 60_000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const [n, unit] = days >= 1 ? [days, 'day'] : hours >= 1 ? [hours, 'hour'] : [minutes, 'minute']
  return `paused for ${n} ${unit}${n === 1 ? '' : 's'}`
}
