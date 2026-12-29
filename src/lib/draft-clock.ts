/**
 * Draft pick clock: time limits, night pause (quiet hours) and the skip penalty.
 *
 * Pure (no I/O). Shared by the server tick (src/lib/draft-tick.ts), which
 * decides when a turn has timed out, and the client countdown
 * (src/hooks/useDraftTimers.ts), so both agree on the deadline.
 *
 * Quiet hours are a daily local-time window in an IANA time zone, e.g.
 * { start: '00:00', end: '08:00', timeZone: 'Europe/London' }. Time inside a
 * window does not count against the pick clock. Windows may cross midnight
 * (start > end, e.g. 22:00-07:00). Local times are converted with Intl, so DST
 * changes shorten or lengthen that night's window like a wall clock would.
 */

export interface QuietHours {
  /** Local start time, 'HH:MM' (24 h). */
  start: string
  /** Local end time, 'HH:MM' (24 h). end <= start means the window crosses midnight. */
  end: string
  /** IANA zone, e.g. 'Europe/London'. */
  timeZone: string
}

export type TimeoutAction = 'autopick' | 'wishlist_then_skip'

/** Pick timer choices offered on create-draft (seconds). 0 = no limit. */
export const PICK_TIMER_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 60, label: '1 minute' },
  { value: 120, label: '2 minutes' },
  { value: 300, label: '5 minutes' },
  { value: 600, label: '10 minutes' },
  { value: 1800, label: '30 minutes' },
  { value: 3600, label: '1 hour' },
  { value: 7200, label: '2 hours' },
  { value: 10800, label: '3 hours' },
  { value: 14400, label: '4 hours' },
  { value: 21600, label: '6 hours' },
  { value: 28800, label: '8 hours' },
  { value: 43200, label: '12 hours' },
  { value: 86400, label: '24 hours' },
]

/** Bidding time of one auction lot. nominate_pokemon accepts 10 to 600 seconds. */
export const BID_TIMER_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 30, label: '30 seconds' },
  { value: 45, label: '45 seconds' },
  { value: 60, label: '1 minute' },
  { value: 90, label: '90 seconds' },
  { value: 120, label: '2 minutes' },
]
export const DEFAULT_BID_SECONDS = 60

/** The nomination form's starting duration for a draft's timeLimit; a limit no lot can use gives the default. */
export const bidSeconds = (timeLimit: number | undefined): number =>
  BID_TIMER_PRESETS.find(p => p.value === timeLimit)?.value ?? DEFAULT_BID_SECONDS

/** Longest pick timer / skip penalty accepted by the create route (24 h). */
export const MAX_PICK_SECONDS = 86400
export const MIN_PICK_SECONDS = 15

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** Validated quiet hours, or null (missing, malformed, or an empty start == end window). */
export function normalizeQuietHours(value: unknown): QuietHours | null {
  if (!value || typeof value !== 'object') return null
  const { start, end, timeZone } = value as Record<string, unknown>
  if (typeof start !== 'string' || typeof end !== 'string' || !HHMM.test(start) || !HHMM.test(end)) return null
  if (start === end || !isValidTimeZone(timeZone)) return null
  return { start, end, timeZone }
}

export interface DraftClockSettings {
  /** Seconds per pick; 0 = no limit. */
  timeLimit: number
  quietHours: QuietHours | null
  /** Limit for a team whose previous turn was skipped; 0 = no penalty. */
  skipPenaltySeconds: number
  timeoutAction: TimeoutAction
}

const positiveInt = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** Clock-related fields of drafts.settings, with today's defaults when absent. */
export function parseDraftClockSettings(settings: unknown): DraftClockSettings {
  const s = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>
  return {
    timeLimit: positiveInt(s.timeLimit),
    quietHours: normalizeQuietHours(s.quietHours),
    skipPenaltySeconds: positiveInt(s.skipPenaltySeconds),
    timeoutAction: s.timeoutAction === 'wishlist_then_skip' ? 'wishlist_then_skip' : 'autopick',
  }
}

/**
 * Limit for the turn on the clock: the skip penalty when the team's previous
 * turn was skipped (teams.timeout_penalty_pending) and a penalty is set, else
 * the normal limit. No limit stays no limit.
 */
export function turnTimeLimit(clock: Pick<DraftClockSettings, 'timeLimit' | 'skipPenaltySeconds'>, penaltyPending: boolean): number {
  if (clock.timeLimit <= 0) return 0
  return penaltyPending && clock.skipPenaltySeconds > 0 ? clock.skipPenaltySeconds : clock.timeLimit
}

