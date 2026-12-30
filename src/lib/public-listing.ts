/** What the public active lists (/watch-drafts, /lobby, /spectate) show. Room pages and history are not filtered. */

import { turnDeadline } from '@/lib/draft-clock'

const DAY_MS = 24 * 60 * 60 * 1000

/** Oldest drafts.updated_at an active list asks for. Wider than isListedActive, which decides. */
export const activeSince = (now: number = Date.now()): string => new Date(now - 7 * DAY_MS).toISOString()

/** Rows an active list reads before it drops idle and test rooms and applies its own limit. */
export const ACTIVE_FETCH_LIMIT = 500

/** Columns isListedActive needs. Never the whole settings object: it holds team sheets. */
export const TURN_COLUMNS = 'turn_started_at, time_limit:settings->timeLimit, quiet_hours:settings->quietHours'

/** Touched in the last 24 hours (as isDraftLive), or a turn is still running: a night pause stretches a 24-hour turn past a day. */
export function isListedActive(
  room: { status: string; updated_at: string; turn_started_at?: string | null; time_limit?: unknown; quiet_hours?: unknown },
  now: number = Date.now(),
): boolean {
  if (now - Date.parse(room.updated_at) < DAY_MS) return true
  if (room.status !== 'active' || !room.turn_started_at) return false
  const deadline = turnDeadline(room.turn_started_at, Number(room.time_limit), room.quiet_hours as Parameters<typeof turnDeadline>[2])
  return !!deadline && deadline.getTime() > now
}

/** Rooms our own QA left behind: "QA test ..." or "... test ... delete me" in the name or description. */
export function isTestRoom(room: { name?: string | null; description?: string | null }): boolean {
  return [room.name, room.description].some((text) =>
    !!text && (/^\s*qa test\b/i.test(text) || (/\b(qa|test)\b/i.test(text) && /\bdelete me\b/i.test(text))))
}

/** "First Last" (two or three words of letters) becomes "First L."; a handle stays as it is. */
function shortenFullName(name: string): string {
  const words = name.trim().split(/\s+/)
  if (words.length < 2 || words.length > 3 || !words.every((w) => /^[\p{L}\p{M}'’.-]+$/u.test(w))) return name
  return `${words[0]} ${[...words[words.length - 1]][0].toUpperCase()}.`
}

/** Default titles carry the host's name ("Ash Ketchum's Draft Season 1"): prefer the username, never a full name. */
export function listedName(name: string, username?: string | null): string {
  const match = /^(.+?)(['’]s Draft\b.*)$/.exec(name)
  return match ? shortenFullName(username?.trim() || match[1]) + match[2] : name
}
