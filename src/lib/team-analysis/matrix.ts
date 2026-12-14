/**
 * Defence matrix for Team HQ: 18 attacking types against each roster member,
 * with the sheet's OVR. WEAK verdict per type, and the TYPE COUNT (STAB) row.
 */
import type { Pokemon } from '@/types'
import { ATTACK_TYPES, typeCell } from '@/lib/prep/type-matchups'
import type { PokemonTypeName } from '@/utils/type-effectiveness'

export interface MatrixCell {
  /** Certain multiplier (0, 0.25, 0.5, 1, 2, 4). */
  mult: number
  /** One of several possible abilities changes the multiplier: show as "*". */
  maybe?: { ability: string; mult: number }
  /** Every possible ability that changes the multiplier (see typeCell). */
  maybes?: { ability: string; mult: number }[]
}

export interface MatrixRow {
  type: PokemonTypeName
  /** One cell per roster member, in roster order. */
  cells: MatrixCell[]
  weak: number
  /** Resists, immunities included. */
  resist: number
  immune: number
  /** Sheet OVR. WEAK: more resists than weaks = resist, equal = ntrl, fewer = weak. */
  verdict: 'resist' | 'ntrl' | 'weak'
  /** 3 or more weak and more weak than resist. */
  hole: boolean
}

type MatrixMon = Pick<Pokemon, 'name' | 'types' | 'abilities'>

const typeNames = (mon: Pick<Pokemon, 'types'>) => mon.types.map(t => t.name.toLowerCase())

/**
 * 18 rows, one per attacking type, built on typeCell (src/lib/prep/type-matchups.ts).
 * Counts use the certain multiplier only, so a "maybe" ability does not count.
 * abilityOverrides (Pokemon name -> ability, e.g. the coach's expected ability)
 * makes that ability certain for that Pokemon.
 */
export function defenceMatrix(roster: MatrixMon[], abilityOverrides: Record<string, string> = {}): MatrixRow[] {
  const mons = roster.map(p => {
    const override = abilityOverrides[p.name]
    return { name: p.name, types: typeNames(p), abilities: override ? [override] : p.abilities }
  })
  return ATTACK_TYPES.map(type => {
    const cells: MatrixCell[] = mons.map(m => typeCell(m, type))
    const weak = cells.filter(c => c.mult > 1).length
    const resist = cells.filter(c => c.mult < 1).length
    const immune = cells.filter(c => c.mult === 0).length
    const verdict = resist > weak ? 'resist' : resist === weak ? 'ntrl' : 'weak'
    return { type, cells, weak, resist, immune, verdict, hole: weak >= 3 && weak > resist }
  })
}

/** How many roster members have each type (the sheet's TYPE COUNT); every type is present, 0 when unused. */
export function stabTypeCount(roster: Array<Pick<Pokemon, 'types'>>): Record<PokemonTypeName, number> {
  const counts = Object.fromEntries(ATTACK_TYPES.map(t => [t, 0])) as Record<PokemonTypeName, number>
  for (const p of roster) {
    for (const t of new Set(typeNames(p))) if (t in counts) counts[t as PokemonTypeName]++
  }
  return counts
}
