/**
 * Pokemon Champions stats: level 50, IVs 31, Stat Points (SP) instead of EVs.
 * The format numbers live here only, so a mainline EV format can be added beside them.
 *
 * At level 50, n SP gives exactly the stat of 8n EVs (2*Base + 31 is odd), so
 * @smogon/calc can be fed spToEvs(sp); a test locks this in.
 */
import { Generations } from '@smogon/calc'
import type { BaseStats, StatKey } from '@/lib/matchup-calc'

export const CHAMPIONS = { level: 50, iv: 31, spPerStat: 32, spTotal: 66 } as const

export type StatPoints = Partial<BaseStats>

/** HP = floor((2B+31)*50/100) + 60 + SP; others = floor((floor((2B+31)*50/100) + 5 + SP) * nature). */
export function championsStat(stat: StatKey, base: number, sp = 0, nature: 0.9 | 1 | 1.1 = 1): number {
  const core = Math.floor(((2 * base + CHAMPIONS.iv) * CHAMPIONS.level) / 100)
  if (stat === 'hp') return core + CHAMPIONS.level + 10 + sp
  // Integer percent avoids float error such as 110 * 1.1 = 121.00000000000001.
  const pct = nature === 1.1 ? 110 : nature === 0.9 ? 90 : 100
  return Math.floor(((core + 5 + sp) * pct) / 100)
}

/** Nature multiplier on one stat: 1.1, 1 or 0.9. Unknown or missing nature is neutral. */
export function natureMod(nature: string | undefined, stat: StatKey): 0.9 | 1 | 1.1 {
  const n = nature ? Generations.get(9).natures.get(nature.toLowerCase() as never) : undefined
  if (!n || stat === 'hp') return 1
  if (n.plus === stat && n.minus !== stat) return 1.1
  if (n.minus === stat && n.plus !== stat) return 0.9
  return 1
}

/** Why a spread is illegal, or null: whole numbers 0-32 per stat, 66 in total. */
export function spreadError(sp: StatPoints): string | null {
  let total = 0
  for (const [stat, v] of Object.entries(sp)) {
    if (!Number.isInteger(v) || v! < 0) return `${stat.toUpperCase()} must be a whole number of 0 or more`
    if (v! > CHAMPIONS.spPerStat) return `${stat.toUpperCase()} is ${v}; the most per stat is ${CHAMPIONS.spPerStat}`
    total += v!
  }
  return total > CHAMPIONS.spTotal ? `${total} SP used; the most is ${CHAMPIONS.spTotal}` : null
}

export const spToEvs = (sp: StatPoints): Partial<BaseStats> =>
  Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, v! * 8]))

/** The calc's spelling of an ability ("Well Baked Body" -> "Well-Baked Body"); unknown names pass through. */
export const abilityName = (ability: string): string =>
  Generations.get(9).abilities.get(ability.toLowerCase().replace(/[^a-z0-9]/g, '') as never)?.name ?? ability

/** All 25 natures by name, for the calc's nature picker. */
export const NATURE_NAMES: string[] = [...Generations.get(9).natures].map(n => n.name).sort()