// ---------------------------------------------------------------------------
// Time zone helpers (Intl only)
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000
const fmtCache = new Map<string, Intl.DateTimeFormat>()

function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = fmtCache.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    fmtCache.set(timeZone, fmt)
  }
  return fmt
}

interface ZoneParts { y: number; m: number; d: number; h: number; mi: number; s: number }

function zoneParts(ms: number, timeZone: string): ZoneParts {
  const out: Record<string, number> = {}
  for (const part of zoneFormatter(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') out[part.type] = Number(part.value)
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second }
}

/** Zone offset (local - UTC) in ms at instant `ms`. */
function zoneOffset(ms: number, timeZone: string): number {
  const p = zoneParts(ms, timeZone)
  const wholeSecond = ms - (((ms % 1000) + 1000) % 1000)
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - wholeSecond
}

/**
 * UTC instant of a local wall time, disambiguated like Temporal's
 * 'compatible' mode:
 *   - gap (time skipped by a spring-forward jump, e.g. London 01:30 on
 *     2026-03-29): resolves AFTER the jump, shifted forward by the gap
 *     (01:30 -> 02:30 BST = 01:30Z);
 *   - overlap (time repeated by a fall-back, e.g. London 01:30 on 2026-10-25):
 *     resolves to the FIRST occurrence (01:30 BST = 00:30Z).
 * Offsets a day either side bracket the transition: `wall` is up to 14 h from the instant it names
 * (12 h was too near for Auckland), and no zone changes twice in two days.
 */
export function localToUtc(y: number, m: number, d: number, h: number, mi: number, timeZone: string): number {
  const wall = Date.UTC(y, m - 1, d, h, mi)
  const before = zoneOffset(wall - DAY_MS, timeZone)
  const after = zoneOffset(wall + DAY_MS, timeZone)
  const valid = [wall - before, wall - after].filter((t) => wall - zoneOffset(t, timeZone) === t)
  if (valid.length > 0) return Math.min(...valid) // overlap: first occurrence
  return wall - before // gap: forward by the jump, i.e. after it
}

const hm = (v: string) => v.split(':').map(Number) as [number, number]

/** Quiet window that starts on the local calendar day `dayUtc` (a Date.UTC(y, m, d) cursor). */
function windowForDay(dayUtc: number, q: QuietHours): [number, number] {
  const [sh, sm] = hm(q.start)
  const [eh, em] = hm(q.end)
  const day = new Date(dayUtc)
  const endDay = new Date(dayUtc + (q.end <= q.start ? DAY_MS : 0))
  const start = localToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), sh, sm, q.timeZone)
  const end = localToUtc(endDay.getUTCFullYear(), endDay.getUTCMonth() + 1, endDay.getUTCDate(), eh, em, q.timeZone)
  return [start, Math.max(start, end)]
}

/** Date.UTC cursor for the local calendar day containing `ms`. */
function localDayCursor(ms: number, timeZone: string): number {
  const p = zoneParts(ms, timeZone)
  return Date.UTC(p.y, p.m - 1, p.d)
}

// A 24 h clock with a 23:59 nightly pause needs 1440 days; never loop beyond that.
const MAX_DAYS = 4000

const toMs = (v: string | number | Date): number => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(v).getTime())

/**
 * Seconds of the turn that count against the clock: wall time from
 * turnStartedAt to now minus every quiet window inside it. Never negative.
 */
export function effectiveElapsedSeconds(
  turnStartedAt: string | number | Date,
  now: string | number | Date,
  quietHours?: QuietHours | null,
): number {
  const a = toMs(turnStartedAt)
  const b = toMs(now)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0
  let elapsed = b - a
  const q = quietHours ? normalizeQuietHours(quietHours) : null
  if (q) {
    const last = localDayCursor(b, q.timeZone)
    let day = localDayCursor(a, q.timeZone) - DAY_MS
    for (let i = 0; day <= last && i < MAX_DAYS; i += 1, day += DAY_MS) {
      const [ws, we] = windowForDay(day, q)
      const overlap = Math.min(we, b) - Math.max(ws, a)
      if (overlap > 0) elapsed -= overlap
    }
  }
  return Math.max(0, elapsed / 1000)
}

/**
 * Instant the turn times out: turnStartedAt plus limitSeconds of non-quiet
 * time. Returns null when there is no limit.
 */
