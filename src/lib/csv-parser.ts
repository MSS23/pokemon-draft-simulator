/**
 * CSV Parser for Custom Pokemon Pricing
 *
 * Supports two CSV formats:
 *
 * 1. Simple format:
 *    pokemon,cost
 *    Pikachu,10
 *    Charizard,25
 *
 * 2. Tiered column format (e.g. Google Sheets draft pools):
 *    ,S Tier (60),,,,A Tier (50),,,,B Tier (40),,,,Banned,
 *    ,,Dragonite,,,,Arcanine,,,,Alcremie,,,,Mewtwo
 *    Each tier header contains the cost in parentheses.
 *    Price headers also work: "£2,000", "$1,500", "€900", "2000", "2,000 pts",
 *    "1500 points" (cost = the number). Currency sheets priced in hundreds
 *    (e.g. £10,000 budget, £100-£2,000 picks) are divided by 100.
 *    Pokemon under "Banned" column are excluded (cost 0).
 */
import { createLogger } from '@/lib/logger'
const log = createLogger('CsvParser')

export interface PokemonPricing {
  [pokemonNameOrId: string]: number
}

export interface TierInfo {
  name: string
  cost: number
  count: number
}

export interface ParsedCSVResult {
  success: boolean
  data?: PokemonPricing
  error?: string
  /** Per-row problems ("Row 4, column \"cost\": ...") for rows that were skipped */
  warnings?: string[]
  /** Original spelling and file row of each parsed Pokémon, keyed like `data` */
  sources?: Record<string, { name: string; line: number }>
  /** Banned pokemon names (from "Banned" column in tiered format) */
  banned?: string[]
  /** Tier breakdown when parsed from tiered format */
  tiers?: TierInfo[]
  stats?: {
    totalPokemon: number
    minCost: number
    maxCost: number
    avgCost: number
  }
}

// Keys saved before accents were stripped: the old normaliser dropped "é", so
// "Flabébé" was stored as "flabb". Map them so saved custom formats still match.
const LEGACY_KEYS: Record<string, string> = { flabb: 'flabebe' }

/**
 * Normalizes Pokemon names for consistent matching
 * - Strips accents ("Flabébé" -> "flabebe") and converts to lowercase
 * - Removes spaces, hyphens, special characters
 * - Handles common variations (e.g., "Mr. Mime" -> "mrmime")
 * Output is [a-z0-9] only, so the SQL normaliser in make_draft_pick leaves it unchanged.
 */
export function normalizePokemonName(name: string): string {
  const key = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/♀/g, 'f')
    .replace(/♂/g, 'm')
    .replace(/[^a-z0-9]+/g, '')
  return LEGACY_KEYS[key] ?? key
}

export interface CSVRow {
  cells: string[]
  /** 1-based line in the file where the row starts */
  line: number
}

const DELIMITERS = [',', ';', '\t']

/** Picks the delimiter used most often (outside quotes) on the header line. */
function detectDelimiter(headerLine: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const char of headerLine) {
    if (char === '"') quoted = !quoted
    else if (!quoted && char in counts) counts[char]++
  }
  return DELIMITERS.reduce((best, d) => (counts[d] > counts[best] ? d : best), ',')
}

/** Small RFC-4180 parser: quoted delimiters, escaped quotes, CRLF/CR, BOM and Excel's "sep=" line. */
export function parseCSVRows(csvContent: string): CSVRow[] {
  let source = csvContent.replace(/^﻿/, '')
  let lineNo = 1
  let delimiter: string | null = null

  const sepLine = source.match(/^"?sep=(.)"?[^\S\r\n]*(\r\n|\r|\n|$)/i)
  if (sepLine) {
    delimiter = sepLine[1]
    source = source.slice(sepLine[0].length)
    lineNo = 2
  }
  delimiter ??= detectDelimiter(source.split(/\r\n|\r|\n/, 1)[0])

  const rows: CSVRow[] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let rowLine = lineNo

  const endRow = () => {
    row.push(cell.trim())
    if (row.some(value => value.length > 0)) rows.push({ cells: row, line: rowLine })
    row = []
    cell = ''
  }

  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '"') {
      if (quoted && source[i + 1] === '"') {
        cell += '"'
        i += 1
      } else {
        quoted = !quoted
      }
    } else if (char === delimiter && !quoted) {
      row.push(cell.trim())
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1
      lineNo += 1
      if (quoted) {
        cell += '\n'
      } else {
        endRow()
        rowLine = lineNo
      }
    } else {
      cell += char
    }
  }

  endRow()
  return rows
}

