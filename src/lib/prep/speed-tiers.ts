/**
 * Speed tiers for both teams in one sorted list. Your Pokemon use their set (Build or
 * pasted); the opponent's show benchmarks, or your private read on them (SpeedOverride).
 *
 * In-game order (Showdown sim, Gen 5+): stat stages first (floor), then every Speed
 * modifier chained in 4096ths and applied once with pokeRound (round half down), then
 * paralysis (Gen 7+: floor(x * 50 / 100) after the others; Gen 6: a x0.25 modifier).
 */
import type { BaseStats } from '@/lib/matchup-calc'
import { commanderBoosts } from './field'
import type { PrepRules } from './format-rules'
import { toId } from './ids'
import { computeStat, natureMod } from './stats'

export type SpeedSide = 'you' | 'them'

/** How one row's Speed changes in battle. */
export interface SpeedChange {
  /** Stat stages, -6 to +6. */
  stage?: number
  /** Speed modifiers (Scarf 1.5, Tailwind 2, Swift Swim 2, Booster 1.5, Iron Ball 0.5), chained. */
  mods?: number[]
  paralysis?: boolean
}

const chain = (mods: number[]): number => mods.reduce((m, next) => (m * Math.trunc(next * 4096) + 2048) >> 12, 4096)
/** Showdown's modify(): value x (modifier / 4096), rounded half down. */
const pokeRound = (value: number, modifier4096: number): number => Math.trunc((value * modifier4096 + 2047) / 4096)

/** The Speed the game uses for turn order, from the stat on the summary screen. */
export function battleSpeed(stat: number, { stage = 0, mods = [], paralysis = false }: SpeedChange, gen: number): number {
  const s = Math.max(-6, Math.min(6, stage))
  const staged = s >= 0 ? Math.floor((stat * (2 + s)) / 2) : Math.floor((stat * 2) / (2 - s))
  const modified = pokeRound(staged, chain(paralysis && gen < 7 ? [...mods, 0.25] : mods))
  return paralysis && gen >= 7 ? Math.floor((modified * 50) / 100) : modified
}

export interface SpeedMon {
  /** Opposing rows are matched to your reads (SpeedOverrides) by pick id. */
  pickId?: string
  name: string
  side: SpeedSide
  baseSpe: number
  /** All base stats: Protosynthesis / Quark Drive (Booster Energy) boost Speed only when it is the highest stat. */
  base?: BaseStats
  abilities?: string[]
  /** Speed SP or EVs of your set, or of your read on theirs. Leave undefined for benchmarks. */
  invest?: number
  nature?: string
  /** A read's Speed nature, which wins over `nature`. */
  speNature?: 0.9 | 1 | 1.1
  /** Your set's whole spread in the format's unit (the other stats decide Booster Energy). */
  spread?: Partial<BaseStats>
  item?: string
  /** The item of a read left blank there and taken from the scouted set: its row says "(seen)". */
  itemSeen?: true
  /** The set is scouted: its item was seen in past games, not known for sure, so rows say "(seen)". */
  seen?: true
  /** `abilities` is the one ability scouted, not every possible one. */
  abilitySeen?: true
  /** The set is from the Build tab: its row is labelled "From your Build". */
  fromBuild?: boolean
}

export interface SpeedRow {
  name: string
  side: SpeedSide
  label: string
  speed: number
}

/** Every ladder toggle, on or off. Stored as booleans (prep sync stores `speed` as a record of booleans). */
export interface SpeedOptions {
  /** Adds uninvested neutral, min- (Trick Room) and Choice Scarf rows for the opponent. */
  showAll?: boolean
  /** Slowest first. */
  trickRoom?: boolean
  /** Protosynthesis / Quark Drive Speed (x1.5) for every Pokemon whose highest stat is Speed. */
  booster?: boolean
  myTailwind?: boolean
  theirTailwind?: boolean
  myPlus1?: boolean
  myPlus2?: boolean
  theirPlus1?: boolean
  theirPlus2?: boolean
  myParalysis?: boolean
  theirParalysis?: boolean
}

export interface SpeedToggle {
  key: keyof SpeedOptions
  /** Chip text, shown under its side's heading. */
  label: string
  /** Accessible name ("My Tailwind"); contains the label. */
  name: string
  /** Field-wide when undefined. */
  side?: SpeedSide
  /** What it does to every row on its side. */
  change?: SpeedChange
  /** Toggles in one group are exclusive: turning one on turns the others off. */
  group?: string
}

