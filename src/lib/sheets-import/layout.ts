/**
 * Google Sheets / CSV import: table parsing and column-layout detection.
 * Pure (no React, no network). The importer UI detects a layout, lets the
 * commissioner override any column, and hands the (edited) layout to
 * preview.ts. A layout override is just another SheetLayout.
 */
import { parseCSVRows, type CSVRow } from '@/lib/csv-parser'

export type TableRow = CSVRow
export type ImportPurpose = 'pool' | 'rosters'

export interface GridCoach {
  name: string
  pokemonCol: number
  pointsCol: number | null
}

/** Where the data sits. Columns are 0-based; headerLine is the sheet row (1-based) holding the headers. */
export type SheetLayout =
  | {
      kind: 'pool-rows'
      headerLine: number
      nameCol: number
      costCol: number
      /** points = a number per row; tier = a tier label ("S", "Tier 2 (18)") */
      costKind: 'points' | 'tier'
      bannedCol: number | null
      teraBannedCol: number | null
    }
  | {
      kind: 'pool-board'
      headerLine: number
      /** "30 Points" style headers; names sit below each one */
      pointColumns: { col: number; points: number }[]
      bannedCol: number | null
      teraBannedCol: number | null
    }
  | { kind: 'rosters-rows'; headerLine: number; coachCol: number; pokemonCol: number; pointsCol: number | null }
  | { kind: 'rosters-grid'; headerLine: number; coaches: GridCoach[] }

export type LayoutKind = SheetLayout['kind']

export const LAYOUT_KINDS: Record<ImportPurpose, LayoutKind[]> = {
  pool: ['pool-board', 'pool-rows'],
  rosters: ['rosters-grid', 'rosters-rows'],
}

export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  'pool-board': 'Draft board (a column per point value)',
  'pool-rows': 'Table (one Pokémon per row)',
  'rosters-grid': 'Grid (Pts. / Pokémon columns per coach)',
  'rosters-rows': 'Table (coach and Pokémon per row)',
}

/** Splits CSV, TSV or semicolon text (pasted, uploaded or exported) into rows with sheet line numbers. */
export function parseTable(text: string): TableRow[] {
  return parseCSVRows(text)
}

/** "Pokémon" -> "pokemon", "Pts." -> "pts", "Tera Banned?" -> "tera banned" */
export function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const NAME = ['pokemon', 'pokemon name', 'name', 'species', 'mon']
const POINTS = ['points', 'point', 'pts', 'pt', 'cost', 'price', 'value', 'tier points', 'point value']
const TIER = ['tier', 'tier name', 'rank', 'grade']
const COACH = ['coach', 'coach name', 'team', 'team name', 'player', 'owner', 'manager', 'drafter']
const BANNED = ['banned', 'ban', 'is banned']
const TERA_BANNED = ['tera banned', 'tera ban', 'no tera', 'tera captain banned', 'tera ineligible']
const POINT_HEADER = /^(\d{1,4}) (?:points?|pts?)$/

/** Header rows are looked for in the first rows only (title rows sit above them). */
const HEADER_SCAN = 15

