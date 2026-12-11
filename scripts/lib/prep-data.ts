/**
 * Pure builder for public/data/prep_<hash>.json (Matchup Prep movepools).
 * scripts/build-prep-data.ts fetches the Showdown data and calls these
 * functions; keeping this file free of I/O lets tests run it on fixtures.
 *
 * Movepools come from Showdown's Champions mod (data/mods/champions/learnsets.ts),
 * which lists the full Champions movepool of every Champions species. Species
 * missing from it fall back to the main Showdown learnsets (newest generation).
 */

import type { PrepData, PrepLearnset, PrepMove } from '../../src/lib/prep/types'

export type { PrepData, PrepLearnset, PrepMove }

/** Showdown pokedex.json entry (only the fields used here). */
export interface SdSpecies {
  name: string
  baseSpecies?: string
  changesFrom?: string
  prevo?: string
}

/** Showdown moves.json entry (only the fields used here). */
export interface SdMove {
  name: string
  type: string
  category: 'Physical' | 'Special' | 'Status'
  basePower: number
  accuracy: number | true
  priority: number
  target: string
  flags?: Record<string, number>
  multihit?: number | number[]
}

/** move id -> sources such as "9M" or "8L20". */
export type SdLearnset = Record<string, string[]>
export type SdLearnsets = Record<string, { learnset?: SdLearnset }>

/** Scalar fields the Champions mod changes on a move (e.g. Apple Acid 80 -> 90 BP). */
export type MoveOverrides = Record<string, Partial<Pick<SdMove, 'basePower' | 'accuracy' | 'priority'>>>

/** Showdown id: lower case, letters and digits only. */
export const toId = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** PokeAPI form names that Showdown spells differently. */
const RENAMES: [RegExp, string][] = [
  [/-female\b/, 'f'],
  [/-male\b/, ''],
  [/-battle-bond\b/, '-bond'],
  [/-breed\b/, ''],
  [/-plumage\b/, ''],
  // Champions' Floette (and Mega Floette) is the Eternal Flower form.
  [/^floette(?=$|-mega$)/, 'floette-eternal'],
]

/**
 * Showdown ids to try for an app name, most specific first: the full name,
 * then with trailing parts dropped ("aegislash-shield" -> "aegislash",
 * "charizard-mega-y" -> "charizardmega" -> "charizard").
 */
