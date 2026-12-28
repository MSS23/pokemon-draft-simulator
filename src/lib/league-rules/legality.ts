/**
 * League legality of one Pokemon's set (Build tab, pasted Showdown teams, closed team sheets):
 * complex bans and Tera Captains. Pure. Callers show the lines; nothing here blocks an import
 * or the closed-team-sheet autofill.
 */
import { formatPokemonName } from '@/utils/pokemon'
import { nameListed, ruleValueKey } from './names'
import type { BanTarget, ComplexBan, LeagueRules } from './schema'

export interface SetUnderReview {
  /** Species or pick name, in any spelling ruleNameKey understands. */
  species: string
  ability?: string
  item?: string
  /** Move names or Showdown ids. */
  moves: string[]
  /** Empty or missing = does not Terastallize. */
  teraType?: string
}

const VERB: Record<BanTarget, string> = {
  move: 'use the move',
  ability: 'have the ability',
  item: 'hold the item',
  tera: 'Terastallize into',
}

const orList = (values: string[]) =>
  values.length <= 1 ? values.join('') : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`
const andList = (values: string[]) =>
  values.length <= 1 ? values.join('') : `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`

/** "No Pokémon may use the move Last Respects", "Cinderace may not have the ability Libero". */
export function describeBan(ban: ComplexBan): string {
  const who = ban.scope.kind === 'all' ? 'No Pokémon may' : `${andList(ban.scope.names.map(formatPokemonName))} may not`
  return `${who} ${VERB[ban.target]} ${orList(ban.values)}`
}

const setValues = (set: SetUnderReview, target: BanTarget): string[] =>
  target === 'move' ? set.moves
    : target === 'ability' ? (set.ability ? [set.ability] : [])
    : target === 'item' ? (set.item ? [set.item] : [])
    : set.teraType ? [set.teraType] : []

/** Complex bans this set breaks, as one sentence each ("Cinderace may not have the ability Libero."). */
export function banViolations(bans: ComplexBan[], set: SetUnderReview): string[] {
  const name = formatPokemonName(set.species)
  const out: string[] = []
  for (const ban of bans) {
    if (ban.scope.kind === 'pokemon' && !nameListed(ban.scope.names, set.species)) continue
    const used = new Set(setValues(set, ban.target).map(ruleValueKey))
    for (const value of ban.values) {
      if (!used.has(ruleValueKey(value))) continue
      out.push(ban.scope.kind === 'all'
        ? `No Pokémon may ${VERB[ban.target]} ${value} (${name}).`
        : `${name} may not ${VERB[ban.target]} ${value}.`)
    }
  }
  return out
}

/**
 * Every league rule this set breaks: complex bans, then Tera Captains (only declared captains
 * may Terastallize, never into a banned type or as a Tera-banned Pokemon).
 * `isCaptain`: the Pokemon is one of its team's declared captains.
 */
export function setViolations(rules: LeagueRules, set: SetUnderReview, isCaptain: boolean): string[] {
  const out = banViolations(rules.complexBans, set)
  const tera = rules.teraCaptains
  if (tera.enabled && set.teraType) {
    const name = formatPokemonName(set.species)
    if (nameListed(tera.teraBannedPokemon, set.species)) out.push(`${name} may not Terastallize.`)
    else if (!isCaptain) out.push(`${name} is not a declared Tera Captain, so it may not Terastallize.`)
    const type = tera.teraBannedTypes.find(t => ruleValueKey(t) === ruleValueKey(set.teraType!))
    if (type) out.push(`Tera ${type} is banned in this league.`)
  }
  return out
}

/** True when any power-rule can flag a set (so callers can skip the work for ordinary leagues). */
export const hasSetRules = (rules: LeagueRules): boolean => rules.complexBans.length > 0 || rules.teraCaptains.enabled

/**
 * League rule problems in a Showdown paste, one line each. `captainNames`: the team's declared
 * captains (pick names). Used for the own-team paste in closed team sheets: the paste is still
 * filled in and imported; these lines only flag it.
 */
export function pasteViolations(sets: ReadonlyArray<{ name: string; ability?: string; item?: string; moves: string[]; teraType?: string }>, rules: LeagueRules, captainNames: readonly string[]): string[] {
  if (!hasSetRules(rules)) return []
  return sets.flatMap(set => setViolations(rules, { species: set.name, ability: set.ability, item: set.item, moves: set.moves, teraType: set.teraType }, nameListed(captainNames, set.name)))
}