/** "A", "B", ... "AA" for a 0-based column. */
export function columnLetter(col: number): string {
  let n = col + 1
  let out = ''
  while (n > 0) {
    const r = (n - 1) % 26
    out = String.fromCharCode(65 + r) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export function tableWidth(rows: TableRow[]): number {
  return rows.reduce((w, r) => Math.max(w, r.cells.length), 0)
}

export function headerRow(rows: TableRow[], headerLine: number): TableRow | undefined {
  return rows.find(r => r.line === headerLine)
}

/** Rows below the header. */
export function dataRows(rows: TableRow[], headerLine: number): TableRow[] {
  return rows.filter(r => r.line > headerLine)
}

const findCol = (headers: string[], names: string[]) => headers.findIndex(h => names.includes(h))
const optional = (i: number) => (i >= 0 ? i : null)

const CHECKBOX = /^(true|false|x|✓|✔)$/i

/**
 * Point-column board. Each header owns the columns up to the next header; its
 * names sit in the owned column with the most name cells (so a checkbox
 * column beside each header is skipped). Ties go to the header's own column.
 */
function poolBoard(row: TableRow, rows: TableRow[]): SheetLayout | null {
  const headers = row.cells.map(normalizeHeader)
  const headed = headers.flatMap((h, col) => {
    const m = h.match(POINT_HEADER)
    return m ? [{ col, points: Number(m[1]) }] : []
  })
  if (headed.length < 2) return null
  const bannedCol = optional(findCol(headers, BANNED))
  const teraBannedCol = optional(findCol(headers, TERA_BANNED))
  const starts = [...headed.map(h => h.col), bannedCol, teraBannedCol].filter((c): c is number => c !== null).sort((a, b) => a - b)
  const below = dataRows(rows, row.line)
  const width = tableWidth(rows)
  const nameCount = (col: number) => below.filter(r => r.cells[col]?.trim() && !CHECKBOX.test(r.cells[col].trim())).length
  const pointColumns = headed.map(({ col, points }) => {
    const end = starts.find(c => c > col) ?? width
    let best = col
    for (let c = col + 1; c < end; c++) if (nameCount(c) > nameCount(best)) best = c
    return { col: best, points }
  })
  return { kind: 'pool-board', headerLine: row.line, pointColumns, bannedCol, teraBannedCol }
}

function poolRows(row: TableRow): SheetLayout | null {
  const headers = row.cells.map(normalizeHeader)
  const nameCol = findCol(headers, NAME)
  const pointsCol = findCol(headers, POINTS)
  const tierCol = findCol(headers, TIER)
  if (nameCol < 0 || (pointsCol < 0 && tierCol < 0)) return null
  return {
    kind: 'pool-rows',
    headerLine: row.line,
    nameCol,
    costCol: pointsCol >= 0 ? pointsCol : tierCol,
    costKind: pointsCol >= 0 ? 'points' : 'tier',
    bannedCol: optional(findCol(headers, BANNED)),
    teraBannedCol: optional(findCol(headers, TERA_BANNED)),
  }
}

function rostersRows(row: TableRow): SheetLayout | null {
  const headers = row.cells.map(normalizeHeader)
  const coachCol = findCol(headers, COACH)
  const pokemonCol = findCol(headers, NAME)
  if (coachCol < 0 || pokemonCol < 0) return null
  return { kind: 'rosters-rows', headerLine: row.line, coachCol, pokemonCol, pointsCol: optional(findCol(headers, POINTS)) }
}

/**
 * Per-coach grid: a sub-header row with two or more "Pokémon" columns, each
 * next to a "Pts." column, under a row holding the coach names (a merged coach
 * cell exports its name in the left column of the pair).
 */
function rostersGrid(row: TableRow, above: TableRow | undefined): SheetLayout | null {
  const headers = row.cells.map(normalizeHeader)
  const pokemonCols = headers.flatMap((h, col) => (NAME.includes(h) && h !== 'name' ? [col] : []))
  if (pokemonCols.length < 2) return null
  let previousEnd = -1
  const coaches = pokemonCols.map((pokemonCol, i): GridCoach => {
    const pointsCol = POINTS.includes(headers[pokemonCol - 1]) ? pokemonCol - 1
      : POINTS.includes(headers[pokemonCol + 1]) ? pokemonCol + 1
        : null
    const end = Math.max(pokemonCol, pointsCol ?? pokemonCol)
    // The coach cell may sit anywhere over this coach's columns (merged across "Pick #", "Pts." and "Pokémon").
    const name = above?.cells.slice(previousEnd + 1, end + 1).find(c => c.trim())?.trim()
    previousEnd = end
    return { name: name || `Coach ${i + 1}`, pokemonCol, pointsCol }
  })
  return { kind: 'rosters-grid', headerLine: row.line, coaches }
}

/** Detects one layout kind, at headerLine or in the first rows. */
export function detectKind(rows: TableRow[], kind: LayoutKind, headerLine?: number): SheetLayout | null {
  const scan = rows.slice(0, HEADER_SCAN)
  for (let i = 0; i < scan.length; i++) {
    const row = scan[i]
    if (headerLine !== undefined && row.line !== headerLine) continue
    const found = kind === 'pool-board' ? poolBoard(row, rows)
      : kind === 'pool-rows' ? poolRows(row)
        : kind === 'rosters-rows' ? rostersRows(row)
          : rostersGrid(row, rows[i - 1])
    if (found) return found
  }
  return null
}

/** Best guess for what the sheet holds, or null when no header row matches. */
export function detectLayout(rows: TableRow[], purpose: ImportPurpose): SheetLayout | null {
  for (const kind of LAYOUT_KINDS[purpose]) {
    const found = detectKind(rows, kind)
    if (found) return found
  }
  return null
}

/** A layout of the chosen kind for the mapping screen: detected when possible, else the first columns. */
export function layoutFor(rows: TableRow[], kind: LayoutKind, headerLine?: number): SheetLayout {
  const found = detectKind(rows, kind, headerLine) ?? detectKind(rows, kind)
  if (found) return found
  const line = headerLine ?? rows[0]?.line ?? 1
  switch (kind) {
    case 'pool-rows':
      return { kind, headerLine: line, nameCol: 0, costCol: 1, costKind: 'points', bannedCol: null, teraBannedCol: null }
    case 'pool-board':
      return { kind, headerLine: line, pointColumns: [], bannedCol: null, teraBannedCol: null }
    case 'rosters-rows':
      return { kind, headerLine: line, coachCol: 0, pokemonCol: 1, pointsCol: null }
    case 'rosters-grid':
      return { kind, headerLine: line, coaches: [] }
  }
}
