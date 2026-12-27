/**
 * Flagged moves: the categories coaches always check, "who learns X?", the
 * flag matrix, and resolving pasted move names. v1 uses this fixed list
 * (decision B); per-league editing can come later.
 */
import { toId } from './ids'
import type { PrepData, PrepMove } from './types'

export interface FlagCategory {
  id: string
  label: string
  /** Move ids, or "ab:Ability Name" for an ability. */
  flags?: string[]
  /** For open-ended categories: every learnable move that matches. */
  match?: (move: PrepMove) => boolean
}

/** Flag lists shared by the categories below and the utility matrix (utility-matrix.ts). */
export const WEATHER_FLAGS = ['sunnyday', 'raindance', 'sandstorm', 'snowscape', 'hail',
  'ab:Drought', 'ab:Drizzle', 'ab:Sand Stream', 'ab:Snow Warning', 'ab:Orichalcum Pulse']
export const TERRAIN_FLAGS = ['electricterrain', 'grassyterrain', 'psychicterrain', 'mistyterrain',
  'ab:Electric Surge', 'ab:Grassy Surge', 'ab:Psychic Surge', 'ab:Misty Surge', 'ab:Hadron Engine']
export const OTHER_SPEED_FLAGS = ['icywind', 'electroweb', 'thunderwave', 'scaryface', 'bulldoze']
/** Entry hazards, by the hazard they set (Stone Axe sets Stealth Rock, Ceaseless Edge Spikes, Toxic Debris Toxic Spikes). */
export const HAZARD_FLAGS = {
  stealthrock: ['stealthrock', 'stoneaxe'],
  spikes: ['spikes', 'ceaselessedge'],
  toxicspikes: ['toxicspikes', 'ab:Toxic Debris'],
  stickyweb: ['stickyweb'],
} as const

export const FLAG_CATEGORIES: FlagCategory[] = [
  { id: 'speed', label: 'Speed control', flags: ['tailwind', 'trickroom', ...OTHER_SPEED_FLAGS] },
  { id: 'redirect', label: 'Redirection', flags: ['followme', 'ragepowder', 'ab:Lightning Rod', 'ab:Storm Drain'] },
  { id: 'fakeout', label: 'Fake Out', flags: ['fakeout'] },
  { id: 'protect', label: 'Protect variants', flags: ['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'wideguard', 'quickguard'] },
  { id: 'priority', label: 'Priority attacks', match: m => m.priority > 0 && m.category !== 'Status' },
  { id: 'setup', label: 'Setup', flags: ['swordsdance', 'nastyplot', 'calmmind', 'dragondance', 'bulkup', 'quiverdance', 'shellsmash', 'bellydrum', 'irondefense', 'coil', 'shiftgear', 'victorydance', 'tidyup'] },
  { id: 'haze', label: 'Haze / stat reset', flags: ['haze', 'clearsmog'] },
  { id: 'screens', label: 'Screens', flags: ['reflect', 'lightscreen', 'auroraveil'] },
  { id: 'field', label: 'Weather / terrain', flags: [...WEATHER_FLAGS, ...TERRAIN_FLAGS] },
  { id: 'spread', label: 'Spread attacks', match: m => m.spread && m.category !== 'Status' },
  { id: 'disruption', label: 'Disruption', flags: ['taunt', 'encore', 'imprison', 'disable', 'spore', 'sleeppowder'] },
  { id: 'pivot', label: 'Pivoting', flags: ['uturn', 'voltswitch', 'flipturn', 'partingshot', 'teleport', 'chillyreception', 'shedtail'] },
]

/**
 * Prep adds these to the Pokémon & moves tab and the utility matrix. Team HQ role cards read
 * FLAG_CATEGORIES only, because each of those needs role copy (team-analysis/roles.ts).
 */
export const PREP_FLAG_CATEGORIES: FlagCategory[] = [
  ...FLAG_CATEGORIES,
  { id: 'intimidate', label: 'Intimidate', flags: ['ab:Intimidate'] },
  { id: 'hazards', label: 'Entry hazards', flags: Object.values(HAZARD_FLAGS).flat() },
  { id: 'removal', label: 'Hazard removal', flags: ['defog', 'rapidspin', 'mortalspin', 'tidyup', 'courtchange'] },
]

/** A team member: catalogue name (learnset key) and its abilities. */
export interface FlagMon {
  name: string
  abilities?: string[]
}

const learnsetOf = (data: PrepData, name: string) => data.learnsets[name]?.moves ?? []

/** Team members that learn a move (id or name) or have an "ab:" ability. */
export function whoLearns(flag: string, team: FlagMon[], data: PrepData): string[] {
  if (flag.startsWith('ab:')) {
    const id = toId(flag.slice(3))
    return team.filter(m => m.abilities?.some(a => toId(a) === id)).map(m => m.name)
  }
  const id = toId(flag)
  return team.filter(m => learnsetOf(data, m.name).includes(id)).map(m => m.name)
}

export const flagLabel = (flag: string, data: PrepData): string =>
  flag.startsWith('ab:') ? flag.slice(3) : data.moves[flag]?.name ?? flag

export interface FlagRow {
  category: string
  flag: string
  label: string
  learners: string[]
}

/** Matrix rows: flagged moves against the team. Open-ended categories list only moves someone learns. */
export function flagMatrix(team: FlagMon[], data: PrepData, opts: { categories?: string[]; hideEmpty?: boolean; from?: FlagCategory[] } = {}): FlagRow[] {
  const teamMoves = [...new Set(team.flatMap(m => learnsetOf(data, m.name)))].sort()
  const rows: FlagRow[] = []
  for (const c of opts.from ?? FLAG_CATEGORIES) {
    if (opts.categories && !opts.categories.includes(c.id)) continue
    const flags = c.flags ?? teamMoves.filter(id => data.moves[id] && c.match!(data.moves[id]))
    for (const flag of flags) {
      const learners = whoLearns(flag, team, data)
      if (!opts.hideEmpty || learners.length) rows.push({ category: c.id, flag, label: flagLabel(flag, data), learners })
    }
  }
  return rows
}

/** A movepool with Hidden Power replaced by its typed versions (Gen 6 lists only the untyped one). */
export const expandHiddenPower = (ids: string[], data: PrepData): string[] =>
  ids.flatMap(id => (id === 'hiddenpower' ? Object.keys(data.moves).filter(m => m.startsWith('hiddenpower') && m !== id) : [id]))

/** Pasted move names to move ids; names not in the move table come back in unresolved. */
export function resolveMoves(names: string[], data: PrepData): { ids: string[]; unresolved: string[] } {
  const ids: string[] = []
  const unresolved: string[] = []
  for (const name of names) {
    const id = toId(name)
    if (data.moves[id]) ids.push(id)
    else unresolved.push(name)
  }
  return { ids, unresolved }
}
