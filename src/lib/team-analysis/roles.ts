/**
 * Role / utility coverage for Team HQ: who learns each flagged move (FLAG_CATEGORIES)
 * and which categories nobody on the roster covers.
 */
import type { Pokemon } from '@/types'
import { FLAG_CATEGORIES, flagMatrix } from '@/lib/prep/flags'
import type { PrepData } from '@/lib/prep/types'

/**
 * Learnset key (catalogue name) for a Pokemon.name. Pool names are the title-cased
 * catalogue slug ("Charizard-Mega-Y" -> "charizard-mega-y", "Rotom-Wash" -> "rotom-wash").
 */
export const learnsetKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, '-')

export interface RoleRow {
  category: string
  categoryLabel: string
  flag: string
  /** Move or ability name. */
  label: string
  /** Pokemon.name of each roster member that learns it (or has the ability). */
  learners: string[]
}

/**
 * Every flagged move row with its learners (rows nobody learns are kept, so the UI can grey them),
 * plus "missing": categories nobody on the roster covers (e.g. no Fake Out, no speed control).
 */
export function roleCoverage(
  roster: Array<Pick<Pokemon, 'name' | 'abilities'>>,
  data: PrepData,
): { rows: RoleRow[]; missing: { category: string; label: string }[] } {
  const byKey = new Map(roster.map(p => [learnsetKey(p.name), p.name]))
  const team = roster.map(p => ({ name: learnsetKey(p.name), abilities: p.abilities }))
  const labels = new Map(FLAG_CATEGORIES.map(c => [c.id, c.label]))
  const rows = flagMatrix(team, data).map(r => ({
    category: r.category,
    categoryLabel: labels.get(r.category) ?? r.category,
    flag: r.flag,
    label: r.label,
    learners: r.learners.map(k => byKey.get(k) ?? k),
  }))
  const covered = new Set(rows.filter(r => r.learners.length).map(r => r.category))
  const missing = FLAG_CATEGORIES.filter(c => !covered.has(c.id)).map(c => ({ category: c.id, label: c.label }))
  return { rows, missing }
}

export type RoleGroupId = 'core' | 'support' | 'damage'

/** Plain-language title, one-line hint and "missing" sentence per FLAG_CATEGORIES id. */
export const ROLE_COPY: Record<string, { title: string; hint: string; none: string }> = {
  speed: { title: 'Speed control', hint: 'Tailwind, Trick Room, Icy Wind, Electroweb, Thunder Wave, Scary Face', none: 'No speed control' },
  fakeout: { title: 'Fake Out', hint: 'Makes a foe flinch on the first turn', none: 'Nobody can Fake Out' },
  protect: { title: 'Protect moves', hint: 'Protect, Detect, Wide Guard and the other shields', none: 'Nobody can Protect' },
  redirect: { title: 'Redirection', hint: 'Follow Me, Rage Powder, Lightning Rod, Storm Drain', none: 'Nothing redirects attacks' },
  priority: { title: 'Priority attacks', hint: 'Attacks that move first, such as Sucker Punch or Extreme Speed', none: 'No priority attacks' },
  pivot: { title: 'Pivoting (switch out after attacking)', hint: 'U-turn, Volt Switch, Flip Turn, Parting Shot', none: 'Nobody can pivot out' },
  screens: { title: 'Screens', hint: 'Reflect, Light Screen, Aurora Veil', none: 'No screens' },
  field: { title: 'Weather and terrain', hint: 'Sun, rain, sand, snow or a terrain, by move or ability', none: 'No weather or terrain' },
  disruption: { title: 'Disruption (Taunt, Encore, sleep)', hint: 'Taunt, Encore, Imprison, Disable, Spore, Sleep Powder', none: 'No disruption' },
  haze: { title: 'Stat reset', hint: 'Haze or Clear Smog wipe the foe\'s stat boosts', none: 'Nothing resets stat boosts' },
  setup: { title: 'Stat boosting (setup)', hint: 'Swords Dance, Nasty Plot, Calm Mind, Dragon Dance and more', none: 'No setup moves' },
  spread: { title: 'Spread attacks (hit both foes)', hint: 'Moves that hit both foes, such as Earthquake or Heat Wave', none: 'No spread attacks' },
}

export const ROLE_GROUPS: Array<{ id: RoleGroupId; title: string; roles: string[] }> = [
  { id: 'core', title: 'Core', roles: ['speed', 'fakeout', 'protect', 'redirect', 'priority', 'pivot'] },
  { id: 'support', title: 'Support', roles: ['screens', 'field', 'disruption', 'haze'] },
  { id: 'damage', title: 'Damage and setup', roles: ['setup', 'spread'] },
]

export interface RoleCard {
  id: string
  title: string
  hint: string
  /** Sentence for the summary chip when nobody covers it. */
  none: string
  /** Pokemon.name of each roster member that fills the role, in roster order. */
  learners: string[]
  /** Moves (or abilities) someone learns, with their learners. */
  moves: Array<{ label: string; learners: string[] }>
  /** Fixed moves of the category, for "Nobody learns any of: ..."; empty for open-ended categories. */
  options: string[]
}

export interface RoleView {
  covered: number
  total: number
  /** Missing roles in group order (for the summary strip). */
  missing: RoleCard[]
  /** Groups in ROLE_GROUPS order; inside a group missing cards come first, then the given order. */
  groups: Array<{ id: RoleGroupId; title: string; cards: RoleCard[] }>
}

/** Team HQ "Roles" view: plain labels, covered / missing, grouped Core / Support / Damage and setup. */
export function roleView(roster: Array<Pick<Pokemon, 'name' | 'abilities'>>, data: PrepData): RoleView {
  const { rows } = roleCoverage(roster, data)
  const order = roster.map(p => p.name)
  const card = (id: string): RoleCard => {
    const mine = rows.filter(r => r.category === id)
    const who = new Set(mine.flatMap(r => r.learners))
    const category = FLAG_CATEGORIES.find(c => c.id === id)
    return {
      id,
      ...ROLE_COPY[id],
      learners: order.filter((n, i) => who.has(n) && order.indexOf(n) === i),
      moves: mine.filter(r => r.learners.length).map(r => ({ label: r.label, learners: r.learners })),
      options: category?.flags ? mine.map(r => r.label) : [],
    }
  }
  const groups = ROLE_GROUPS.map(g => {
    const cards = g.roles.map(card)
    return { id: g.id, title: g.title, cards: [...cards.filter(c => !c.learners.length), ...cards.filter(c => c.learners.length)] }
  })
  const all = ROLE_GROUPS.flatMap(g => g.roles.map(id => groups.flatMap(x => x.cards).find(c => c.id === id)!))
  const missing = all.filter(c => !c.learners.length)
  return { covered: all.length - missing.length, total: all.length, missing, groups }
}
