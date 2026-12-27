/**
 * Trade Deadline Utility
 *
 * Implements per-week trade deadlines:
 * - Trades lock on Sunday (match day) each week, in the league's time zone
 * - Trades reopen when the commissioner advances to the next gameweek
 * - Admin/commissioner can override the deadline
 *
 * League time zone: league `settings.timeZone`, else the draft's night-pause
 * zone (`drafts.settings.quietHours.timeZone`), else UTC. It used to be each
 * viewer's own clock, so two coaches could see different lock days.
 */

export const DEFAULT_LEAGUE_TIME_ZONE = 'UTC'

const validZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** The zone the weekly lock runs in: league setting, then the draft's night pause, then UTC. */
export function leagueTimeZone(leagueSettings: unknown, draftSettings: unknown): string {
  const league = (leagueSettings ?? {}) as { timeZone?: unknown }
  const draft = (draftSettings ?? {}) as { quietHours?: { timeZone?: unknown } | null }
  if (validZone(league.timeZone)) return league.timeZone
  if (validZone(draft.quietHours?.timeZone)) return draft.quietHours.timeZone
  return DEFAULT_LEAGUE_TIME_ZONE
}

/** Wall-clock parts of an instant in a zone. */
function zoned(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  }).formatToParts(at)
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { day, year: +get('year'), month: +get('month'), date: +get('day'), hour: +get('hour'), minute: +get('minute'), second: +get('second') }
}

/** The instant a wall-clock midnight starts in a zone (DST-safe to the minute). */
function zonedMidnight(year: number, month: number, date: number, timeZone: string): Date {
  let guess = Date.UTC(year, month - 1, date)
  for (let i = 0; i < 3; i++) {
    const z = zoned(new Date(guess), timeZone)
    const asUtc = Date.UTC(z.year, z.month - 1, z.date, z.hour, z.minute, z.second)
    const diff = asUtc - Date.UTC(year, month - 1, date)
    if (diff === 0) break
    guess -= diff
  }
  return new Date(guess)
}

/**
 * Check if the weekly trade window is currently open.
 * Trades are locked on Sunday (day 0) in the league's zone to prevent
 * last-minute roster changes before match day.
 */
export function isWeeklyTradeWindowOpen(now: Date = new Date(), timeZone: string = DEFAULT_LEAGUE_TIME_ZONE): boolean {
  return zoned(now, timeZone).day !== 0
}

/** The next trade lock: the coming Sunday 00:00 in the league's zone (now, when it is already Sunday). */
export function getNextTradeDeadline(now: Date = new Date(), timeZone: string = DEFAULT_LEAGUE_TIME_ZONE): Date {
  const z = zoned(now, timeZone)
  if (z.day === 0) return zonedMidnight(z.year, z.month, z.date, timeZone)
  const sunday = new Date(Date.UTC(z.year, z.month - 1, z.date + (7 - z.day)))
  return zonedMidnight(sunday.getUTCFullYear(), sunday.getUTCMonth() + 1, sunday.getUTCDate(), timeZone)
}

/** "Sunday" with the zone, e.g. "Sunday 00:00 (Europe/London)". */
const lockLabel = (timeZone: string) => `Sunday 00:00 (${timeZone.replace(/_/g, ' ')})`

/**
 * Format the trade deadline for display, naming the league's zone.
 * e.g. "Trades lock Sunday 00:00 (UTC). 3 days left."
 */
export function formatTradeDeadline(now: Date = new Date(), timeZone: string = DEFAULT_LEAGUE_TIME_ZONE): string {
  const z = zoned(now, timeZone)
  if (z.day === 0) return `Locked: Sunday is match day (${timeZone.replace(/_/g, ' ')}). Trades reopen Monday.`
  if (z.day === 6) return `Today is the last day to trade. Trades lock ${lockLabel(timeZone)}.`
  const days = 7 - z.day
  return `Trades lock ${lockLabel(timeZone)}. ${days} days left.`
}

/**
 * When an accepted trade changes rosters. The week only labels the offer:
 * rosters swap on the final yes (the other team, or the commissioner when the
 * league reviews trades), even for a future week.
 */
export function tradeEffectCopy(opts: { week: number; currentWeek: number; requireApproval?: boolean; accepting?: boolean }): string {
  const when = opts.accepting
    ? opts.requireApproval ? 'Takes effect: after the commissioner approves.' : 'Takes effect: now, when you accept.'
    : opts.requireApproval ? 'Takes effect: now, once they accept and the commissioner approves.' : 'Takes effect: now, once they accept.'
  return opts.week > opts.currentWeek ? `${when} Week ${opts.week} only labels the offer.` : when
}

/**
 * Full trade eligibility check combining all deadline rules.
 */
export function canTrade(options: {
  enableTrades?: boolean
  weeklyTradeDeadline?: boolean
  tradeDeadlineWeek?: number
  currentWeek?: number
  isCommissioner?: boolean
  adminOverrideTradeDeadline?: boolean
  timeZone?: string
  now?: Date
}): { allowed: boolean; reason?: string } {
  const {
    enableTrades,
    weeklyTradeDeadline,
    tradeDeadlineWeek,
    currentWeek,
    isCommissioner,
    adminOverrideTradeDeadline,
    timeZone = DEFAULT_LEAGUE_TIME_ZONE,
    now = new Date(),
  } = options

  // Trades disabled entirely
  if (enableTrades === false) {
    return { allowed: false, reason: 'Trades are disabled for this league' }
  }

  // Hard week deadline (e.g., no trades after week 4)
  if (tradeDeadlineWeek && currentWeek && currentWeek > tradeDeadlineWeek) {
    if (isCommissioner && adminOverrideTradeDeadline) {
      return { allowed: true, reason: 'Admin override - past season trade deadline' }
    }
    return { allowed: false, reason: `Trade deadline passed (Week ${tradeDeadlineWeek})` }
  }

  // Weekly Sunday deadline
  if (weeklyTradeDeadline && !isWeeklyTradeWindowOpen(now, timeZone)) {
    if (isCommissioner && adminOverrideTradeDeadline) {
      return { allowed: true, reason: 'Admin override - Sunday trade lock bypassed' }
    }
    return { allowed: false, reason: `Trade window closed (Sunday - Match Day, ${timeZone.replace(/_/g, ' ')}). Trades reopen Monday.` }
  }

  return { allowed: true }
}
