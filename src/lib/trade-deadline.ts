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

import { localToUtc } from './draft-clock'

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
export function zoned(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  }).formatToParts(at)
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { day, year: +get('year'), month: +get('month'), date: +get('day'), hour: +get('hour'), minute: +get('minute'), second: +get('second') }
}

/** "29 Dec, 01:08 GMT": a moment on the league's clock, so every coach reads the same time. */
export function formatLeagueTime(at: string | number | Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'short' }).format(new Date(at))
}

const zonedMidnight = (year: number, month: number, date: number, timeZone: string) => new Date(localToUtc(year, month, date, 0, 0, timeZone))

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
export function tradeEffectCopy(opts: { week: number; currentWeek: number; requireApproval?: boolean; vetoHours?: number; accepting?: boolean }): string {
  const when = opts.vetoHours && !opts.requireApproval
    ? `Takes effect: ${opts.vetoHours} hours after ${opts.accepting ? 'you' : 'they'} accept, unless the commissioner vetoes it.`
    : opts.accepting
    ? opts.requireApproval ? 'Takes effect: after the commissioner approves.' : 'Takes effect: now, when you accept.'
    : opts.requireApproval ? 'Takes effect: now, once they accept and the commissioner approves.' : 'Takes effect: now, once they accept.'
  return opts.week > opts.currentWeek ? `${when} Week ${opts.week} only labels the offer.` : when
}

/**
 * Full trade eligibility check combining all deadline rules.
 */
export function canTrade(options: {
  enableTrades?: boolean
  rosterLocked?: boolean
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
    rosterLocked,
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

  if (rosterLocked && !isCommissioner) {
    return { allowed: false, reason: 'Rosters are currently locked by the commissioner' }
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

/**
 * Whether this league takes offers and acceptances now. The weekly lock is on unless switched off.
 * `trade_closed_reason` (migration 066) applies the same rules on the server.
 */
export function leagueTradeWindow(league: { settings: unknown; currentWeek?: number | null }, draftSettings: unknown, isCommissioner: boolean, now = new Date()): { allowed: boolean; reason?: string } {
  const s = (league.settings ?? {}) as Omit<NonNullable<Parameters<typeof canTrade>[0]>, 'currentWeek' | 'isCommissioner' | 'timeZone' | 'now'>
  return canTrade({
    enableTrades: s.enableTrades,
    rosterLocked: s.rosterLocked,
    weeklyTradeDeadline: s.weeklyTradeDeadline ?? true,
    tradeDeadlineWeek: s.tradeDeadlineWeek,
    adminOverrideTradeDeadline: s.adminOverrideTradeDeadline,
    currentWeek: league.currentWeek ?? 1,
    isCommissioner,
    timeZone: leagueTimeZone(s, draftSettings),
    now,
  })
}