/** "Pokémon  Name" / "POKEMON_NAME" -> "pokemon name" */
function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .trim()
}

const NAME_HEADERS = ['pokemon', 'name', 'pokemon name', 'species']
const COST_HEADERS = ['cost', 'points', 'point', 'pts', 'price', 'value', 'tier points', 'point value']
const TIER_HEADERS = ['tier', 'tier name', 'rank', 'grade']

/** Points for letter tiers when a sheet gives only the letter. */
export const DEFAULT_TIER_COSTS: Record<string, number> = {
  'S+': 70, S: 60, A: 50, B: 40, C: 30, D: 20, E: 10, F: 0,
}

export function normalizeTierName(value: string): string {
  return value.replace(/\s*tier\s*/gi, '').trim().toUpperCase()
}

function isMarker(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  // Google Sheets exports checkbox columns as TRUE/FALSE
  return ['x', '✓', '✗', '✔', 'âœ“', 'âœ—', 'true', 'false'].includes(normalized)
}

/**
 * Detects if a CSV header row uses the tiered column format.
 * Looks for headers matching patterns like "S Tier (60)", "A Tier (50)", "Banned", etc.
 */
interface TierColumn { col: number; name: string; cost: number; price: boolean }

function detectTieredFormat(headerParts: string[]): { tierColumns: TierColumn[]; bannedCol: number | null } | null {
  const tierPattern = /^([A-Z]\+?)\s*Tier\s*\((\d+)\)$/i
  // "£2,000", "$1,500", "€900", "2000", "2,000 pts", "1500 points"
  const pricePattern = /^[£$€]?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*(?:pts?|points?)?$/i
  const tierColumns: TierColumn[] = []
  let bannedCol: number | null = null

  for (let i = 0; i < headerParts.length; i++) {
    const cell = headerParts[i].trim()
    if (!cell) continue

    const tierMatch = cell.match(tierPattern)
    const priceMatch = tierMatch ? null : cell.match(pricePattern)
    if (tierMatch) {
      tierColumns.push({
        col: i,
        name: tierMatch[1].toUpperCase(),
        cost: parseInt(tierMatch[2]),
        price: false,
      })
    } else if (priceMatch) {
      const cost = parseInt(priceMatch[1].replace(/,/g, ''), 10)
      tierColumns.push({ col: i, name: String(cost), cost, price: true })
    } else if (cell.toLowerCase() === 'banned') {
      bannedCol = i
    }
  }

  // Need at least 2 tier columns to consider this a tiered format
  if (tierColumns.length >= 2) {
    return { tierColumns, bannedCol }
  }
  return null
}

/**
 * Price-header sheets priced in hundreds (every cost divisible by 100, max > 100)
 * are scaled to the app's budget range: £2,000 -> 20 with a £10,000 budget -> 100.
 */
function scalePriceColumns(tierColumns: TierColumn[]): { tierColumns: TierColumn[]; warning?: string } {
  if (!tierColumns.some(t => t.price)) return { tierColumns }
  const costs = tierColumns.map(t => t.cost)
  if (Math.max(...costs) <= 100 || costs.some(c => c % 100 !== 0)) return { tierColumns }
  return {
    tierColumns: tierColumns.map(t => {
      const cost = t.cost / 100
      return { ...t, cost, name: t.price ? String(cost) : t.name }
    }),
    warning: `Column prices were divided by 100 (e.g. ${Math.max(...costs).toLocaleString('en-GB')} -> ${Math.max(...costs) / 100}). ` +
      'Divide your budget by 100 too (e.g. 10,000 -> 100).',
  }
}

