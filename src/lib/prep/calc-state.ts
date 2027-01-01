/**
 * Saved state of the Damage calc tab. Apart from the tab, because PrepWorkspace reads and writes it
 * on every visit while the calculator itself loads only when its tab opens.
 */
import type { StatKey } from '@/lib/matchup-calc'
import type { BattleState } from './battle-conditions'
import type { Weather } from './field'
import type { Investment, PrepRules, StatSystem } from './format-rules'
import { readSpread, type Spread } from './team-builder'
import type { PrepMon } from './types'

/** The six stats in editor order. */
export const STATS: { key: StatKey; label: string }[] = [
  { key: 'hp', label: 'HP' }, { key: 'atk', label: 'Atk' }, { key: 'def', label: 'Def' },
  { key: 'spa', label: 'SpA' }, { key: 'spd', label: 'SpD' }, { key: 'spe', label: 'Spe' },
]

export interface CalcSideState extends Spread {
  buildStats?: string
  /** Local experiment, valid until the linked set changes its item. */
  itemTest?: { source: string; value: string }
  pickId: string
  nature: string
  ability: string
  /** Stages on the attacking stat (attacker) or the defending stat (defender). */
  boost: number
  /** Set while Terastallized (formats with Tera only). */
  tera?: string
}

export interface CalcState {
  battle?: BattleState
  /** The unit the spreads were saved in; missing = Stat Points (older saves). */
  statSystem?: StatSystem
  attacker?: CalcSideState
  defender?: CalcSideState
  buildMoves?: string
  preferredPick?: string
  moveId?: string
  /** 'auto' follows Drought, Drizzle, Sand Stream and Snow Warning on the field. */
  weather: 'auto' | 'none' | Weather
  /** Unset: follow the move (spread moves get x0.75 in doubles). */
  spread?: boolean
}

/** Read new defaults from the shared team, leaving the opponent and field intact. */
export function calcAfterImport(state: CalcState, importedIds: string[], myIds = importedIds): CalcState {
  if (!importedIds.length) return state
  const swapped = state.attacker && !myIds.includes(state.attacker.pickId)
  const own = swapped ? state.defender : state.attacker
  const preferredPick = own && importedIds.includes(own.pickId) ? own.pickId : importedIds[0]
  if (swapped) return { ...state, preferredPick, defender: undefined }
  return {
    ...state, preferredPick, attacker: undefined, moveId: undefined, spread: undefined,
    defender: state.defender && myIds.includes(state.defender.pickId) ? undefined : state.defender,
  }
}

/** Any stored value -> a calc state under these rules: spreads converted to the format's unit, Tera and weather it lacks dropped. */
export function readCalc(raw: unknown, rules: PrepRules): CalcState {
  const s = (raw && typeof raw === 'object' ? raw : {}) as CalcState
  const from: StatSystem = s.statSystem === 'ev' ? 'ev' : 'sp'
  const side = (v: (CalcSideState & { sp?: unknown }) | undefined): CalcSideState | undefined => v && typeof v === 'object' ? {
    pickId: String(v.pickId),
    buildStats: v.buildStats,
    itemTest: typeof v.itemTest?.value === 'string' && typeof v.itemTest.source === 'string' ? v.itemTest : undefined,
    ...readSpread(v, from, rules),
    nature: String(v.nature ?? 'Serious'),
    ability: String(v.ability ?? ''),
    boost: Number(v.boost) || 0,
    ...(rules.tera && v.tera && { tera: v.tera }),
  } : undefined
  return {
    ...s,
    statSystem: rules.statSystem,
    attacker: side(s.attacker),
    defender: side(s.defender),
    weather: s.weather === 'Snow' || s.weather === 'Hail' ? rules.snow : s.weather ?? 'auto',
  }
}

// Calc experiments remain valid until the corresponding Build fields change.
export function buildStats(mon: PrepMon) {
  const set = mon.fromBuild && mon.set
  return set ? JSON.stringify([set.nature, set.ability, ...STATS.map(({ key }) => set.evs[key] ?? 0)]) : undefined
}

export function heldItem(mon: PrepMon, state: CalcSideState) {
  const source = mon.set?.item ?? ''
  return state.itemTest?.source === source ? state.itemTest.value : source
}

export function currentSide(saved: CalcSideState | undefined, mon: PrepMon, role: 'attacker' | 'defender', rules: PrepRules) {
  if (saved?.pickId !== mon.pickId) return defaultSide(mon, role, rules)
  if (saved.buildStats === buildStats(mon)) return saved
  return { ...defaultSide(mon, role, rules), boost: saved.boost, tera: saved.tera, itemTest: saved.itemTest }
}

/** The Build or pasted set when there is one, otherwise max offence (attacker) or max bulk (defender). */
export function defaultSide(mon: PrepMon, role: 'attacker' | 'defender', rules: PrepRules): CalcSideState {
  const ability = mon.set?.ability ?? mon.abilities[0] ?? ''
  if (mon.set) {
    const invest = Object.fromEntries(Object.entries(mon.set.evs).filter(([, v]) => v > 0)) as Investment
    return { pickId: mon.pickId, buildStats: buildStats(mon), invest, nature: mon.set.nature ?? 'Serious', ability, boost: 0 }
  }
  if (role === 'defender') return { pickId: mon.pickId, invest: rules.spreads.bulk, nature: 'Serious', ability, boost: 0 }
  const physical = (mon.stats?.atk ?? 0) >= (mon.stats?.spa ?? 0)
  return {
    pickId: mon.pickId,
    invest: physical ? rules.spreads.physical : rules.spreads.special,
    nature: physical ? 'Adamant' : 'Modest',
    ability,
    boost: 0,
  }
}
