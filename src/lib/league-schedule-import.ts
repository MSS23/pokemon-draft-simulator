/**
 * Fixed league schedule import (pure, no I/O).
 *
 * Accepts two layouts, mixed freely, separated by comma, semicolon or tab:
 *   1. One fixture per line: `week,home,away[,YYYY-MM-DD]` (a `week,home,away` header row is skipped).
 *   2. Sheet layout: a `Week N` line, then `Home v Away` / `Home vs Away` / `Home,Away` lines.
 * Teams match by name or abbreviation, case-insensitive.
 */

export interface ImportTeam {
  id: string
  name: string
  abbreviation?: string | null
}

export interface ImportedFixture {
  week: number
  homeTeamId: string
  awayTeamId: string
  /** YYYY-MM-DD from a date column, else null (league start + (week - 1) * 7 days). */
  date: string | null
  line: number
}

export interface ImportError {
  line: number | null
  message: string
}

export interface ScheduleImportResult {
  fixtures: ImportedFixture[]
  errors: ImportError[]
  totalWeeks: number
}

export const MAX_IMPORT_WEEKS = 52

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
const splitCells = (line: string) => line.split(/[\t,;]/).map(c => c.trim())
const WEEK_HEADER = /^week\s*(\d+)\s*[:\-–]?\s*$/i
const VERSUS = /\s+(?:v|vs|vs\.)\s+/i
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date in YYYY-MM-DD: the year, month and day must round-trip (rejects 2027-02-31). */
export function isValidIsoDate(raw: string): boolean {
  const m = DATE.exec(raw)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d
}

function teamResolver(teams: ImportTeam[]) {
  const byKey = new Map<string, Set<string>>()
  const add = (key: string | null | undefined, id: string) => {
    if (!key?.trim()) return
    const k = norm(key)
    byKey.set(k, (byKey.get(k) ?? new Set()).add(id))
  }
  for (const t of teams) {
    add(t.name, t.id)
    add(t.abbreviation, t.id)
  }
  return (raw: string): { id?: string; error?: string } => {
    const ids = byKey.get(norm(raw))
    if (!ids) return { error: `unknown team "${raw.trim()}"` }
    if (ids.size > 1) return { error: `"${raw.trim()}" matches more than one team` }
    return { id: [...ids][0] }
  }
}

export function parseScheduleImport(text: string, teams: ImportTeam[]): ScheduleImportResult {
  const resolve = teamResolver(teams)
  const errors: ImportError[] = []
  const fixtures: ImportedFixture[] = []
  let currentWeek: number | null = null

  const pushFixture = (lineNo: number, week: number, homeRaw: string, awayRaw: string, dateRaw?: string) => {
    const home = resolve(homeRaw)
    const away = resolve(awayRaw)
    if (home.error) errors.push({ line: lineNo, message: home.error })
    if (away.error) errors.push({ line: lineNo, message: away.error })
    if (dateRaw && !isValidIsoDate(dateRaw)) {
      errors.push({ line: lineNo, message: `date "${dateRaw}" is not YYYY-MM-DD (or not a real date)` })
      return
    }
    if (!home.id || !away.id) return
    if (home.id === away.id) {
      errors.push({ line: lineNo, message: 'a team cannot play itself' })
      return
    }
    fixtures.push({ week, homeTeamId: home.id, awayTeamId: away.id, date: dateRaw || null, line: lineNo })
  }

  text.split(/\r?\n/).forEach((rawLine, i) => {
    const lineNo = i + 1
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) return

    const header = WEEK_HEADER.exec(line) ?? WEEK_HEADER.exec(splitCells(line).filter(Boolean).join(' '))
    if (header) {
      currentWeek = Number(header[1])
      return
    }

    const cells = splitCells(line)
    if (/^\d+$/.test(cells[0]) && cells.length >= 3) {
      pushFixture(lineNo, Number(cells[0]), cells[1], cells[2], cells[3] || undefined)
      return
    }
    if (/^week$/i.test(cells[0])) return // column header row

    const pair = VERSUS.test(line) ? line.split(VERSUS) : cells.filter(Boolean)
    if (pair.length !== 2) {
      errors.push({ line: lineNo, message: 'expected "week,home,away" or "Home v Away"' })
      return
    }
    if (currentWeek === null) {
      errors.push({ line: lineNo, message: 'fixture before any "Week N" line' })
      return
    }
    pushFixture(lineNo, currentWeek, pair[0], pair[1])
  })

  // Week numbers: 1..N with none missing.
  const weeks = [...new Set(fixtures.map(f => f.week))].sort((a, b) => a - b)
  const totalWeeks = weeks.length ? weeks[weeks.length - 1] : 0
  for (const w of weeks) {
    if (w < 1 || w > MAX_IMPORT_WEEKS) errors.push({ line: null, message: `week ${w} is outside 1-${MAX_IMPORT_WEEKS}` })
  }
  if (totalWeeks <= MAX_IMPORT_WEEKS) {
    for (let w = 1; w <= totalWeeks; w++) {
      if (!weeks.includes(w)) errors.push({ line: null, message: `week ${w} has no fixtures (weeks must run 1-${totalWeeks})` })
    }
  }

  // No team twice in one week.
  const seen = new Map<string, number>()
  const nameOf = new Map(teams.map(t => [t.id, t.name]))
  for (const f of fixtures) {
    for (const id of [f.homeTeamId, f.awayTeamId]) {
      const key = `${f.week}:${id}`
      const first = seen.get(key)
      if (first !== undefined) {
        errors.push({ line: f.line, message: `${nameOf.get(id)} already plays in week ${f.week} (line ${first})` })
      } else {
        seen.set(key, f.line)
      }
    }
  }

  if (fixtures.length === 0 && errors.length === 0) errors.push({ line: null, message: 'no fixtures found' })
  return { fixtures, errors, totalWeeks }
}