/**
 * Parses a tiered column CSV (e.g. from a Google Sheets draft pool).
 * Each tier header column is followed by a pokemon name column at header_col + 1.
 */
function parseTieredCSV(rows: CSVRow[], detectedColumns: TierColumn[], bannedCol: number | null): ParsedCSVResult {
  const pricing: PokemonPricing = {}
  const banned: string[] = []
  const costs: number[] = []
  const tierCounts: Record<string, number> = {}
  const errors: string[] = []
  const sources: Record<string, { name: string; line: number }> = {}
  const { tierColumns, warning: scaleWarning } = scalePriceColumns(detectedColumns)
  // Each header owns the columns up to the next header. Its names sit in the
  // owned column with the most name cells (checkbox markers don't count), so
  // "S Tier (60),," checkbox layouts, names right under the header and spacer
  // or trailing empty columns all work. Ties go to the leftmost column.
  const headerCols = [...tierColumns.map(t => t.col), ...(bannedCol === null ? [] : [bannedCol])].sort((a, b) => a - b)
  const width = Math.max(...rows.map(r => r.cells.length))
  const nameColumn = (col: number) => {
    const end = headerCols.find(c => c > col) ?? width
    let best = col
    let bestCount = -1
    for (let c = col; c < end; c++) {
      const count = rows.slice(1).filter(r => {
        const value = r.cells[c]?.trim()
        return value && !isMarker(value)
      }).length
      if (count > bestCount) {
        best = c
        bestCount = count
      }
    }
    return best
  }

  // Initialize tier counts
  for (const tier of tierColumns) {
    tierCounts[tier.name] = 0
  }

  // Process data rows (skip header)
  for (let i = 1; i < rows.length; i++) {
    const { cells: parts, line } = rows[i]

    // Extract pokemon from each tier column
    for (const tier of tierColumns) {
      const nameCol = nameColumn(tier.col)
      if (nameCol >= parts.length) continue

      const pokemonName = parts[nameCol]?.trim()
      if (!pokemonName) continue

      // Skip checkmarks or other non-name values
      if (isMarker(pokemonName)) continue

      const normalizedName = normalizePokemonName(pokemonName)

      if (pricing[normalizedName] !== undefined) {
        errors.push(`Row ${line}, column ${nameCol + 1}: duplicate "${pokemonName}" (already on row ${sources[normalizedName].line})`)
        continue
      }

      pricing[normalizedName] = tier.cost
      sources[normalizedName] = { name: pokemonName, line }
      costs.push(tier.cost)
      tierCounts[tier.name] = (tierCounts[tier.name] || 0) + 1
    }

    // Extract banned pokemon
    if (bannedCol !== null) {
      const bannedNameCol = nameColumn(bannedCol)
      if (bannedNameCol < parts.length) {
        const pokemonName = parts[bannedNameCol]?.trim()
        if (pokemonName && !isMarker(pokemonName)) {
          banned.push(pokemonName)
        }
      }
    }
  }

  if (Object.keys(pricing).length === 0) {
    return {
      success: false,
      error: 'No valid Pokemon found in tiered CSV. Check that the column format matches: "S Tier (60)", "A Tier (50)", etc.'
    }
  }

  const tiers: TierInfo[] = [...new Map(tierColumns.map(t => [t.name, t])).values()]
    .sort((a, b) => b.cost - a.cost)
    .map(t => ({ name: `${t.name} Tier`, cost: t.cost, count: tierCounts[t.name] || 0 }))
  if (scaleWarning) errors.unshift(scaleWarning)

  const stats = {
    totalPokemon: Object.keys(pricing).length,
    minCost: Math.min(...costs),
    maxCost: Math.max(...costs),
    avgCost: Math.round(costs.reduce((a, b) => a + b, 0) / costs.length)
  }

  if (errors.length > 0) {
    log.warn('Tiered CSV parsing completed with warnings:', errors)
  }

  log.info(`Parsed tiered CSV: ${stats.totalPokemon} Pokemon across ${tiers.length} tiers, ${banned.length} banned`)

  return {
    success: true,
    data: pricing,
    sources,
    banned: banned.length > 0 ? banned : undefined,
    tiers,
    stats,
    warnings: errors.length > 0 ? errors : undefined,
    error: errors.length > 0 ? `Parsed successfully with ${errors.length} warnings` : undefined
  }
}

