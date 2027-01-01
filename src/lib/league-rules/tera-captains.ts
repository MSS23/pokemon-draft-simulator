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

export interface CaptainWindow {
  /** `replace`: after the deadline, only for captains that left the team. */
  state: 'open' | 'replace' | 'closed'
  /** Declared captains still on the roster. After the deadline they all stay. */
  kept: string[]
  /** Declared captains that were traded or dropped. */
  departed: string[]
  /** `replace` only: how many captains may be named now. */
  slots: number
}

/** What a coach may still change about their captains at `now`. `declared`: the saved pick ids. */
export function captainWindow(rules: TeraCaptainRules, roster: readonly Pick<RosterMon, 'id'>[], declared: readonly string[], now: number): CaptainWindow {
  const onTeam = new Set(roster.map(m => m.id))
  const kept = declared.filter(id => onTeam.has(id))
  const departed = declared.filter(id => !onTeam.has(id))
  if (!rules.declarationDeadline || now <= Date.parse(rules.declarationDeadline)) return { state: 'open', kept, departed, slots: 0 }
  const slots = Math.max(0, Math.min(declared.length, rules.captainsPerTeam) - kept.length)
  // An empty roster has nobody to name, and on the page it also means the picks did not load.
  return slots > 0 && roster.length > 0 ? { state: 'replace', kept, departed, slots } : { state: 'closed', kept, departed, slots: 0 }
}

export interface CaptainChange extends CaptainCheck {
  window: CaptainWindow
  /** What to save when `errors` is empty. */
  pickIds: string[]
}

/** Checks a coach's whole choice (`pickIds`) against the deadline, the rules and the roster. */
export function checkCaptainChange(rules: TeraCaptainRules, roster: RosterMon[], declared: readonly string[], pickIds: string[], now: number): CaptainChange {
  const window = captainWindow(rules, roster, declared, now)
  if (!rules.enabled || window.state === 'open') return { window, pickIds, ...checkCaptains(rules, roster, pickIds) }
  if (window.state === 'closed') return { window, pickIds, total: 0, errors: ['Tera Captain declarations are closed.'] }

  const { kept, departed, slots } = window
  const added = new Set(pickIds.filter(id => !kept.includes(id))).size
  const errors: string[] = []
  if (kept.some(id => !pickIds.includes(id))) errors.push('Your other captains stay. You can only replace a captain that left your team.')
  if (added < 1 || added > slots) errors.push(slots === 1 ? 'Choose 1 replacement.' : `Choose 1 to ${slots} replacements.`)
  // One at a time is allowed: with two open slots, the caps may leave room for one Pokemon only.
  const check = checkCaptains({ ...rules, captainsPerTeam: new Set(pickIds).size }, roster, pickIds)
  return {
    window,
    // A departed captain's id holds the slot that is still open.
    pickIds: [...pickIds, ...departed.slice(0, Math.max(0, slots - added))],
    total: check.total,
    errors: [...errors, ...check.errors],
  }
}

/** True when some Pokemon on the roster can fill an open slot next to the captains that stay. */
export function canReplaceCaptain(rules: TeraCaptainRules, roster: RosterMon[], kept: readonly string[]): boolean {
  return roster.some(m => !kept.includes(m.id)
    && checkCaptains({ ...rules, captainsPerTeam: kept.length + 1 }, roster, [...kept, m.id]).errors.length === 0)
}
