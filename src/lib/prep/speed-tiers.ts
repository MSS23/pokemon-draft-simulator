/**
 * Speed tiers for both teams in one sorted list. Your Pokemon use their pasted
 * spread; the opponent's show benchmarks.
 */
import { championsStat, CHAMPIONS, natureMod } from './champions-stats'
import { commanderBoosts } from './field'
import { toId } from './ids'

export interface SpeedMon {
  name: string
  side: 'you' | 'them'
  baseSpe: number
  abilities?: string[]
  /** Your pasted set. Leave sp undefined for benchmarks. */
  sp?: number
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
  /** Adds 0 SP neutral, min- (Trick Room) and Choice Scarf rows for the opponent. */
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

export function speedTiers(mons: SpeedMon[], opts: SpeedOptions = {}): SpeedRow[] {
  const rows: SpeedRow[] = []
  for (const m of mons) {
    const own: Omit<SpeedRow, 'name' | 'side'>[] = []
    const max = CHAMPIONS.spPerStat
    if (m.sp !== undefined) {
      const s = championsStat('spe', m.baseSpe, m.sp, natureMod(m.nature, 'spe'))
      const label = m.fromBuild ? 'From your Build' : 'Your set'
      own.push(toId(m.item ?? '') === 'choicescarf' ? { label: `${label}, Scarf`, speed: scarf(s) } : { label, speed: s })
    } else {
      const maxPlus = championsStat('spe', m.baseSpe, max, 1.1)
      own.push({ label: 'Max+', speed: maxPlus }, { label: 'Max neutral', speed: championsStat('spe', m.baseSpe, max) })
      if (opts.showAll) {
        own.push(
          { label: '0 SP neutral', speed: championsStat('spe', m.baseSpe, 0) },
          { label: 'Min-', speed: championsStat('spe', m.baseSpe, 0, 0.9) },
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
    if (commanderBoosts(m.name, team)) own.push({ label: 'Commander +2', speed: top * 2 })

    const tailwind = m.side === 'you' ? opts.myTailwind : opts.theirTailwind
    for (const r of own) rows.push({ name: m.name, side: m.side, label: r.label, speed: tailwind ? r.speed * 2 : r.speed })
  }
  return rows.sort((a, b) => (opts.trickRoom ? a.speed - b.speed : b.speed - a.speed))
}
