/**
 * Final stats and spreads under a format's rules (format-rules.ts): Champions Stat Points
 * or EVs, at the format's level, IVs 31.
 *
 * At level 50, n SP gives exactly the stat of 8n - 4 EVs (0 -> 0, 32 -> 252), so one
 * conversion serves stats, the damage calc and Showdown pastes.
 */
// The data files one by one: the package's index also loads every species and move (about 110 KB),
// which only the damage calc needs.
import { Abilities } from '@smogon/calc/dist/data/abilities'
import { Natures } from '@smogon/calc/dist/data/natures'
import { Types } from '@smogon/calc/dist/data/types'
import type { BaseStats, StatKey } from '@/lib/matchup-calc'
import type { Investment, PrepRules, StatSystem } from './format-rules'

/** Showdown EVs -> Stat Points: floor((EV + 4) / 8), 0-32. 252 -> 32, 4 -> 1. */
export const evToSp = (ev: number): number => Math.max(0, Math.min(32, Math.floor((Math.max(0, ev) + 4) / 8)))
/** Stat Points -> Showdown EVs: 0 -> 0, 32 -> 252, else SP x 8 - 4. evToSp(spToEv(n)) === n for 0-32. */
export const spToEv = (sp: number): number => (sp <= 0 ? 0 : sp >= 32 ? 252 : sp * 8 - 4)

const mapStats = (inv: Investment, fn: (v: number) => number): Investment =>
  Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, fn(v ?? 0)]))

export const investedTotal = (inv: Investment): number => Object.values(inv).reduce((n, v) => n + (v ?? 0), 0)

/** Exact level-50 equivalents. Never trim the smallest stat to fit a budget here. */
export const equivalentSpread = (inv: Investment, from: StatSystem): Investment =>
  mapStats(inv, from === 'ev' ? evToSp : spToEv)

/** A spread in the format's unit -> EVs, for the calc and for export. */
export const toEvs = (rules: PrepRules, inv: Investment): Partial<BaseStats> =>
  rules.statSystem === 'sp' ? equivalentSpread(inv, 'sp') : inv

/**
 * A spread saved under one stat system, read under these rules. A legal 66 SP spread can come
 * to 512 or 516 EVs, so the smallest stat gives up the excess (4 or 8 EVs) to stay legal.
 * EV -> SP loses EVs too, unless each one is 0 or 8n - 4 (252 and 4 are), but never goes over 66 SP.
 * So the result is for display and the calc: saved state keeps the source spread (readSpread).
 */
export function convertInvestment(inv: Investment, from: StatSystem, rules: PrepRules): Investment {
  if (from === rules.statSystem) return inv
  if (rules.statSystem === 'sp') return mapStats(inv, evToSp)
  const evs = mapStats(inv, spToEv)
  const over = investedTotal(evs) - rules.total
  if (over > 0 && investedTotal(inv) <= 66) {
    const [stat, v] = Object.entries(evs).filter(([, n]) => n! > 0).sort(([, a], [, b]) => a! - b!)[0]
    evs[stat as StatKey] = v! - Math.ceil(over / 4) * 4
  }
  return evs
}

/** The stat shown in game: base, investment in the format's unit, nature multiplier. */
export function computeStat(rules: PrepRules, stat: StatKey, base: number, invest = 0, nature: 0.9 | 1 | 1.1 = 1): number {
  if (stat === 'hp' && base === 1) return 1
  const ev = rules.statSystem === 'sp' ? spToEv(invest) : invest
  const core = Math.floor(((2 * base + rules.iv + Math.floor(ev / 4)) * rules.level) / 100)
  if (stat === 'hp') return core + rules.level + 10
  // Integer percent avoids float error such as 110 * 1.1 = 121.00000000000001.
  const pct = nature === 1.1 ? 110 : nature === 0.9 ? 90 : 100
  return Math.floor(((core + 5) * pct) / 100)
}

const NATURES = new Natures()
const ABILITIES = new Abilities(9)

export const findNature = (name: string) => NATURES.get(name.toLowerCase() as never)

/** Nature multiplier on one stat: 1.1, 1 or 0.9. Unknown or missing nature is neutral. */
export function natureMod(nature: string | undefined, stat: StatKey): 0.9 | 1 | 1.1 {
  const n = nature ? findNature(nature) : undefined
  if (!n || stat === 'hp') return 1
  if (n.plus === stat && n.minus !== stat) return 1.1
  if (n.minus === stat && n.plus !== stat) return 0.9
  return 1
}

/** Why a spread is illegal, or null: whole numbers up to the format's cap per stat and in total. */
export function spreadError(rules: Pick<PrepRules, 'perStat' | 'total' | 'units'>, inv: Investment): string | null {
  for (const [stat, v] of Object.entries(inv)) {
    if (!Number.isInteger(v) || v! < 0) return `${stat.toUpperCase()} must be a whole number of 0 or more`
    if (v! > rules.perStat) return `${stat.toUpperCase()} is ${v}; the most per stat is ${rules.perStat}`
  }
  const total = investedTotal(inv)
  return total > rules.total ? `${total} ${rules.units} used; the most is ${rules.total}` : null
}

/** The calc's spelling of an ability ("Well Baked Body" -> "Well-Baked Body"); unknown names pass through. */
export const abilityName = (ability: string): string =>
  ABILITIES.get(ability.toLowerCase().replace(/[^a-z0-9]/g, '') as never)?.name ?? ability

/** All 25 natures by name (the same in every generation here). */
export const NATURE_NAMES: string[] = [...NATURES].map(n => n.name).sort()

/** Tera types, for the Build and calc pickers. */
export const TERA_TYPES: string[] = [...new Types(9)].map(t => t.name).filter(t => t !== '???').sort()
