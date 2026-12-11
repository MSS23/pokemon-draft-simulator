/**
 * Defensive type chart for a team: 18 attacking types against each Pokemon,
 * with ability immunities and resists, weak and resist counts, and holes.
 */
import { getTypeEffectiveness, TYPE_CHART, type PokemonTypeName } from '@/utils/type-effectiveness'
import { toId } from './ids'

export const ATTACK_TYPES = Object.keys(TYPE_CHART) as PokemonTypeName[]

/** Multiplier an ability puts on an attacking type, keyed by ability id. */
const ABILITY_MODS: Record<string, Partial<Record<PokemonTypeName, number>>> = {
  levitate: { ground: 0 }, eartheater: { ground: 0 },
  flashfire: { fire: 0 }, wellbakedbody: { fire: 0 },
  waterabsorb: { water: 0 }, stormdrain: { water: 0 }, dryskin: { water: 0 },
  voltabsorb: { electric: 0 }, lightningrod: { electric: 0 }, motordrive: { electric: 0 },
  sapsipper: { grass: 0 },
  thickfat: { fire: 0.5, ice: 0.5 }, heatproof: { fire: 0.5 }, waterbubble: { fire: 0.5 },
  purifyingsalt: { ghost: 0.5 },
}

export interface TypeMon {
  name: string
  types: string[]
  abilities: string[]
}

export interface TypeCell {
  /** Certain multiplier: types, plus the ability when it is the Pokemon's only one. */
  mult: number
  /** Shown as "*": one of several possible abilities changes the multiplier. */
  maybe?: { ability: string; mult: number }
}

export function typeCell(mon: TypeMon, attack: PokemonTypeName): TypeCell {
  const base = getTypeEffectiveness(attack, mon.types.map(t => t.toLowerCase()) as PokemonTypeName[])
  const ability = mon.abilities.find(a => ABILITY_MODS[toId(a)]?.[attack] !== undefined)
  if (!ability) return { mult: base }
  const withAbility = base * ABILITY_MODS[toId(ability)][attack]!
  return mon.abilities.length === 1 ? { mult: withAbility } : { mult: base, maybe: { ability, mult: withAbility } }
}

export interface TypeRow {
  type: PokemonTypeName
  cells: TypeCell[]
  weak: number
  /** Resists, immunities included. */
  resist: number
  /** 3 or more weak, and more weak than resist. */
  hole: boolean
}

/** One row per attacking type; holes lists the hole rows worst first. Counts use certain multipliers only. */
export function teamTypeChart(mons: TypeMon[]): { rows: TypeRow[]; holes: TypeRow[] } {
  const rows = ATTACK_TYPES.map(type => {
    const cells = mons.map(m => typeCell(m, type))
    const weak = cells.filter(c => c.mult > 1).length
    const resist = cells.filter(c => c.mult < 1).length
    return { type, cells, weak, resist, hole: weak >= 3 && weak > resist }
  })
  const holes = rows.filter(r => r.hole).sort((a, b) => b.weak - b.resist - (a.weak - a.resist))
  return { rows, holes }
}