/**
 * Parses CSV content and returns Pokemon pricing data.
 * Auto-detects simple (pokemon,cost) or tiered column format.
 */
export function parseCustomPricingCSV(csvContent: string): ParsedCSVResult {
  try {
    const rows = parseCSVRows(csvContent)
    if (rows.length === 0) return { success: false, error: 'CSV file is empty' }

    const headerParts = rows[0].cells.map(header => header.trim())

    // Check if this is a tiered column format (e.g. "S Tier (60), A Tier (50), ...")
    const tieredFormat = detectTieredFormat(headerParts)
    if (tieredFormat) {
      log.info('Detected tiered column CSV format')
      return parseTieredCSV(rows, tieredFormat.tierColumns, tieredFormat.bannedCol)
    }

    const headerNorm = headerParts.map(normalizeHeader)
    const pokemonColIndex = headerNorm.findIndex(h => NAME_HEADERS.includes(h))
    const costColIndex = headerNorm.findIndex(h => COST_HEADERS.includes(h))
    const tierColIndex = headerNorm.findIndex(h => TIER_HEADERS.includes(h))

    if (pokemonColIndex === -1 || (costColIndex === -1 && tierColIndex === -1)) {
      const found = headerParts.filter(Boolean).map(h => `"${h}"`).join(', ') || '(nothing)'
      const missing = pokemonColIndex === -1
        ? 'a Pokémon column ("pokemon" or "name")'
        : 'a cost column ("cost", "points", "price" or "value") or a "tier" column'
      return {
        success: false,
        error: `Invalid CSV header on row ${rows[0].line}: found ${found}, but it needs ${missing}. ` +
          'The first row should read "pokemon,cost" like the template. Tiered sheets use columns such as "S Tier (60)".'
      }
    }

    const nameHeader = headerParts[pokemonColIndex]
    const costHeader = headerParts[costColIndex >= 0 ? costColIndex : tierColIndex]
    const sources: Record<string, { name: string; line: number }> = {}

    const pricing: PokemonPricing = {}
    const errors: string[] = []
    const costs: number[] = []
    const tierCounts: Record<string, number> = {}
    const tierCosts: Record<string, number> = {}
    const unknownTiers: string[] = []

    for (let i = 1; i < rows.length; i++) {
      const { cells: parts, line } = rows[i]

      const pokemonName = parts[pokemonColIndex]
      if (!pokemonName) {
        errors.push(`Row ${line}, column "${nameHeader}": missing Pokémon name`)
        continue
      }

      const costValue = costColIndex >= 0 ? (parts[costColIndex] || '') : ''
      let tierName = tierColIndex >= 0 ? normalizeTierName(parts[tierColIndex] || '') : ''
      let cost = Number.parseInt(costValue, 10)

      // A two-column "Pokemon,Tier Points" sheet may contain S/A/B labels.
      if (Number.isNaN(cost)) {
        tierName = tierName || normalizeTierName(costValue)
        if (!tierName) {
          errors.push(`Row ${line}, column "${costHeader}": missing cost or tier (${pokemonName})`)
          continue
        }
        if (!(tierName in DEFAULT_TIER_COSTS) && !unknownTiers.includes(tierName)) {
          unknownTiers.push(tierName)
        }
        cost = DEFAULT_TIER_COSTS[tierName] ?? Math.max(0, 90 - unknownTiers.indexOf(tierName) * 10)
      }

      if (cost < 0) {
        errors.push(`Row ${line}, column "${costHeader}": "${costValue}" is negative (${pokemonName})`)
        continue
      }

      if (cost > 5000) {
        errors.push(`Row ${line}, column "${costHeader}": "${costValue}" is above the 5000 maximum (${pokemonName})`)
        continue
      }

      const normalizedName = normalizePokemonName(pokemonName)
      if (pricing[normalizedName] !== undefined) {
        errors.push(`Row ${line}, column "${nameHeader}": duplicate "${pokemonName}" (already on row ${sources[normalizedName].line})`)
        continue
      }

      pricing[normalizedName] = cost
      sources[normalizedName] = { name: pokemonName, line }
      costs.push(cost)
      if (tierName) {
        tierCounts[tierName] = (tierCounts[tierName] || 0) + 1
        tierCosts[tierName] = Math.max(tierCosts[tierName] ?? cost, cost)
      }
    }

    if (Object.keys(pricing).length === 0) {
      return {
        success: false,
        error: 'No valid Pokemon pricing found in CSV. Errors:\n' + errors.join('\n')
      }
    }

    const stats = {
      totalPokemon: Object.keys(pricing).length,
      minCost: Math.min(...costs),
      maxCost: Math.max(...costs),
      avgCost: Math.round(costs.reduce((a, b) => a + b, 0) / costs.length)
    }

    if (errors.length > 0) {
      log.warn('CSV parsing completed with warnings:', errors)
    }

    const tiers = Object.keys(tierCounts)
      .map(name => ({ name: `${name} Tier`, cost: tierCosts[name], count: tierCounts[name] }))
      .sort((a, b) => b.cost - a.cost)

    return {
      success: true,
      data: pricing,
      sources,
      tiers: tiers.length > 0 ? tiers : undefined,
      stats,
      warnings: errors.length > 0 ? errors : undefined,
      error: errors.length > 0 ? `Parsed successfully with ${errors.length} warnings` : undefined
    }
  } catch (error) {
    return {
      success: false,
      error: `Failed to parse CSV: ${error instanceof Error ? error.message : 'Unknown error'}`
    }
  }
}

