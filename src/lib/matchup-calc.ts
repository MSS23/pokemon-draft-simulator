/**
 * Pure helpers for the league matchup document: level-50 stats and a damage
 * range. The maths is @smogon/calc (Gen 9 mechanics); base stats and types
 * come from the caller, so forms and Megas the library does not know still work.
 */
import { calcStat, calculate, Generations, Move, Pokemon } from '@smogon/calc'

export interface BaseStats {
  hp: number
  atk: number
  def: number
  spa: number
  spd: number
  spe: number
}

export type StatKey = keyof BaseStats

/** One drafted Pokemon on the matchup page. `stats` is null when the lookup failed. */
export interface MatchupMon {
  pickId: string
  pokemonId: string
  name: string
  types: string[]
  stats: BaseStats | null
  cost: number
  side: 'home' | 'away'
}

/** Display info for the two sides; `badge` is a light + dark class pair from team-colors. */
export type MatchupTeams = Record<MatchupMon['side'], { name: string; badge: string }>

export type MatchupMonWithStats = MatchupMon & { stats: BaseStats }

export const hasStats = (m: MatchupMon): m is MatchupMonWithStats => m.stats !== null

const GEN = Generations.get(9)
const LEVEL = 50

// A nature that raises each stat (HP has none).
const BOOSTING_NATURE: Record<Exclude<StatKey, 'hp'>, string> = {
  atk: 'Adamant', def: 'Bold', spa: 'Modest', spd: 'Calm', spe: 'Timid',
}

/** Level-50 stat with a 31 IV. `boosted` applies a +10% nature (ignored for HP). */
export function level50Stat(stat: StatKey, base: number, ev: number, boosted = false): number {
  const nature = boosted && stat !== 'hp' ? BOOSTING_NATURE[stat] : 'Serious'
  return calcStat(GEN, stat, base, 31, ev, LEVEL, nature)
}

/** Level-50 Speed benchmarks: 252 EV +nature, 252 EV neutral, 0 EV neutral. */
export function speedBenchmarks(baseSpeed: number): { max: number; neutral: number; uninvested: number } {
  return {
    max: level50Stat('spe', baseSpeed, 252, true),
    neutral: level50Stat('spe', baseSpeed, 252),
    uninvested: level50Stat('spe', baseSpeed, 0),
  }
}

export type MoveCategory = 'Physical' | 'Special'

export interface DamageInput {
  attacker: { types: string[]; stats: BaseStats }
  defender: { types: string[]; stats: BaseStats }
  power: number
  category: MoveCategory
  /** Lowercase type name, e.g. 'fire'. */
  moveType: string
  /** 252 EV and a boosting nature in the attacking stat; otherwise 0 EV, neutral. */
  maxOffence: boolean
  /** 252 HP, 252 EV and a boosting nature in the matching defence; otherwise 0 EV, neutral. */
  maxBulk: boolean
}

export interface DamageResult {
  min: number
  max: number
  defenderHp: number
  /** Percent of the defender's full HP, one decimal place. */
  minPercent: number
  maxPercent: number
}

type CalcType = Pokemon['types'][number]
const toCalcType = (t: string) => (t.charAt(0).toUpperCase() + t.slice(1).toLowerCase()) as CalcType

// The library needs a species it knows; Mew is only a carrier. Base stats and
// types are overridden, and its ability (Synchronize) never changes damage.
function carrier(
  mon: { types: string[]; stats: BaseStats },
  evs: Partial<BaseStats>,
  nature: string
): Pokemon {
  return new Pokemon(GEN, 'Mew', {
    level: LEVEL,
    nature,
    evs,
    overrides: { baseStats: mon.stats, types: mon.types.map(toCalcType) as Pokemon['types'] },
  })
}

/**
 * Single-target damage range at level 50, no crit. Includes STAB and type
 * effectiveness; ignores items, abilities, weather, terrain, screens and the
 * doubles spread reduction.
 */
export function damageRange(input: DamageInput): DamageResult {
  const atkStat = input.category === 'Physical' ? 'atk' : 'spa'
  const defStat = input.category === 'Physical' ? 'def' : 'spd'

  const attacker = carrier(
    input.attacker,
    input.maxOffence ? { [atkStat]: 252 } : {},
    input.maxOffence ? BOOSTING_NATURE[atkStat] : 'Serious'
  )
  const defender = carrier(
    input.defender,
    input.maxBulk ? { hp: 252, [defStat]: 252 } : {},
    input.maxBulk ? BOOSTING_NATURE[defStat] : 'Serious'
  )
  const defenderHp = defender.maxHP()

  const power = Math.max(0, Math.floor(input.power) || 0)
  if (power === 0) return { min: 0, max: 0, defenderHp, minPercent: 0, maxPercent: 0 }

  // Tackle is only a carrier too: power, type and category are overridden.
  const move = new Move(GEN, 'Tackle', {
    overrides: { basePower: power, type: toCalcType(input.moveType), category: input.category },
  })
  const [min, max] = calculate(GEN, attacker, defender, move).range()
  const percent = (n: number) => Math.round((n / defenderHp) * 1000) / 10
  return { min, max, defenderHp, minPercent: percent(min), maxPercent: percent(max) }
}
