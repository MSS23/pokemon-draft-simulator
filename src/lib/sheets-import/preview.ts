/**
 * Google Sheets / CSV import: live preview and Apply payloads. Pure: the name
 * index comes in (loadPokemonNameIndex in the browser, the catalogue files in
 * tests). Every warning names its sheet row.
 */
import { DEFAULT_TIER_COSTS, normalizePokemonName, normalizeTierName, type TierInfo } from '@/lib/csv-parser'
import {
  canonicalPokemonKey,
  pokemonEntryId,
  resolvePokemonName,
  type PokemonCatalogueEntry,
} from '@/lib/pokemon-aliases'
import { dataRows, normalizeHeader, type SheetLayout, type TableRow } from './layout'

export type NameIndex = Map<string, PokemonCatalogueEntry>

/** id = draft id (dex number or PokeAPI form id), name = title-cased slug as picks store it, key = pricing key. */
export interface ResolvedMon { id: string; name: string; key: string }

export type RowStatus = 'ok' | 'unknown' | 'invalid' | 'duplicate' | 'conflict' | 'banned' | 'skipped'

export interface PreviewRow {
  /** `${line}:${col}`, the key a fix is stored under */
  cell: string
  rowNumber: number
  raw: string
  resolved: ResolvedMon | null
  points: number | null
  suggestions: ResolvedMon[]
  status: RowStatus
  warnings: string[]
  coach?: string
  tier?: string
  teraBanned?: boolean
}

export interface Preview {
  rows: PreviewRow[]
  /** Every row warning plus sheet-level ones, in row order */
  issues: { rowNumber: number; text: string }[]
}

/** Cell -> replacement name typed or accepted in the preview; '' skips the row. */
export type Fixes = Record<string, string>

const MAX_POINTS = 5000

function toResolved(entry: PokemonCatalogueEntry): ResolvedMon {
  return {
    id: pokemonEntryId(entry),
    name: entry.name.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('-'),
    key: canonicalPokemonKey(entry),
  }
}

/** Optimal string alignment distance: a swapped pair of letters ("Garchmop") costs 1. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

const nameKeys = new WeakMap<NameIndex, [string, PokemonCatalogueEntry][]>()
// The preview is rebuilt on every fix or keystroke; each typo is only searched once.
const suggestionCache = new WeakMap<NameIndex, Map<string, ResolvedMon[]>>()

/**
 * Up to `limit` catalogue Pokémon whose name or alias is a few typos away from `raw`.
 * shortcut: a linear scan, about 3 ms per new unknown name (1.5 s once for 500 garbage rows from a wrong column); index by length if that becomes common.
 */
export function suggestPokemon(raw: string, index: NameIndex, limit = 3): ResolvedMon[] {
  const typed = normalizePokemonName(raw)
  if (!typed) return []
  let cache = suggestionCache.get(index)
  if (!cache) suggestionCache.set(index, (cache = new Map()))
  const cached = cache.get(`${limit}:${typed}`)
  if (cached) return cached
  let keys = nameKeys.get(index)
  if (!keys) {
    keys = [...index.entries()].filter(([key]) => !/^\d+$/.test(key))
    nameKeys.set(index, keys)
  }
  const max = typed.length <= 4 ? 1 : typed.length <= 8 ? 2 : 3
  const best = new Map<string, { mon: ResolvedMon; distance: number }>()
  for (const [key, entry] of keys) {
    const distance = editDistance(typed, key, max)
    if (distance > max) continue
    const mon = toResolved(entry)
    const prior = best.get(mon.id)
    if (!prior || distance < prior.distance) best.set(mon.id, { mon, distance })
  }
  const found = [...best.values()]
    .sort((a, b) => a.distance - b.distance || a.mon.name.localeCompare(b.mon.name))
    .slice(0, limit)
    .map(b => b.mon)
  cache.set(`${limit}:${typed}`, found)
  return found
}

/** Resolves a typed name; retries without notes like "(Tera)" or "*". */
function resolve(raw: string, index: NameIndex): PokemonCatalogueEntry | undefined {
  return resolvePokemonName(raw, index) ?? resolvePokemonName(raw.replace(/\(.*?\)|\[.*?\]|[*†]/g, '').trim(), index)
}

