/**
 * Pure builder for public/data/prep_<hash>.json (Matchup Prep movepools).
 * scripts/build-prep-data.ts fetches the Showdown data and calls these
 * functions; keeping this file free of I/O lets tests run it on fixtures.
 *
 * Champions movepools (buildPrepData) come from Showdown's Champions mod
 * (data/mods/champions/learnsets.ts), which lists the full Champions movepool of
 * every Champions species. Species missing from it fall back to the main
 * Showdown learnsets (newest generation). Gen 9 and Gen 6 movepools
 * (buildMainlinePrepData) come from the main learnsets alone.
 */

import type { BaseStats } from '../../src/lib/matchup-calc'
import type { PrepData, PrepLearnset, PrepMove, PrepSpeciesOverride } from '../../src/lib/prep/types'
import { toId } from '../../src/lib/prep/ids'

export type { PrepData, PrepLearnset, PrepMove }
export { toId }

/** Showdown pokedex.json entry (only the fields used here). */
export interface SdSpecies {
  name: string
  baseSpecies?: string
  changesFrom?: string
  prevo?: string
  /** "Mega", "Alola"...: set on every form that is not the default one. */
  forme?: string
  /** Set on forms that are their base species plus an item or an in-battle change (Zacian-Crowned). */
  requiredItem?: string
  battleOnly?: string | string[]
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

/** Scalar fields a mod changes on a move (e.g. Champions' Apple Acid 80 -> 90 BP). */
export type MoveOverrides = Record<string, Partial<Pick<SdMove, 'basePower' | 'accuracy' | 'priority' | 'category'>>>

/** PokeAPI form names that Showdown spells differently. */
const RENAMES: [RegExp, string][] = [
  [/-female\b/, 'f'],
  [/-male\b/, ''],
  [/-battle-bond\b/, '-bond'],
  [/-breed\b/, ''],
  [/-plumage\b/, ''],
]

/** Champions' Floette (and Mega Floette) is the Eternal Flower form. */
const CHAMPIONS_RENAMES: [RegExp, string][] = [...RENAMES, [/^floette(?=$|-mega$)/, 'floette-eternal']]

/**
 * Showdown ids to try for an app name, most specific first: the full name,
 * then with trailing parts dropped ("aegislash-shield" -> "aegislash",
 * "charizard-mega-y" -> "charizardmega" -> "charizard").
 */
export function candidateIds(appName: string, renames = CHAMPIONS_RENAMES): string[] {
  let name = appName.toLowerCase()
  for (const [re, to] of renames) name = name.replace(re, to)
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

/** Parse the basePower / accuracy / priority / category overrides in a mod's moves.ts (data/mods/champions, gen8, gen7, gen6). */
export function parseMoveOverrides(source: string): MoveOverrides {
  const out: MoveOverrides = {}
  let move: string | null = null
  for (const line of source.split(/\r?\n/)) {
    const entry = /^\t([a-z0-9]+): \{$/.exec(line)
    if (entry) {
      move = entry[1]
      continue
    }
    const field = /^\t\t(basePower|accuracy|priority|category): (-?\d+|true|"\w+"),?$/.exec(line)
    if (field && move) {
      const value = JSON.parse(field[2]) as number | true | string
      out[move] = { ...out[move], [field[1]]: value }
    }
  }
  return out
}

/** Base stats and abilities an older generation's mod changes on a species. */
export type SpeciesOverrides = Record<string, PrepSpeciesOverride>

/** Parse the baseStats / abilities overrides in a mod's pokedex.ts (data/mods/gen8, gen7, gen6), by Showdown id. */
export function parseSpeciesOverrides(source: string): SpeciesOverrides {
  const out: SpeciesOverrides = {}
  let species: string | null = null
  for (const line of source.split(/\r?\n/)) {
    const entry = /^\t([a-z0-9]+): \{$/.exec(line)
    if (entry) {
      species = entry[1]
      continue
    }
    const field = /^\t\t(baseStats|abilities): \{(.*)\},?$/.exec(line)
    if (!field || !species) continue
    if (field[1] === 'baseStats') {
      const stats = Object.fromEntries([...field[2].matchAll(/(\w+): (\d+)/g)].map(m => [m[1], Number(m[2])])) as unknown as BaseStats
      out[species] = { ...out[species], stats }
    } else {
      out[species] = { ...out[species], abilities: [...field[2].matchAll(/"([^"]+)"/g)].map(m => m[1]) }
    }
  }
  return out
}

/** Mod overrides for one generation: each mod inherits from the next newer one, so pass them newest first. */
export function mergeOverrides<T extends object>(newestFirst: Record<string, T>[]): Record<string, T> {
  const out: Record<string, T> = {}
  for (const mod of newestFirst) for (const [id, o] of Object.entries(mod)) out[id] = { ...out[id], ...o }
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
    category: o.category ?? m.category,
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
 * every pre-evolution. Kept to the newest generation present, or with `oldGen` to
 * every move learnable from Gen 3 up to that generation (older moves transfer up).
 */
function mainMovepool(id: string, dex: Record<string, SdSpecies>, learnsets: SdLearnsets, oldGen?: number): { gen: number; moves: string[] } {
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
    else if ((!learnsets[cur]?.learnset || sp.requiredItem || sp.battleOnly) && sp.baseSpecies) queue.push(toId(sp.baseSpecies))
    if (sp.prevo) queue.push(toId(sp.prevo))
  }
  const movesIn = (ok: (gen: number) => boolean) =>
    [...sources.entries()].filter(([, list]) => list.some((s) => ok(Number(s[0])))).map(([m]) => m)
  if (oldGen) return { gen: oldGen, moves: movesIn((g) => g >= 3 && g <= oldGen) }
  let gen = 0
  for (const list of sources.values()) for (const s of list) gen = Math.max(gen, Number(s[0]) || 0)
  return { gen, moves: movesIn((g) => g === gen) }
}

type Picked = { sdId: string; from: PrepLearnset['from']; moves: string[] }

/** Collects movepools into a PrepData: sorted moves, the move table, unresolved names and unknown moves. */
function collector(tables: { moves: Record<string, SdMove>; moveOverrides: MoveOverrides; shortDescs: Record<string, string> }) {
  const data: PrepData = { version: 1, moves: {}, learnsets: {}, unresolved: [], unknownMoves: [] }
  const unknown = new Set<string>()
  const addMove = (m: string) => { data.moves[m] ??= toPrepMove(tables.moves[m], tables.moveOverrides[m], tables.shortDescs[m]) }
  return {
    data,
    addMove,
    add(appName: string, picked: Picked | null, approximated = false) {
      if (!picked) {
        data.unresolved.push(appName)
        return
      }
      const known = picked.moves.filter((m) => {
        if (tables.moves[m]) return true
        unknown.add(m)
        return false
      }).sort()
      data.learnsets[appName] = { from: picked.from, sdId: picked.sdId, moves: known, ...(approximated ? { approximated: true as const } : {}) }
      known.forEach(addMove)
    },
    finish(): PrepData {
      data.unresolved.sort()
      data.unknownMoves = [...unknown].sort()
      return data
    },
  }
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
  const { dex, learnsets, championsLearnsets } = input
  const out = collector(input)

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

    let picked: Picked | null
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
    // Approximated = the exact form has a movepool of its own upstream, but another form's was used.
    const approximated = !!picked && picked.sdId !== exact && !(exact in championsLearnsets) && Boolean(learnsets[exact]?.learnset)
    out.add(appName, picked, approximated)
  }
  return out.finish()
}

/**
 * Mainline movepools. Gen 9: a species' Gen 9 moves, or its newest generation when it
 * is not in Gen 9 (recorded as `from`). Gen 6: only species and forms that existed then
 * (`existsIn`), with everything learnable from Gen 3 to 6, plus the base stats and
 * abilities that later generations changed.
 */
export function buildMainlinePrepData(input: {
  gen: 6 | 9
  appNames: string[]
  dex: Record<string, SdSpecies>
  learnsets: SdLearnsets
  moves: Record<string, SdMove>
  moveOverrides: MoveOverrides
  shortDescs: Record<string, string>
  speciesOverrides?: SpeciesOverrides
  /** Whether a Showdown form id existed in this generation; default: all did. */
  existsIn?: (sdId: string) => boolean
}): PrepData {
  const { gen, dex, learnsets, speciesOverrides = {}, existsIn = () => true } = input
  const out = collector(input)
  const species: Record<string, PrepSpeciesOverride> = {}

  for (const appName of input.appNames) {
    const ids = candidateIds(appName, RENAMES)
    const exact = ids.find((id) => dex[id]) ?? ids[0]
    // A Mega Showdown spells differently falls through to its base species, so check the name too.
    const form = dex[exact]?.forme ?? (appName.includes('-mega') ? 'Mega' : undefined)
    if (form && !existsIn(dex[exact]?.forme ? exact : ids[0])) continue
    const pools = ids.map((id) => ({ sdId: id, ...mainMovepool(id, dex, learnsets, gen === 9 ? undefined : gen) }))
    const found = pools.find((p) => p.moves.length)
    out.add(appName, found ? { sdId: found.sdId, from: `gen${found.gen}`, moves: found.moves } : null)
    if (speciesOverrides[exact]) species[appName] = speciesOverrides[exact]
  }

  // Pasted "Hidden Power Ice" resolves to its typed entry; movepools list only Hidden Power.
  if (gen === 6) Object.keys(input.moves).filter((m) => m.startsWith('hiddenpower')).sort().forEach(out.addMove)
  return { ...out.finish(), ...(Object.keys(species).length ? { species } : {}) }
}
