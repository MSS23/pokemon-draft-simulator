/**
 * Tera Captains: each team declares `captainsPerTeam` drafted Pokemon, the only ones that may
 * Terastallize, within the point caps. Pure; the declaration route and the coach picker share it.
 */
import { formatPokemonName } from '@/utils/pokemon'
import { nameListed } from './names'
import type { TeraCaptainRules } from './schema'

export interface RosterMon {
  /** Pick id. */
  id: string
  name: string
  /** Points paid. */
  cost: number
}

/** Why this Pokemon cannot be a captain, or null when it can. */
export function captainIneligibleReason(rules: TeraCaptainRules, mon: RosterMon): string | null {
  const name = formatPokemonName(mon.name)
  if (nameListed(rules.ineligiblePokemon, mon.name)) return `${name} may not be a Tera Captain.`
  if (nameListed(rules.teraBannedPokemon, mon.name)) return `${name} may not Terastallize.`
  if (rules.maxPointsEach != null && mon.cost > rules.maxPointsEach) {
    return `${name} costs ${mon.cost} pts; a captain may cost ${rules.maxPointsEach} or less.`
  }
  return null
}

export interface CaptainCheck {
  /** Points the chosen captains cost together. */
  total: number
  /** Every problem with the choice; empty = valid. */
  errors: string[]
}

/** Checks a team's captain choice against the rules and its roster. */
export function checkCaptains(rules: TeraCaptainRules, roster: RosterMon[], pickIds: string[]): CaptainCheck {
  if (!rules.enabled) return { total: 0, errors: ['Tera Captains are off in this league.'] }
  const errors: string[] = []
  const chosen: RosterMon[] = []
  for (const id of new Set(pickIds)) {
    const mon = roster.find(m => m.id === id)
    if (mon) chosen.push(mon)
    else errors.push('Choose captains from your own roster.')
  }
  if (pickIds.length !== new Set(pickIds).size) errors.push('Choose each Pokémon once.')
  const total = chosen.reduce((sum, m) => sum + m.cost, 0)
  if (chosen.length !== rules.captainsPerTeam) {
    errors.push(`Choose ${rules.captainsPerTeam} Tera Captain${rules.captainsPerTeam === 1 ? '' : 's'} (${chosen.length} chosen).`)
  }
  for (const mon of chosen) {
    const reason = captainIneligibleReason(rules, mon)
    if (reason) errors.push(reason)
  }
  if (rules.maxCombinedPoints != null && total > rules.maxCombinedPoints) {
    errors.push(`Your captains cost ${total} pts together; the cap is ${rules.maxCombinedPoints}.`)
  }
  return { total, errors: [...new Set(errors)] }
}

/** "Declare your 2 Tera Captains (25 pts or less combined)". */
export function captainsHeadline(rules: TeraCaptainRules): string {
  const n = rules.captainsPerTeam
  const caps = [
    rules.maxCombinedPoints != null && `${rules.maxCombinedPoints} pts or less combined`,
    rules.maxPointsEach != null && `${rules.maxPointsEach} pts or less each`,
  ].filter(Boolean)
  return `Declare your ${n} Tera Captain${n === 1 ? '' : 's'}${caps.length ? ` (${caps.join(', ')})` : ''}`
}