const CHECKED = ['x', 'y', 'yes', 'true', '1', '✓', '✔', 'banned', 'ban']
const isChecked = (value: string | undefined) => !!value && CHECKED.includes(value.trim().toLowerCase())

/** "30", "30 pts", "£2,000" -> 30 / 2000; null when it is not a points value. */
export function parsePoints(value: string | undefined): number | null {
  const m = value?.trim().match(/^[£$€]?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.0+)?\s*(?:pts?\.?|points?)?$/i)
  if (!m) return null
  const n = Number(m[1].replace(/,/g, ''))
  return n <= MAX_POINTS ? n : null
}

/** "S" -> 60, "Tier 2 (18)" -> 18, "12 pts" -> 12. */
function tierPoints(label: string): number | null {
  const number = label.match(/\((\d+)\)/)?.[1] ?? label.match(/(\d+)\s*(?:pts?|points?)/i)?.[1] ?? label.match(/^\s*(\d+)\s*$/)?.[1]
  if (number) return Number(number) <= MAX_POINTS ? Number(number) : null
  return DEFAULT_TIER_COSTS[normalizeTierName(label)] ?? null
}

function newRow(line: number, col: number, raw: string, index: NameIndex, fixes: Fixes): PreviewRow {
  const cell = `${line}:${col}`
  const typed = fixes[cell] ?? raw
  const base: PreviewRow = { cell, rowNumber: line, raw, resolved: null, points: null, suggestions: [], status: 'ok', warnings: [] }
  if (typed.trim() === '') return { ...base, status: 'skipped' }
  const entry = resolve(typed, index)
  if (entry) return { ...base, resolved: toResolved(entry) }
  const suggestions = suggestPokemon(typed, index)
  const hint = suggestions.length ? ` Did you mean ${suggestions.map(s => s.name).join(', ')}?` : ''
  return { ...base, status: 'unknown', suggestions, warnings: [`"${typed}" is not a Pokémon we know.${hint}`] }
}

/** Repeated header cells ("Pokémon" again further down the grid) are not entries. */
const isHeaderCell = (raw: string) => ['pokemon', 'pokemon name', 'species', 'pts', 'points'].includes(normalizeHeader(raw))

function collectIssues(rows: PreviewRow[], extra: { rowNumber: number; text: string }[] = []): Preview['issues'] {
  return [...rows.flatMap(r => r.warnings.map(text => ({ rowNumber: r.rowNumber, text }))), ...extra]
    .sort((a, b) => a.rowNumber - b.rowNumber)
}

const label = (row: PreviewRow) => row.resolved?.name ?? row.raw