/**
 * Validates a CSV file before parsing
 */
export function validateCSVFile(file: File): { valid: boolean; error?: string } {
  const name = file.name.toLowerCase()
  // Windows reports .csv as application/vnd.ms-excel or "", so check the extension first.
  if (/\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/.test(name)) {
    return {
      valid: false,
      error: 'That is a spreadsheet file, not a CSV. In Excel use File > Save As > "CSV UTF-8 (Comma delimited) (*.csv)"; in Google Sheets use File > Download > CSV. Then upload the .csv file.'
    }
  }
  const textTypes = ['text/csv', 'application/csv', 'text/plain', 'text/tab-separated-values', 'text/comma-separated-values', 'application/vnd.ms-excel']
  if (!/\.(csv|tsv|txt)$/.test(name) && !textTypes.includes(file.type)) {
    return {
      valid: false,
      error: `"${file.name}" is not a CSV file. Please upload a .csv file.`
    }
  }

  // Check file size (max 5MB)
  const maxSize = 5 * 1024 * 1024 // 5MB
  if (file.size > maxSize) {
    return {
      valid: false,
      error: 'File size too large. Maximum size is 5MB'
    }
  }

  // Check if file is empty
  if (file.size === 0) {
    return {
      valid: false,
      error: 'File is empty'
    }
  }

  return { valid: true }
}

/**
 * Reads a File object and returns its text content
 */
export async function readCSVFile(file: File): Promise<string> {
  return decodeCSVBytes(new Uint8Array(await file.arrayBuffer()))
}

/**
 * Decodes CSV bytes: UTF-16 LE/BE (Excel "Unicode Text"), UTF-8 with or without
 * BOM, falling back to Windows-1252 for legacy Excel "CSV (Comma delimited)" saves.
 */
export function decodeCSVBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * Lists parsed Pokémon whose names are not in the dex (keys made with
 * normalizePokemonName), with the file row each came from.
 */
export function findUnrecognisedPokemon(
  result: ParsedCSVResult,
  knownKeys: { has(key: string): boolean }
): { name: string; line: number }[] {
  return Object.keys(result.data ?? {})
    .filter(key => !knownKeys.has(key))
    .map(key => result.sources?.[key] ?? { name: key, line: 0 })
    .sort((a, b) => a.line - b.line)
}

