/**
 * Speed tiers for both teams in one sorted list. Your Pokemon use their pasted
 * spread; the opponent's show benchmarks.
 */
import { commanderBoosts } from './field'
import type { PrepRules } from './format-rules'
import { toId } from './ids'
import { computeStat, natureMod } from './stats'

export interface SpeedMon {
  name: string
  side: 'you' | 'them'
  baseSpe: number
  abilities?: string[]
  /** Speed SP or EVs of your set. Leave undefined for benchmarks. */
  invest?: number
  nature?: string
  item?: string
  /** The set is from the Build tab: its row is labelled "From your Build". */
  fromBuild?: boolean
}

export interface SpeedRow {
  name: string
  side: SpeedMon['side']
  label: string
  speed: number
}

export interface SpeedOptions {
  /** Adds uninvested neutral, min- (Trick Room) and Choice Scarf rows for the opponent. */
  showAll?: boolean
  myTailwind?: boolean
  theirTailwind?: boolean
  /** Slowest first. */
  trickRoom?: boolean
}

const WEATHER_SPEED: Record<string, string> = {
  sandrush: 'sand', swiftswim: 'rain', chlorophyll: 'sun', slushrush: 'snow',
}

const scarf = (s: number) => Math.floor(s * 1.5)

export function speedTiers(mons: SpeedMon[], rules: PrepRules, opts: SpeedOptions = {}): SpeedRow[] {
  const rows: SpeedRow[] = []
  for (const m of mons) {
    const own: Omit<SpeedRow, 'name' | 'side'>[] = []
    const spe = (invest: number, nature?: 0.9 | 1 | 1.1) => computeStat(rules, 'spe', m.baseSpe, invest, nature)
    if (m.invest !== undefined) {
      const s = spe(m.invest, natureMod(m.nature, 'spe'))
      const label = m.fromBuild ? 'From your Build' : 'Your set'
      own.push(toId(m.item ?? '') === 'choicescarf' ? { label: `${label}, Scarf`, speed: scarf(s) } : { label, speed: s })
    } else {
      const maxPlus = spe(rules.perStat, 1.1)
      own.push({ label: 'Max+', speed: maxPlus }, { label: 'Max neutral', speed: spe(rules.perStat) })
      if (opts.showAll) {
        own.push(
          { label: `0 ${rules.unit} neutral`, speed: spe(0) },
          { label: 'Min-', speed: spe(0, 0.9) },
          { label: 'Max+ Scarf', speed: scarf(maxPlus) },
        )
      }
    }
    const top = own[0].speed
    for (const a of m.abilities ?? []) {
      const weather = WEATHER_SPEED[toId(a)]
      if (weather) own.push({ label: `${a} in ${weather}`, speed: top * 2 })
    }
    const team = mons.filter(o => o.side === m.side).map(o => o.name)
    if (rules.doubles && commanderBoosts(m.name, team)) own.push({ label: 'Commander +2', speed: top * 2 })

    const tailwind = m.side === 'you' ? opts.myTailwind : opts.theirTailwind
    for (const r of own) rows.push({ name: m.name, side: m.side, label: r.label, speed: tailwind ? r.speed * 2 : r.speed })
  }
  return rows.sort((a, b) => (opts.trickRoom ? a.speed - b.speed : b.speed - a.speed))
}