/** The pool the sheet describes, with a status and warnings per row. */
export function buildPoolPreview(table: TableRow[], layout: SheetLayout, index: NameIndex, fixes: Fixes = {}): Preview {
  const rows: PreviewRow[] = []
  const extra: Preview['issues'] = []
  const teraKeys = new Set<string>()
  const data = dataRows(table, layout.headerLine)

  if (layout.kind === 'pool-rows') {
    for (const { cells, line } of data) {
      const raw = cells[layout.nameCol]?.trim()
      if (!raw || isHeaderCell(raw)) continue
      const row = newRow(line, layout.nameCol, raw, index, fixes)
      const costCell = cells[layout.costCol]?.trim() ?? ''
      if (layout.costKind === 'points') {
        row.points = parsePoints(costCell)
      } else {
        row.points = tierPoints(costCell)
        row.tier = normalizeTierName(costCell) || costCell
      }
      if (row.points === null && row.status === 'ok') {
        row.status = 'invalid'
        row.warnings.push(layout.costKind === 'points'
          ? `"${costCell}" is not a points value (0 to ${MAX_POINTS}).`
          : `Tier "${costCell}" has no points value. Use a points column or a tier like "S" or "18 pts".`)
      }
      if (layout.bannedCol !== null && isChecked(cells[layout.bannedCol]) && row.status === 'ok') row.status = 'banned'
      if (layout.teraBannedCol !== null && isChecked(cells[layout.teraBannedCol])) row.teraBanned = true
      rows.push(row)
    }
  } else if (layout.kind === 'pool-board') {
    const banned: PreviewRow[] = []
    for (const { cells, line } of data) {
      for (const { col, points } of layout.pointColumns) {
        const raw = cells[col]?.trim()
        if (!raw || isChecked(raw) || raw.toLowerCase() === 'false') continue
        const row = newRow(line, col, raw, index, fixes)
        row.points = points
        row.tier = String(points)
        rows.push(row)
      }
      const bannedRaw = layout.bannedCol === null ? '' : cells[layout.bannedCol]?.trim()
      if (bannedRaw && layout.bannedCol !== null) {
        const row = newRow(line, layout.bannedCol, bannedRaw, index, fixes)
        if (row.status === 'ok') row.status = 'banned'
        banned.push(row)
      }
      const teraRaw = layout.teraBannedCol === null ? '' : cells[layout.teraBannedCol]?.trim()
      if (teraRaw) {
        const entry = resolve(teraRaw, index)
        if (entry) teraKeys.add(canonicalPokemonKey(entry))
        else extra.push({ rowNumber: line, text: `"${teraRaw}" in Tera Banned is not a Pokémon we know.` })
      }
    }
    const bannedKeys = new Map(banned.filter(r => r.resolved).map(r => [r.resolved!.key, r]))
    for (const row of rows) {
      const ban = row.resolved && bannedKeys.get(row.resolved.key)
      if (ban && row.status === 'ok') {
        row.status = 'banned'
        row.warnings.push(`${label(row)} is also in the Banned column (row ${ban.rowNumber}), so it is left out of the pool.`)
      }
      if (row.resolved && teraKeys.has(row.resolved.key)) row.teraBanned = true
    }
    rows.push(...banned.filter(b => !rows.some(r => r.resolved && r.resolved.key === b.resolved?.key)))
    rows.sort((a, b) => a.rowNumber - b.rowNumber)
  } else {
    throw new Error(`buildPoolPreview needs a pool layout, got ${layout.kind}`)
  }

  const first = new Map<string, PreviewRow>()
  for (const row of rows) {
    if (row.status !== 'ok' || !row.resolved) continue
    const prior = first.get(row.resolved.id)
    if (prior) {
      row.status = 'duplicate'
      row.warnings.push(`Duplicate ${label(row)} (already on row ${prior.rowNumber} at ${prior.points} points). Only the first is kept.`)
    } else {
      first.set(row.resolved.id, row)
    }
  }
  return { rows, issues: collectIssues(rows, extra) }
}

export interface RosterOptions {
  fixes?: Fixes
  /** Points budget per team; rows that take a coach over it get a warning */
  budget?: number | null
}

/** Each coach's roster, with unknown names, duplicates, shared Pokémon and budget overruns flagged per row. */
export function buildRosterPreview(table: TableRow[], layout: SheetLayout, index: NameIndex, options: RosterOptions = {}): Preview {
  const fixes = options.fixes ?? {}
  const rows: PreviewRow[] = []
  const data = dataRows(table, layout.headerLine)

  const add = (line: number, col: number, raw: string, coach: string, pointsCell: string | undefined, hasPoints: boolean) => {
    const row = newRow(line, col, raw, index, fixes)
    row.coach = coach
    if (hasPoints) {
      row.points = parsePoints(pointsCell)
      if (row.points === null && pointsCell?.trim()) row.warnings.push(`"${pointsCell.trim()}" is not a points value; the draft's price is used.`)
    }
    rows.push(row)
  }

  if (layout.kind === 'rosters-rows') {
    let coach = ''
    for (const { cells, line } of data) {
      // Sheets often write the coach once and leave the cells below blank.
      coach = cells[layout.coachCol]?.trim() || coach
      const raw = cells[layout.pokemonCol]?.trim()
      if (!raw || !coach || isHeaderCell(raw)) continue
      add(line, layout.pokemonCol, raw, coach, layout.pointsCol === null ? undefined : cells[layout.pointsCol], layout.pointsCol !== null)
    }
  } else if (layout.kind === 'rosters-grid') {
    for (const { cells, line } of data) {
      for (const c of layout.coaches) {
        const raw = cells[c.pokemonCol]?.trim()
        if (!raw || isHeaderCell(raw)) continue
        add(line, c.pokemonCol, raw, c.name, c.pointsCol === null ? undefined : cells[c.pointsCol], c.pointsCol !== null)
      }
    }
    rows.sort((a, b) => a.rowNumber - b.rowNumber)
  } else {
    throw new Error(`buildRosterPreview needs a roster layout, got ${layout.kind}`)
  }

  const owner = new Map<string, PreviewRow>()
  const totals = new Map<string, number>()
  for (const row of rows) {
    if (row.status !== 'ok' || !row.resolved || !row.coach) continue
    const prior = owner.get(row.resolved.id)
    if (prior) {
      row.status = prior.coach === row.coach ? 'duplicate' : 'conflict'
      row.warnings.push(prior.coach === row.coach
        ? `Duplicate ${label(row)} on ${row.coach}'s roster (already on row ${prior.rowNumber}).`
        : `${label(row)} is also on ${prior.coach}'s roster (row ${prior.rowNumber}). A Pokémon can be on one roster only.`)
      continue
    }
    owner.set(row.resolved.id, row)
    const before = totals.get(row.coach) ?? 0
    const after = before + (row.points ?? 0)
    totals.set(row.coach, after)
    if (options.budget != null && after > options.budget && before <= options.budget) {
      row.warnings.push(`${row.coach} is at ${after} of ${options.budget} points after ${label(row)}.`)
    }
  }
  return { rows, issues: collectIssues(rows) }
}