const sideToggles = (side: SpeedSide): SpeedToggle[] => {
  const p = side === 'you' ? 'my' : 'their'
  const who = side === 'you' ? 'My' : 'Their'
  return [
    { key: `${p}Tailwind` as keyof SpeedOptions, label: 'Tailwind', name: `${who} Tailwind`, side, change: { mods: [2] } },
    { key: `${p}Plus1` as keyof SpeedOptions, label: '+1', name: `${who} +1`, side, change: { stage: 1 }, group: `${p}Stage` },
    { key: `${p}Plus2` as keyof SpeedOptions, label: '+2', name: `${who} +2`, side, change: { stage: 2 }, group: `${p}Stage` },
    { key: `${p}Paralysis` as keyof SpeedOptions, label: 'Paralysis', name: `${who} Paralysis`, side, change: { paralysis: true } },
  ]
}

export const SPEED_TOGGLES: SpeedToggle[] = [
  { key: 'showAll', label: 'Show all benchmarks', name: 'Show all benchmarks' },
  { key: 'trickRoom', label: 'Trick Room', name: 'Trick Room' },
  { key: 'booster', label: 'Booster Energy', name: 'Booster Energy' },
  ...sideToggles('you'),
  ...sideToggles('them'),
]

/** Flip one toggle; turning on a grouped one (+1 / +2) turns its group mates off. */
export function toggleSpeedOption(opts: SpeedOptions, key: keyof SpeedOptions): SpeedOptions {
  const on = !opts[key]
  const group = SPEED_TOGGLES.find(t => t.key === key)?.group
  const next: SpeedOptions = { ...opts, [key]: on }
  if (on && group) for (const t of SPEED_TOGGLES) if (t.group === group && t.key !== key) next[t.key] = false
  return next
}

/** Your private read on one opposing Pokemon (spread and item), kept per matchup. */
export interface SpeedOverride {
  /** Speed SP or EVs in the format's unit. */
  invest: number
  nature: 'plus' | 'neutral' | 'minus'
  /** '' = not known ("Unknown" in the editor), never "holds nothing": see readItem. */
  item: string
}
/** Keyed by the opponent's pick id. */
export type SpeedOverrides = Record<string, SpeedOverride>

/** The item of a read, or what is known from elsewhere when the read leaves it blank. The ladder and the calc text both use this. */
export const readItem = (read: SpeedOverride, known: string | undefined): string | undefined => read.item.trim() || known

export const SPEED_NATURE: Record<SpeedOverride['nature'], 0.9 | 1 | 1.1> = { plus: 1.1, neutral: 1, minus: 0.9 }

/** Stored reads -> valid ones under these rules; anything malformed is dropped. */
export function readSpeedOverrides(raw: unknown, rules: Pick<PrepRules, 'perStat'>): SpeedOverrides {
  const out: SpeedOverrides = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue
    const o = v as Record<string, unknown>
    if (typeof o.invest !== 'number' || !Number.isFinite(o.invest)) continue
    const nature = o.nature === 'plus' || o.nature === 'minus' ? o.nature : 'neutral'
    out[id] = {
      invest: Math.max(0, Math.min(rules.perStat, Math.floor(o.invest))),
      nature,
      item: typeof o.item === 'string' ? o.item.slice(0, 60) : '',
    }
  }
  return out
}

const WEATHER_SPEED: Record<string, string> = {
  sandrush: 'sand', swiftswim: 'rain', chlorophyll: 'sun', slushrush: 'snow',
}
/** x2 abilities outside weather: they get a row only once scouted, so the plain ladder stays short. */
const SEEN_ABILITY_SPEED: Record<string, string> = {
  surgesurfer: 'on Electric Terrain', unburden: 'after its item is used',
}
const BOOSTER_ABILITIES = new Set(['protosynthesis', 'quarkdrive'])
const ITEM_SPEED: Record<string, { mod: number; label: string }> = {
  choicescarf: { mod: 1.5, label: 'Scarf' },
  ironball: { mod: 0.5, label: 'Iron Ball' },
}

/** Of a scouted item and ability, the ones that change Speed ("Choice Scarf", "Swift Swim"). */
export function speedFacts({ item, ability }: { item?: string; ability?: string }): string[] {
  const i = toId(item ?? '')
  const a = toId(ability ?? '')
  return [
    ...(item && (ITEM_SPEED[i] || i === 'boosterenergy') ? [item] : []),
    ...(ability && (WEATHER_SPEED[a] || SEEN_ABILITY_SPEED[a] || BOOSTER_ABILITIES.has(a)) ? [ability] : []),
  ]
}

