/**
 * Pure helpers for the league matchup document and Matchup Prep: level-50 stats
 * and a damage range. The maths is @smogon/calc (Gen 9, level 50 unless the input
 * says otherwise); base stats and types come from the caller, so forms and Megas
 * the library does not know still work.
 */
import { calcStat, calculate, Field, Generations, Move, Pokemon, toID } from '@smogon/calc'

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

/** One side of a calc. The optional fields are for Matchup Prep's full sets. */
export interface CalcSide {
  /** Catalogue slug or Showdown species/form name. */
  name?: string
  types: string[]
  stats: BaseStats
  /** Display name, e.g. 'Pixilate'. */
  ability?: string
  item?: string
  /** A full spread. When set, it replaces maxOffence / maxBulk for this side. */
  evs?: Partial<BaseStats>
  /** Used with evs; defaults to neutral. */
  nature?: string
  /** Set when Terastallized, e.g. 'Fire' (Gen 9 only). */
  teraType?: string
  /** -6 to +6 stages, e.g. Commander's +2. */
  boosts?: Partial<Omit<BaseStats, 'hp'>>
}

export interface DamageInput {
  moveName?: string
  attacker: CalcSide
  defender: CalcSide
  power: number
  category: MoveCategory
  /** Lowercase type name, e.g. 'fire'. */
  moveType: string
  /** 252 EV and a boosting nature in the attacking stat; otherwise 0 EV, neutral. */
  maxOffence: boolean
  /** 252 HP, 252 EV and a boosting nature in the matching defence; otherwise 0 EV, neutral. */
  maxBulk: boolean
  /** Hits both foes in doubles (x0.75). */
  spread?: boolean
  weather?: 'Sun' | 'Rain' | 'Sand' | 'Snow' | 'Hail'
  /** Mechanics generation; default 9. */
  gen?: 6 | 9
  /** Default 50. */
  level?: number
}

export interface DamageResult {
  effectiveType?: string
  min: number
  max: number
  defenderHp: number
  /** Percent of the defender's full HP, one decimal place. */
  minPercent: number
  maxPercent: number
}

type CalcType = Pokemon['types'][number]
const toCalcType = (t: string) => (t.charAt(0).toUpperCase() + t.slice(1).toLowerCase()) as CalcType

// PokeAPI uses explicit suffixes for some default forms and masks.
const speciesAliases = new Map([
  ['giratinaaltered', 'Giratina'],
  ['pumpkabooaverage', 'Pumpkaboo'],
  ['rockruffowntempo', 'Rockruff'],
  ['marowaktotem', 'Marowak-Alola-Totem'],
  ['ogerpontealmask', 'Ogerpon'],
  ['ogerponhearthflamemask', 'Ogerpon-Hearthflame'],
  ['ogerponwellspringmask', 'Ogerpon-Wellspring'],
  ['ogerponcornerstonemask', 'Ogerpon-Cornerstone'],
])

// Other moves retain the existing per-hit overrides for power, typing and spread.
const itemMoves = new Set(['ivycudgel', 'judgment', 'technoblast', 'multiattack', 'knockoff'])

function carrier(
  gen: typeof GEN,
  level: number,
  mon: CalcSide,
  evs: Partial<BaseStats>,
  nature: string
): Pokemon {
  const id = toID(mon.name ?? '')
  const alias = speciesAliases.get(id) ?? id.replace(/^(pikachu[a-z]+)cap$/, '$1')
  const species = gen.species.get(id) ?? gen.species.get(toID(alias))
  const types = mon.types.map(toCalcType)
  // The calculator deep-merges arrays on construction and cloning. Explicitly
  // clear any secondary typing when the catalogue supplies only one type.
  const overrideTypes = types.length === 1 && species?.types[1] ? [types[0], null] : types
  return new Pokemon(gen, species?.name ?? 'Mew', {
    level,
    nature: mon.evs ? mon.nature ?? 'Serious' : nature,
    evs: mon.evs ?? evs,
    // Omitted abilities must not enable the species' first ability by default.
    ability: mon.ability || 'No Ability',
    item: mon.item ? gen.items.get(toID(mon.item))?.name : undefined,
    teraType: mon.teraType ? toCalcType(mon.teraType) : undefined,
    boosts: mon.boosts,
    overrides: { baseStats: mon.stats, types: overrideTypes as Pokemon['types'] },
  })
}

/**
 * Damage range, no crit. Includes STAB and type effectiveness, plus
 * the side's ability, boosts, Tera type, the doubles spread reduction and weather when given;
 * includes held items using the resolved species and generation. Terrain and screens are omitted.
 * shortcut: the move is a contact-less carrier with no flags, so contact, sound and
 * punch abilities (Tough Claws, Iron Fist) are not applied; pass the real move when the prep calc needs them.
 */
export function damageRange(input: DamageInput): DamageResult {
  const atkStat = input.category === 'Physical' ? 'atk' : 'spa'
  const defStat = input.category === 'Physical' ? 'def' : 'spd'

  const gen = Generations.get(input.gen ?? 9)
  const level = input.level ?? LEVEL

  const attacker = carrier(
    gen,
    level,
    input.attacker,
    input.maxOffence ? { [atkStat]: 252 } : {},
    input.maxOffence ? BOOSTING_NATURE[atkStat] : 'Serious'
  )
  const defender = carrier(
    gen,
    level,
    input.defender,
    input.maxBulk ? { hp: 252, [defStat]: 252 } : {},
    input.maxBulk ? BOOSTING_NATURE[defStat] : 'Serious'
  )
  const defenderHp = defender.maxHP()

  const power = Math.max(0, Math.floor(input.power) || 0)
  if (power === 0) return { min: 0, max: 0, defenderHp, minPercent: 0, maxPercent: 0 }

  const moveID = toID(input.moveName ?? '')
  const realMove = itemMoves.has(moveID) ? gen.moves.get(moveID) : undefined
  const move = new Move(gen, realMove?.name ?? 'Tackle', {
    isStellarFirstUse: true,
    overrides: {
      basePower: power, type: toCalcType(input.moveType), category: input.category,
      flags: {}, target: input.spread ? 'allAdjacentFoes' : 'normal',
    },
  })
  const field = new Field({ gameType: input.spread ? 'Doubles' : 'Singles', weather: input.weather })
  const result = calculate(gen, attacker, defender, move, field)
  const [min, max] = result.range()
  const percent = (n: number) => Math.round((n / defenderHp) * 1000) / 10
  return { ...(input.moveName && { effectiveType: result.move.type }), min, max, defenderHp, minPercent: percent(min), maxPercent: percent(max) }
}