/** The create-draft custom pool, in the shape the CSV upload produces. */
export interface ImportedPool {
  pricing: Record<string, number>
  stats: { totalPokemon: number; minCost: number; maxCost: number; avgCost: number }
  tiers?: TierInfo[]
  banned: string[]
  teraBanned: string[]
}

export function poolFromPreview(preview: Preview): ImportedPool | null {
  const included = preview.rows.filter(r => r.status === 'ok' && r.resolved && r.points !== null)
  if (included.length === 0) return null
  const pricing = Object.fromEntries(included.map(r => [r.resolved!.key, r.points!]))
  const costs = included.map(r => r.points!)
  const tierMap = new Map<string, TierInfo>()
  for (const r of included) {
    if (!r.tier) continue
    const tier = tierMap.get(r.tier) ?? { name: `${r.tier} Tier`, cost: r.points!, count: 0 }
    tier.cost = Math.max(tier.cost, r.points!)
    tier.count += 1
    tierMap.set(r.tier, tier)
  }
  const tiers = [...tierMap.values()].sort((a, b) => b.cost - a.cost)
  return {
    pricing,
    stats: {
      totalPokemon: costs.length,
      minCost: Math.min(...costs),
      maxCost: Math.max(...costs),
      avgCost: Math.round(costs.reduce((a, b) => a + b, 0) / costs.length),
    },
    tiers: tiers.length ? tiers : undefined,
    banned: preview.rows.filter(r => r.status === 'banned').map(label),
    teraBanned: included.filter(r => r.teraBanned).map(label),
  }
}

export interface ImportedRoster {
  coach: string
  pokemon: { id: string; name: string; cost?: number }[]
}

/** Rosters to send to Apply: resolved, non-conflicting rows grouped by coach in sheet order. */
export function rostersFromPreview(preview: Preview): ImportedRoster[] {
  const byCoach = new Map<string, ImportedRoster>()
  for (const r of preview.rows) {
    if (r.status !== 'ok' || !r.resolved || !r.coach) continue
    const roster = byCoach.get(r.coach) ?? { coach: r.coach, pokemon: [] }
    roster.pokemon.push({ id: r.resolved.id, name: r.resolved.name, ...(r.points === null ? {} : { cost: r.points }) })
    byCoach.set(r.coach, roster)
  }
  return [...byCoach.values()]
}

export interface TeamLike { id: string; name: string; abbreviation?: string | null; coachDisplayName?: string | null }

const teamKey = (value: string) => normalizeHeader(value).replace(/ /g, '')

/** Coach or team name in the sheet -> the one draft team whose name, abbreviation or coach name matches it. */
export function matchCoachesToTeams(coaches: string[], teams: TeamLike[]): Record<string, string | null> {
  const claimed = new Set<string>()
  const out: Record<string, string | null> = {}
  for (const coach of coaches) {
    const key = teamKey(coach)
    const matches = teams.filter(t => !claimed.has(t.id)
      && [t.name, t.abbreviation, t.coachDisplayName].some(v => v && teamKey(v) === key))
    out[coach] = matches.length === 1 ? matches[0].id : null
    if (matches.length === 1) claimed.add(matches[0].id)
  }
  return out
}