export function candidateIds(appName: string): string[] {
  let name = appName.toLowerCase()
  for (const [re, to] of RENAMES) name = name.replace(re, to)
  const parts = name.split('-')
  const out: string[] = []
  for (let n = parts.length; n >= 1; n -= 1) {
    const id = toId(parts.slice(0, n).join('-'))
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/**
 * Parse Showdown's data/mods/champions/learnsets.ts without evaluating it.
 * The file is a plain object literal: one `\tspecies: {` line per entry and
 * one `\t\t\tmove: ["9M"],` line per move. An empty entry (`\tgreninjabond: {},`)
 * means the form is in Champions with its base species' movepool; it is kept
 * as an empty list.
 */
export function parseChampionsLearnsets(source: string): Record<string, SdLearnset> {
  const out: Record<string, SdLearnset> = {}
  let species: string | null = null
  for (const line of source.split(/\r?\n/)) {
    const entry = /^\t([a-z0-9]+): \{(\},?)?$/.exec(line)
    if (entry) {
      species = entry[1]
      out[species] = {}
      continue
    }
    const move = /^\t\t\t([a-z0-9]+): \[([^\]]*)\],?$/.exec(line)
    if (move && species) out[species][move[1]] = move[2].split(',').map((s) => s.trim().replace(/"/g, '')).filter(Boolean)
  }
  return out
}

/** Parse the basePower / accuracy / priority overrides in data/mods/champions/moves.ts. */
export function parseChampionsMoveOverrides(source: string): MoveOverrides {
  const out: MoveOverrides = {}
  let move: string | null = null
  for (const line of source.split(/\r?\n/)) {
    const entry = /^\t([a-z0-9]+): \{$/.exec(line)
    if (entry) {
      move = entry[1]
      continue
    }
    const field = /^\t\t(basePower|accuracy|priority): (-?\d+|true),?$/.exec(line)
    if (field && move) {
      const value = field[2] === 'true' ? true : Number(field[2])
      out[move] = { ...out[move], [field[1]]: value }
    }
  }
  return out
}

/** Parse the `shortDesc` of each move in Showdown's data/text/moves.ts (moves.json has no text). */
export function parseMoveShortDescs(source: string): Record<string, string> {
  const out: Record<string, string> = {}
  let move: string | null = null
  for (const line of source.split(/\r?\n/)) {
    const entry = /^\t([a-z0-9]+): \{$/.exec(line)
    if (entry) {
      move = entry[1]
      continue
    }
    const text = /^\t\tshortDesc: (".*"),?$/.exec(line)
    if (text && move) {
      try {
        out[move] = JSON.parse(text[1]) as string
      } catch {
        out[move] = text[1].slice(1, -1)
      }
    }
  }
  return out
}

function toPrepMove(m: SdMove, o: MoveOverrides[string] = {}, shortDesc = ''): PrepMove {
  const multihit = m.multihit === undefined
    ? undefined
    : (Array.isArray(m.multihit) ? [m.multihit[0], m.multihit[1]] : [m.multihit, m.multihit]) as [number, number]
  const accuracy = o.accuracy ?? m.accuracy
  return {
    name: m.name,
    type: m.type,
    category: m.category,
    basePower: o.basePower ?? m.basePower,
    accuracy: accuracy === true ? null : accuracy,
    priority: o.priority ?? m.priority,
    spread: m.target === 'allAdjacent' || m.target === 'allAdjacentFoes',
    contact: Boolean(m.flags?.contact),
    ...(multihit ? { multihit } : {}),
    shortDesc,
  }
}

/**
 * Main-learnset movepool: own list, plus the species it changes from (Rotom-Wash
 * lists only Hydro Pump) or its base species when it has no list (Megas), plus
 * every pre-evolution. Kept to the newest generation present.
 */
function mainMovepool(id: string, dex: Record<string, SdSpecies>, learnsets: SdLearnsets): { gen: number; moves: string[] } {
  const sources = new Map<string, string[]>()
  const seen = new Set<string>()
  const queue = [id]
  while (queue.length) {
    const cur = queue.shift()!
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const [move, list] of Object.entries(learnsets[cur]?.learnset ?? {})) {
      sources.set(move, [...(sources.get(move) ?? []), ...list])
    }
    const sp = dex[cur]
    if (!sp) continue
    if (sp.changesFrom) queue.push(toId(sp.changesFrom))
    else if (!learnsets[cur]?.learnset && sp.baseSpecies) queue.push(toId(sp.baseSpecies))
    if (sp.prevo) queue.push(toId(sp.prevo))
  }
  let gen = 0
  for (const list of sources.values()) for (const s of list) gen = Math.max(gen, Number(s[0]) || 0)
  const moves = [...sources.entries()].filter(([, list]) => list.some((s) => Number(s[0]) === gen)).map(([m]) => m)
  return { gen, moves }
}

export function buildPrepData(input: {
  appNames: string[]
  dex: Record<string, SdSpecies>
  learnsets: SdLearnsets
  championsLearnsets: Record<string, SdLearnset>
  moves: Record<string, SdMove>
  moveOverrides: MoveOverrides
  shortDescs: Record<string, string>
}): PrepData {
  const { dex, learnsets, championsLearnsets, moves, moveOverrides, shortDescs } = input
  const result: PrepData = { version: 1, moves: {}, learnsets: {}, unresolved: [], unknownMoves: [] }
  const unknown = new Set<string>()

  for (const appName of input.appNames) {
    const ids = candidateIds(appName)
    const exact = ids[0]
    const champMoves = (id: string) => Object.keys(championsLearnsets[id] ?? {})
    const main = (id: string) => {
      const { gen, moves: list } = mainMovepool(id, dex, learnsets)
      return list.length ? { sdId: id, from: `gen${gen}` as const, moves: list } : null
    }
    const champ = (from: number) => {
      const id = ids.slice(from).find((c) => champMoves(c).length)
      return id ? { sdId: id, from: 'champions' as const, moves: champMoves(id) } : null
    }

    let picked: { sdId: string; from: PrepLearnset['from']; moves: string[] } | null
    if (exact in championsLearnsets) {
      // In Champions; an empty entry means "same movepool as the base species".
      picked = champ(0)
    } else if (learnsets[exact]?.learnset) {
      // A form with its own movepool upstream but not in Champions (Galarian Farfetch'd): its own list beats the base species'.
      picked = main(exact)
    } else {
      // Megas and default-form names ("aegislash-shield"): the base species' Champions movepool.
      picked = champ(1) ?? ids.map(main).find(Boolean) ?? null
    }
    if (!picked) {
      result.unresolved.push(appName)
      continue
    }

    const known = picked.moves.filter((m) => {
      if (moves[m]) return true
      unknown.add(m)
      return false
    }).sort()
    // Approximated = the exact form has a movepool of its own upstream, but another form's was used.
    const approximated = picked.sdId !== exact && !(exact in championsLearnsets) && Boolean(learnsets[exact]?.learnset)
    result.learnsets[appName] = { from: picked.from, sdId: picked.sdId, moves: known, ...(approximated ? { approximated: true as const } : {}) }
    for (const m of known) result.moves[m] ??= toPrepMove(moves[m], moveOverrides[m], shortDescs[m])
  }

  result.unresolved.sort()
  result.unknownMoves = [...unknown].sort()
  return result
}