const OTHER_STATS = ['atk', 'def', 'spa', 'spd'] as const

interface BaseRow { label: string; stat: number; mods: number[]; stage?: number; best: boolean }

export function speedTiers(mons: SpeedMon[], rules: PrepRules, opts: SpeedOptions = {}): SpeedRow[] {
  const rows: SpeedRow[] = []
  for (const m of mons) {
    const spe = (invest: number, nature: 0.9 | 1 | 1.1 = 1) => computeStat(rules, 'spe', m.baseSpe, invest, nature)
    const spread = m.invest !== undefined ? m.spread : undefined
    // Booster Energy boosts Speed only when it beats every other stat (ties go to the other stat).
    // Benchmarks and reads assume the other stats are uninvested and neutral.
    const speedIsBest = (speed: number) => !m.base || OTHER_STATS.every(k =>
      computeStat(rules, k, m.base![k], spread?.[k] ?? 0, spread ? natureMod(m.nature, k) : 1) < speed)
    const row = (label: string, stat: number, mods: number[] = []): BaseRow => ({ label, stat, mods, best: speedIsBest(stat) })

    const own: BaseRow[] = []
    if (m.invest !== undefined) {
      const label = m.side === 'them' ? 'Your read' : m.fromBuild ? 'From your Build' : 'Your set'
      const stat = spe(m.invest, m.speNature ?? natureMod(m.nature, 'spe'))
      const item = ITEM_SPEED[toId(m.item ?? '')]
      own.push(item ? row(`${label}, ${item.label}${m.itemSeen ? ' (seen)' : ''}`, stat, [item.mod]) : row(label, stat))
    } else {
      const maxPlus = spe(rules.perStat, 1.1)
      // A scouted Choice Scarf or Iron Ball applies to every benchmark; the spread stays unknown.
      const item = m.seen && ITEM_SPEED[toId(m.item ?? '')]
      const bench = (label: string, stat: number) => (item ? row(`${label}, ${item.label} (seen)`, stat, [item.mod]) : row(label, stat))
      own.push(bench('Max+', maxPlus), bench('Max neutral', spe(rules.perStat)))
      if (opts.showAll) {
        own.push(bench(`0 ${rules.unit} neutral`, spe(0)), bench('Min-', spe(0, 0.9)))
        // One item each: no "what if Scarf" row once Booster Energy is the item seen.
        if (!item && toId(m.item ?? '') !== 'boosterenergy') own.push(row('Max+ Scarf', maxPlus, [1.5]))
      }
    }
    const top = own[0]
    for (const a of m.abilities ?? []) {
      const weather = WEATHER_SPEED[toId(a)]
      if (weather) own.push({ ...top, label: `${a} in ${weather}`, mods: [...top.mods, 2] })
      const when = m.abilitySeen && SEEN_ABILITY_SPEED[toId(a)]
      // Unburden needs the item gone, so an item modifier never stacks with it.
      if (when) own.push({ ...top, label: `${a} ${when}`, mods: toId(a) === 'unburden' ? [2] : [...top.mods, 2] })
    }
    const team = mons.filter(o => o.side === m.side).map(o => o.name)
    if (rules.doubles && commanderBoosts(m.name, team)) own.push({ ...top, label: 'Commander +2', stage: 2 })

    const side = SPEED_TOGGLES.filter(t => t.side === m.side && t.change && opts[t.key]).map(t => t.change!)
    // The toggle boosts everyone with the ability; a set or read holding Booster Energy is boosted anyway.
    const booster = (opts.booster || toId(m.item ?? '') === 'boosterenergy') && (m.abilities ?? []).some(a => BOOSTER_ABILITIES.has(toId(a)))
    for (const r of own) {
      const boosted = booster && r.best
      const change: SpeedChange = {
        stage: (r.stage ?? 0) + side.reduce((n, c) => n + (c.stage ?? 0), 0),
        mods: [...r.mods, ...side.flatMap(c => c.mods ?? []), ...(boosted ? [1.5] : [])],
        paralysis: side.some(c => c.paralysis),
      }
      rows.push({ name: m.name, side: m.side, label: boosted ? `${r.label}, Booster${(m.itemSeen || (m.seen && m.invest === undefined)) && !opts.booster ? ' (seen)' : ''}` : r.label, speed: battleSpeed(r.stat, change, rules.gen) })
    }
  }
  return rows.sort((a, b) => (opts.trickRoom ? a.speed - b.speed : b.speed - a.speed))
}