/**
 * Rewrites each pricing key to the canonical key of the Pokémon its typed name
 * resolves to ("Mega Charizard Y" -> "charizardmegay"), so the server's name
 * match prices the pick. `sources` keeps the user's spelling. Names that do not
 * resolve keep their key (reported later as unrecognised). Two typed names
 * resolving to the same Pokémon keep the first and add a duplicate warning.
 */
export function canonicalizePricingKeys(
  result: ParsedCSVResult,
  resolveKey: (typedName: string) => string | undefined,
): ParsedCSVResult {
  if (!result.success || !result.data) return result
  const data: PokemonPricing = {}
  const sources: Record<string, { name: string; line: number }> = {}
  const duplicates: string[] = []

  for (const [key, cost] of Object.entries(result.data)) {
    const source = result.sources?.[key] ?? { name: key, line: 0 }
    const canonical = resolveKey(source.name) ?? key
    const first = sources[canonical]
    if (first) {
      const where = (s: { name: string; line: number }) => (s.line ? `"${s.name}" (row ${s.line})` : `"${s.name}"`)
      duplicates.push(`${where(source)} is the same Pokémon as ${where(first)}; only the first is kept`)
      continue
    }
    data[canonical] = cost
    sources[canonical] = source
  }

  if (duplicates.length === 0) return { ...result, data, sources }
  const costs = Object.values(data)
  const warnings = [...(result.warnings ?? []), ...duplicates]
  return {
    ...result,
    data,
    sources,
    warnings,
    error: `Parsed successfully with ${warnings.length} warnings`,
    stats: {
      totalPokemon: costs.length,
      minCost: Math.min(...costs),
      maxCost: Math.max(...costs),
      avgCost: Math.round(costs.reduce((a, b) => a + b, 0) / costs.length),
    },
  }
}

/**
 * Main function to process a CSV file upload
 */
export async function processCustomPricingFile(file: File): Promise<ParsedCSVResult> {
  // Validate file
  const validation = validateCSVFile(file)
  if (!validation.valid) {
    return {
      success: false,
      error: validation.error
    }
  }

  try {
    // Read file content
    const content = await readCSVFile(file)

    // Parse CSV
    return parseCustomPricingCSV(content)
  } catch (error) {
    return {
      success: false,
      error: `Failed to process file: ${error instanceof Error ? error.message : 'Unknown error'}`
    }
  }
}

/**
 * Generates a sample CSV template
 */
export function generateSampleCSV(): string {
  return `pokemon,cost
Pikachu,10
Charizard,25
Mewtwo,30
Dragonite,28
Garchomp,26
Tyranitar,24
Salamence,27
Gengar,22
Alakazam,20
Machamp,18`
}

/**
 * Downloads a sample CSV file
 */
export function downloadSampleCSV() {
  const csv = generateSampleCSV()
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'pokemon-pricing-template.csv'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Checks if a string looks like a Google Sheets URL.
 */
export function isGoogleSheetsUrl(input: string): boolean {
  return input.includes('docs.google.com/spreadsheets')
}

/**
 * Fetches CSV data from a Google Sheets URL via our proxy API route.
 * The sheet must be shared publicly ("Anyone with the link").
 */
export async function fetchGoogleSheetCSV(sheetsUrl: string): Promise<ParsedCSVResult> {
  try {
    const response = await fetch(`/api/sheets?url=${encodeURIComponent(sheetsUrl)}`)
    const data = await response.json()

    if (!response.ok) {
      return {
        success: false,
        error: data.error || `Failed to fetch Google Sheet (HTTP ${response.status})`
      }
    }

    if (!data.csv || typeof data.csv !== 'string') {
      return {
        success: false,
        error: 'No CSV data returned from Google Sheet'
      }
    }

    return parseCustomPricingCSV(data.csv)
  } catch (error) {
    return {
      success: false,
      error: `Failed to fetch Google Sheet: ${error instanceof Error ? error.message : 'Unknown error'}`
    }
  }
}
