/**
 * Text and rows that leave Matchup Prep: both teams for an outside damage calc
 * (calc.pokemonshowdown.com, VGC Multi Calc) and the printable team sheet.
 *
 * Privacy: the opponent's side is species, level, your own speed read (SpeedOverride) and the
 * scouted set you put in prep (seen in completed matches, or your notes), named "Scouted".
 * Their `set` is never read here, whatever the caller passes.
 */
import { toPokePaste, type PokemonSet } from '@/lib/pokepaste-parser'
import { formatPokemonName } from '@/utils/pokemon'
import type { PrepRules, StatSystem } from './format-rules'
import type { AppliedSets } from './scouting-book'
import { readItem, type SpeedOverrides } from './speed-tiers'
import { toEvs } from './stats'
import { buildToPokemonSet, defaultBuildSet, showdownName, type BuildState } from './team-builder'
import type { PrepData, PrepMon } from './types'

/** A spread held in the format's unit, written as Showdown EVs or as Stat Points (Champions). */
function withUnit(set: PokemonSet, rules: PrepRules, unit: StatSystem): PokemonSet {
  if (unit === 'sp' && rules.statSystem === 'sp') return { ...set, statSystem: 'sp' }
  return { ...set, statSystem: undefined, evs: toEvs(rules, set.evs) as Record<string, number> }
}

const bare = (mon: PrepMon, rules: PrepRules): PokemonSet => ({ name: showdownName(mon.name), evs: {}, ivs: {}, moves: [], level: rules.level })

/** My Pokemon for a calc: the set where one exists (Build, then pasted), else species and level. */
export function myCalcText(mine: PrepMon[], rules: PrepRules, unit: StatSystem = 'ev'): string {
  return mine.map(mon => toPokePaste(mon.set ? withUnit({ ...mon.set, level: mon.set.level ?? rules.level }, rules, unit) : bare(mon, rules))).join('\n\n')
}

/** A +/- Speed nature that fits the Pokemon's better attacking stat. */
const speedNature = (mon: PrepMon, nature: 'plus' | 'minus') => {
  const physical = (mon.stats?.atk ?? 0) >= (mon.stats?.spa ?? 0)
  return nature === 'plus' ? (physical ? 'Jolly' : 'Timid') : (physical ? 'Brave' : 'Quiet')
}

/**
 * Their Pokemon for a calc: species and level, plus the scouted set you put in prep and your
 * read (Speed spread, nature, and its item, which wins unless left blank). A scouted set is labelled through the
 * nickname, "Scouted (Garchomp)": calcs show it as the set's name, and a comment line could break an import.
 */
export function theirCalcText(theirs: PrepMon[], overrides: SpeedOverrides, rules: PrepRules, unit: StatSystem = 'ev', scouted: AppliedSets = {}): string {
  return theirs.map(mon => {
    const read = overrides[mon.pickId]
    const seen = scouted[mon.pickId]
    const base: PokemonSet = seen ? {
      ...bare(mon, rules),
      nickname: read ? 'Scouted + my read' : 'Scouted',
      item: seen.item,
      ability: seen.ability,
      teraType: rules.tera ? seen.tera : undefined,
      moves: seen.moves,
    } : bare(mon, rules)
    if (!read) return toPokePaste(base)
    return toPokePaste(withUnit({
      ...base,
      item: readItem(read, base.item),
      evs: read.invest > 0 ? { spe: read.invest } : {},
      nature: read.nature === 'neutral' ? undefined : speedNature(mon, read.nature),
    }, rules, unit))
  }).join('\n\n')
}

/** Both teams, mine first, as one paste for a calc's import box. */
export function calcHandoffText(mine: PrepMon[], theirs: PrepMon[], overrides: SpeedOverrides, rules: PrepRules, unit: StatSystem = 'ev', scouted: AppliedSets = {}) {
  const my = myCalcText(mine, rules, unit)
  const their = theirCalcText(theirs, overrides, rules, unit, scouted)
  return { mine: my, theirs: their, both: [my, their].filter(Boolean).join('\n\n') }
}

export interface TeamSheetRow {
  pickId: string
  species: string
  item: string
  ability: string
  /** Only in formats with Tera. */
  tera?: string
  /** Always four entries; '' for an empty slot. */
  moves: string[]
  level: number
}

/** The chosen Build team, in bring order, as team-sheet rows. */
export function teamSheetRows(build: BuildState, roster: PrepMon[], data: PrepData | null, rules: PrepRules): TeamSheetRow[] {
  return build.chosen.flatMap(id => {
    const mon = roster.find(m => m.pickId === id)
    if (!mon) return []
    const set = buildToPokemonSet(mon, build.sets[id] ?? defaultBuildSet(mon), data, rules)
    return [{
      pickId: id,
      species: formatPokemonName(mon.name),
      item: set.item ?? '',
      ability: set.ability ?? '',
      ...(rules.tera && { tera: set.teraType ?? '' }),
      moves: Array.from({ length: 4 }, (_, i) => set.moves[i] ?? ''),
      level: rules.level,
    }]
  })
}
