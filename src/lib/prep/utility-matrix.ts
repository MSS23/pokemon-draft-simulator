/**
 * The Matchup doc's utility matrix: one row per role (hazards, removal, Intimidate, Fake Out,
 * speed control, weather...), my team against theirs. A role is a fixed list of flags
 * (flags.ts: move ids or "ab:Ability") or a PREP_FLAG_CATEGORIES category.
 * Singles lists hazards first and drops doubles-only roles; doubles lists VGC utility first.
 */
import { PREP_FLAG_CATEGORIES, HAZARD_FLAGS, OTHER_SPEED_FLAGS, TERRAIN_FLAGS, WEATHER_FLAGS, expandHiddenPower } from './flags'
import type { PrepRules } from './format-rules'
import { toId } from './ids'
import type { PrepData, PrepMon } from './types'

export type UtilityGroup = 'vgc' | 'general' | 'hazards'

export interface UtilityRole {
  id: string
  label: string
  group: UtilityGroup
  /** Move ids or "ab:Ability". */
  flags?: readonly string[]
  /** A PREP_FLAG_CATEGORIES id; its flags, or its match for open-ended categories (priority). */
  category?: string
  /** Meaningless in singles (redirection, Wide Guard): left out there. */
  doublesOnly?: true
  /** Nearly everything learns the setting move by TM: from a movepool only the setter ability counts; a set's move still does. */
  poolAbilitiesOnly?: true
}

export const UTILITY_ROLES: UtilityRole[] = [
  { id: 'fakeout', label: 'Fake Out', group: 'vgc', category: 'fakeout' },
  { id: 'intimidate', label: 'Intimidate', group: 'vgc', category: 'intimidate' },
  { id: 'redirect', label: 'Redirection', group: 'vgc', category: 'redirect', doublesOnly: true },
  { id: 'tailwind', label: 'Tailwind', group: 'vgc', flags: ['tailwind'] },
  { id: 'trickroom', label: 'Trick Room', group: 'vgc', flags: ['trickroom'] },
  { id: 'wideguard', label: 'Wide Guard', group: 'vgc', flags: ['wideguard'], doublesOnly: true },
  { id: 'speed', label: 'Other speed control', group: 'general', flags: OTHER_SPEED_FLAGS },
  { id: 'weather', label: 'Weather', group: 'general', flags: WEATHER_FLAGS, poolAbilitiesOnly: true },
  { id: 'terrain', label: 'Terrain', group: 'general', flags: TERRAIN_FLAGS, poolAbilitiesOnly: true },
  { id: 'screens', label: 'Screens', group: 'general', category: 'screens' },
  { id: 'pivot', label: 'Pivoting', group: 'general', category: 'pivot' },
  { id: 'priority', label: 'Priority attacks', group: 'general', category: 'priority' },
  { id: 'disruption', label: 'Disruption', group: 'general', category: 'disruption' },
  { id: 'haze', label: 'Stat reset', group: 'general', category: 'haze' },
  { id: 'stealthrock', label: 'Stealth Rock', group: 'hazards', flags: HAZARD_FLAGS.stealthrock },
  { id: 'spikes', label: 'Spikes', group: 'hazards', flags: HAZARD_FLAGS.spikes },
  { id: 'toxicspikes', label: 'Toxic Spikes', group: 'hazards', flags: HAZARD_FLAGS.toxicspikes },
  { id: 'stickyweb', label: 'Sticky Web', group: 'hazards', flags: HAZARD_FLAGS.stickyweb },
  { id: 'removal', label: 'Hazard removal', group: 'hazards', category: 'removal' },
]

const ORDER: Record<'doubles' | 'singles', UtilityGroup[]> = {
  doubles: ['vgc', 'general', 'hazards'],
  singles: ['hazards', 'general', 'vgc'],
}

/** The roles for a format, in its order. */
export function utilityRoles(rules: Pick<PrepRules, 'doubles'>): UtilityRole[] {
  const order = ORDER[rules.doubles ? 'doubles' : 'singles']
  return order.flatMap(g => UTILITY_ROLES.filter(r => r.group === g && (rules.doubles || !r.doublesOnly)))
}

/**
 * What a Pokemon can do: its set's moves and ability when it has a set with moves (your built or
 * pasted sets), otherwise its whole movepool and every possible ability.
 */
interface Kit { moves: string[]; abilities: string[]; fromSet: boolean }

function kit(mon: PrepMon, data: PrepData | null): Kit {
  if (mon.set?.moves.length) {
    return { moves: mon.set.moves.map(toId), abilities: mon.set.ability ? [toId(mon.set.ability)] : mon.abilities.map(toId), fromSet: true }
  }
  const pool = data?.learnsets[mon.name]?.moves
  return { moves: pool && data ? expandHiddenPower(pool, data) : [], abilities: mon.abilities.map(toId), fromSet: false }
}

function fills(role: UtilityRole, mon: Kit, data: PrepData | null): boolean {
  const category = role.category ? PREP_FLAG_CATEGORIES.find(c => c.id === role.category) : undefined
  const flags = role.flags ?? category?.flags
  if (flags) {
    const movesCount = mon.fromSet || !role.poolAbilitiesOnly
    return flags.some(f => (f.startsWith('ab:') ? mon.abilities.includes(toId(f.slice(3))) : movesCount && mon.moves.includes(f)))
  }
  return !!category?.match && !!data && mon.moves.some(id => data.moves[id] && category.match!(data.moves[id]))
}

export interface UtilityRow {
  role: UtilityRole
  you: PrepMon[]
  them: PrepMon[]
  /** Pick ids on their side seen doing it in past games (scouted), not just able to. */
  seen: string[]
}

/** Moves and abilities seen in past games, by opponent pick id. */
export type SeenUtility = Record<string, { moves: string[]; abilities: string[] }>

/**
 * Every role for the format with who fills it on each side. Ability roles work before movepools load.
 * A Pokemon seen filling a role is listed even when our movepool data lacks the move.
 */
export function utilityMatrix(mine: PrepMon[], theirs: PrepMon[], data: PrepData | null, rules: Pick<PrepRules, 'doubles'>, seen: SeenUtility = {}): UtilityRow[] {
  const kits = new Map([...mine, ...theirs].map(m => [m, kit(m, data)]))
  return utilityRoles(rules).map(role => {
    const seenIds = theirs.filter(m => seen[m.pickId] && fills(role, {
      moves: seen[m.pickId].moves.map(toId), abilities: seen[m.pickId].abilities.map(toId), fromSet: true,
    }, data)).map(m => m.pickId)
    return {
      role,
      you: mine.filter(m => fills(role, kits.get(m)!, data)),
      them: theirs.filter(m => seenIds.includes(m.pickId) || fills(role, kits.get(m)!, data)),
      seen: seenIds,
    }
  })
}
