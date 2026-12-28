/**
 * What a draft format means for Matchup Prep: level, stat system, calc generation,
 * movepool file, Tera, Megas and the wording of every hint. Resolved once per page
 * (PrepRulesContext); nothing else in Prep checks a format id.
 */
import { DEFAULT_FORMAT, getFormatById } from '@/lib/formats'
import type { BaseStats } from '@/lib/matchup-calc'
import type { PrepDataSource } from './types'

/** Stat Points or EVs per stat, in the format's own unit. */
export type Investment = Partial<BaseStats>
export type StatSystem = 'sp' | 'ev'

interface StatSystemRules {
  statSystem: StatSystem
  /** Most per stat: 32 SP or 252 EVs. */
  perStat: number
  /** Most per Pokemon: 66 SP or 510 EVs. */
  total: number
  /** Number input step. */
  step: number
  iv: 31
  /** "0 SP", "0 EV". */
  unit: string
  /** "66 SP", "510 EVs". */
  units: string
  /** "Stat Points (0-32 each)". */
  statName: string
  /** Starting spreads when a Pokemon has no set. */
  spreads: Record<'physical' | 'special' | 'bulk' | 'physicalBulk' | 'specialBulk', Investment>
}

export interface PrepRules extends StatSystemRules {
  formatId: string
  label: string
  gen: 6 | 9
  dataSource: PrepDataSource
  level: 50 | 100
  tera: boolean
  megas: boolean
  doubles: boolean
  /** What Snow Warning sets. */
  snow: 'Snow' | 'Hail'
  hints: {
    /** "Level 50, Champions Stat Points, no Tera" */
    summary: string
    speed: string
    /** The default defender spread: "32 HP / 17 Def / 17 SpD". */
    bulk: string
    import: string
    export: string
  }
}

const SP: StatSystemRules = {
  statSystem: 'sp', perStat: 32, total: 66, step: 1, iv: 31, unit: 'SP', units: 'SP', statName: 'Stat Points',
  spreads: {
    physical: { atk: 32, spe: 32, hp: 2 },
    special: { spa: 32, spe: 32, hp: 2 },
    bulk: { hp: 32, def: 17, spd: 17 },
    physicalBulk: { hp: 32, def: 32, spd: 2 },
    specialBulk: { hp: 32, spd: 32, def: 2 },
  },
}

const EV: StatSystemRules = {
  statSystem: 'ev', perStat: 252, total: 510, step: 4, iv: 31, unit: 'EV', units: 'EVs', statName: 'EVs',
  spreads: {
    physical: { atk: 252, spe: 252, hp: 4 },
    special: { spa: 252, spe: 252, hp: 4 },
    bulk: { hp: 252, def: 128, spd: 128 },
    physicalBulk: { hp: 252, def: 252, spd: 4 },
    specialBulk: { hp: 252, spd: 252, def: 4 },
  },
}

export const STAT_RULES = { ev: EV, sp: SP } as const

const CHAMPIONS_ID = /^vgc-reg-m[a-z]$/

/** Rules for a format id. Missing = the default format; unknown ("custom" CSV pools) = the default's rules under their own label. Never throws. */
export function getPrepRules(formatId?: string | null): PrepRules {
  const id = formatId || DEFAULT_FORMAT
  const known = getFormatById(id)
  const format = known ?? getFormatById(DEFAULT_FORMAT)!
  const champions = CHAMPIONS_ID.test(format.id)
  const gen = format.generation <= 6 ? 6 : 9
  const stats = champions ? SP : EV
  const level = format.category === 'smogon' ? 100 : 50
  const tera = gen === 9 && !champions
  const { bulk } = stats.spreads
  const perStat = `${stats.perStat} ${stats.unit}`
  return {
    ...stats,
    formatId: id,
    label: known ? format.name : 'Custom format (Champions rules)',
    gen,
    dataSource: champions ? 'champions' : gen === 6 ? 'gen6' : 'gen9',
    level,
    tera,
    megas: champions || gen === 6,
    doubles: format.gameType === 'doubles',
    snow: gen === 6 ? 'Hail' : 'Snow',
    hints: {
      summary: `Level ${level}, ${champions ? 'Champions Stat Points' : 'EVs and IVs 31'}, ${tera ? 'Tera allowed' : 'no Tera'}`,
      speed: `Level ${level}. Their Pokémon show Max+ (${perStat}, +Spe nature) and Max neutral (${perStat}), or your read on them. Yours use your Build set, then your pasted spread, or the same benchmarks.`,
      bulk: `${bulk.hp} HP / ${bulk.def} Def / ${bulk.spd} SpD`,
      import: champions
        ? 'EVs over 32 (or over 66 in total) are read as Showdown EVs: Stat Points = (EV + 4) ÷ 8 rounded down, so 252 = 32 and 4 = 1. Smaller numbers are read as Stat Points. Over 66 SP is imported but flagged.'
        : 'The EVs line is read as EVs. IVs count as 31. Over 510 EVs is imported but flagged.',
      export: champions
        ? `Level ${level}; 32 SP = 252 EVs, other SP = SP × 8 − 4, so it imports back exactly`
        : `Level ${level}, EVs as entered`,
    },
  }
}