export function turnDeadline(
  turnStartedAt: string | number | Date,
  limitSeconds: number,
  quietHours?: QuietHours | null,
): Date | null {
  const start = toMs(turnStartedAt)
  if (!Number.isFinite(start) || !(limitSeconds > 0)) return null
  const q = quietHours ? normalizeQuietHours(quietHours) : null
  if (!q) return new Date(start + limitSeconds * 1000)
  let t = start
  let remaining = limitSeconds * 1000
  let day = localDayCursor(start, q.timeZone) - DAY_MS
  for (let i = 0; i < MAX_DAYS; i += 1, day += DAY_MS) {
    const [ws, we] = windowForDay(day, q)
    if (we <= t) continue
    if (ws > t) {
      const active = ws - t
      if (remaining <= active) return new Date(t + remaining)
      remaining -= active
    }
    t = Math.max(t, we)
  }
  return new Date(t + remaining)
}

export interface QuietStatus {
  /** True while `now` is inside a quiet window. */
  isQuiet: boolean
  /** End of the current quiet window (when isQuiet). */
  resumesAt: Date | null
}

export function quietStatus(now: string | number | Date, quietHours?: QuietHours | null): QuietStatus {
  const t = toMs(now)
  const q = quietHours ? normalizeQuietHours(quietHours) : null
  if (!q || !Number.isFinite(t)) return { isQuiet: false, resumesAt: null }
  const today = localDayCursor(t, q.timeZone)
  for (const day of [today - DAY_MS, today]) {
    const [ws, we] = windowForDay(day, q)
    if (t >= ws && t < we) return { isQuiet: true, resumesAt: new Date(we) }
  }
  return { isQuiet: false, resumesAt: null }
}

/**
 * Per-turn pause bookkeeping the drafts_server_turn_clock trigger keeps in
 * drafts.settings (migration 20261201120000). Server-owned.
 */
export interface TurnClockState {
  /** Wall intervals the clock ran before each pause this turn. */
  turnClockSegments?: unknown
  /** Start of the live segment (last resume). */
  turnResumedAt?: unknown
  /** Set while paused: the clock stopped here. */
  turnPausedAt?: unknown
}

const validMs = (v: unknown): number | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const ms = toMs(v)
  return Number.isFinite(ms) ? ms : null
}

/**
 * Seconds of this turn that count against the clock, across manual pauses:
 * each recorded segment plus the live one (from the last resume, or
 * turnStartedAt), each with quiet hours excluded; frozen at turnPausedAt while
 * paused. Without clock state this is effectiveElapsedSeconds(turnStartedAt, now).
 */
export function turnElapsedSeconds(
  turnStartedAt: string | number | Date,
  now: string | number | Date,
  quietHours?: QuietHours | null,
  clock?: TurnClockState | null,
): number {
  const pausedAt = validMs(clock?.turnPausedAt)
  const end = pausedAt !== null ? Math.min(toMs(now), pausedAt) : toMs(now)
  const liveStart = validMs(clock?.turnResumedAt) ?? toMs(turnStartedAt)
  return segmentsElapsed(clock, quietHours) + effectiveElapsedSeconds(liveStart, end, quietHours)
}

function segmentsElapsed(clock: TurnClockState | null | undefined, quietHours?: QuietHours | null): number {
  let total = 0
  if (Array.isArray(clock?.turnClockSegments)) {
    for (const seg of clock.turnClockSegments as Array<{ start?: unknown; end?: unknown }>) {
      const a = validMs(seg?.start)
      const b = validMs(seg?.end)
      if (a !== null && b !== null) total += effectiveElapsedSeconds(a, b, quietHours)
    }
  }
  return total
}

/** turnDeadline across manual pauses; null while paused or untimed. */
export function turnDeadlineWithClock(
  turnStartedAt: string | number | Date,
  limitSeconds: number,
  quietHours?: QuietHours | null,
  clock?: TurnClockState | null,
): Date | null {
  if (validMs(clock?.turnPausedAt) !== null) return null
  const liveStart = validMs(clock?.turnResumedAt) ?? toMs(turnStartedAt)
  const left = limitSeconds - segmentsElapsed(clock, quietHours)
  if (!(limitSeconds > 0) || !Number.isFinite(liveStart)) return null
  return left > 0 ? turnDeadline(liveStart, left, quietHours) : new Date(liveStart)
}

/** Seconds left on the turn (ceil, never negative); 0 when there is no limit. */
export function remainingTurnSeconds(
  turnStartedAt: string | number | Date | null | undefined,
  limitSeconds: number,
  now: string | number | Date,
  quietHours?: QuietHours | null,
  clock?: TurnClockState | null,
): number {
  if (turnStartedAt == null || !(limitSeconds > 0)) return 0
  if (!Number.isFinite(toMs(turnStartedAt))) return 0
  return Math.max(0, Math.ceil(limitSeconds - turnElapsedSeconds(turnStartedAt, now, quietHours, clock)))
}

/** "45s", "12:05", "3:59:59" for a countdown. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}