export interface ExistingMatch {
  id: string
  weekNumber: number
  homeTeamId: string
  awayTeamId: string
  status: string
  scheduledDate: string | null
}

export interface ScheduleReplacementPlan {
  /** Existing unplayed matches to delete. */
  deleteIds: string[]
  /** Fixtures to insert. */
  insert: ImportedFixture[]
  /** Existing unplayed matches kept as they are (same week, same home and away). */
  keep: { id: string; fixture: ImportedFixture }[]
  /** Fixtures already played (completed match with the same two teams that week). */
  alreadyPlayed: ImportedFixture[]
  errors: ImportError[]
}

/** Matches with a result, or one being reported, are never replaced. */
const isLocked = (m: ExistingMatch) => m.status === 'completed' || m.status === 'in_progress'

/**
 * Replace the unplayed schedule with `fixtures`. Played matches stay; a
 * fixture that would put a played match's team into a different pairing
 * that week is an error.
 */
export function planScheduleReplacement(
  existing: ExistingMatch[],
  fixtures: ImportedFixture[],
  teamName: (id: string) => string = id => id
): ScheduleReplacementPlan {
  const plan: ScheduleReplacementPlan = { deleteIds: [], insert: [], keep: [], alreadyPlayed: [], errors: [] }
  const locked = existing.filter(isLocked)
  const open = existing.filter(m => !isLocked(m))
  const samePair = (m: ExistingMatch, f: ImportedFixture) =>
    (m.homeTeamId === f.homeTeamId && m.awayTeamId === f.awayTeamId) ||
    (m.homeTeamId === f.awayTeamId && m.awayTeamId === f.homeTeamId)

  const keptIds = new Set<string>()
  for (const f of fixtures) {
    const lockedHere = locked.filter(m =>
      m.weekNumber === f.week &&
      [m.homeTeamId, m.awayTeamId].some(id => id === f.homeTeamId || id === f.awayTeamId)
    )
    if (lockedHere.length) {
      if (lockedHere.length === 1 && samePair(lockedHere[0], f)) {
        plan.alreadyPlayed.push(f)
      } else {
        const m = lockedHere[0]
        plan.errors.push({
          line: f.line,
          message: `week ${f.week}: ${teamName(f.homeTeamId)} v ${teamName(f.awayTeamId)} would replace the played match ` +
            `${teamName(m.homeTeamId)} v ${teamName(m.awayTeamId)}`,
        })
      }
      continue
    }
    // Same week, same orientation: keep the row (the unique key would block a second insert).
    const same = open.find(m =>
      !keptIds.has(m.id) && m.weekNumber === f.week && m.homeTeamId === f.homeTeamId && m.awayTeamId === f.awayTeamId
    )
    if (same) {
      keptIds.add(same.id)
      plan.keep.push({ id: same.id, fixture: f })
    } else {
      plan.insert.push(f)
    }
  }
  plan.deleteIds = open.filter(m => !keptIds.has(m.id)).map(m => m.id)
  return plan
}

/** League start + (week - 1) * 7 days, or the fixture's own date. Null when neither is known. */
export function fixtureDate(f: Pick<ImportedFixture, 'week' | 'date'>, leagueStart: string | Date | null | undefined): string | null {
  if (f.date) return new Date(`${f.date}T12:00:00Z`).toISOString()
  if (!leagueStart) return null
  const start = new Date(leagueStart)
  if (Number.isNaN(start.getTime())) return null
  return new Date(start.getTime() + (f.week - 1) * 7 * 24 * 60 * 60 * 1000).toISOString()
}
