/** `?need=` on the Free Agents page: team gaps as link values, and which free agents fill them. */
import type { Gap } from '@/lib/draft-grades'
import { PREP_FLAG_CATEGORIES, whoLearns } from '@/lib/prep/flags'
import type { PrepData } from '@/lib/prep/types'
import { ATTACK_TYPES, typeCell } from '@/lib/prep/type-matchups'
import { NEED_ROLES } from '@/lib/team-analysis/draft-needs'
import { learnsetKey } from '@/lib/team-analysis/roles'
import type { PokemonTypeName } from '@/utils/type-effectiveness'

export type Need =
  | { key: string; label: string; kind: 'role'; id: string }
  | { key: string; label: string; kind: 'resist'; type: PokemonTypeName }

const ROLE_LABELS = new Map([...NEED_ROLES.doubles, ...NEED_ROLES.singles])
const RESIST = 'resist-'

const toNeed = (key: string): Need | null => {
  const label = ROLE_LABELS.get(key)
  if (label) return { key, label, kind: 'role', id: key }
  const type = ATTACK_TYPES.find(t => key === RESIST + t)
  return type ? { key, label: `Resists ${type.charAt(0).toUpperCase()}${type.slice(1)}`, kind: 'resist', type } : null
}

/** "fakeout,resist-ice" -> needs. Unknown and repeated values are dropped. */
export const parseNeeds = (value: string | null | undefined): Need[] =>
  [...new Set((value ?? '').toLowerCase().split(',').map(s => s.trim()))].map(toNeed).filter((n): n is Need => n !== null)

export const gapNeed = (gap: Gap): string => (gap.kind === 'role' ? gap.id : RESIST + gap.type)

export const freeAgentsHref = (leagueId: string, gaps: readonly Gap[]): string =>
  `/league/${encodeURIComponent(leagueId)}/free-agents${gaps.length ? `?need=${gaps.map(gapNeed).join(',')}` : ''}`

/** True when the need can only be checked against movepools. */
export const needsMovepools = (need: Need): boolean =>
  need.kind === 'role' && PREP_FLAG_CATEGORIES.find(c => c.id === need.id)!.flags!.some(f => !f.startsWith('ab:'))

interface Agent { name: string; types: { name: string }[]; abilities?: string[] }

/** Which of the needs this Pokemon fills. A type it resists only with one of several abilities does not count. */
export function needsMet(mon: Agent, needs: readonly Need[], data: PrepData | null): Need[] {
  const member = { name: learnsetKey(mon.name), abilities: mon.abilities }
  return needs.filter(need => {
    if (need.kind === 'resist') return typeCell({ name: mon.name, types: mon.types.map(t => t.name), abilities: mon.abilities ?? [] }, need.type).mult < 1
    if (!data && needsMovepools(need)) return false
    return PREP_FLAG_CATEGORIES.find(c => c.id === need.id)!.flags!
      .some(f => whoLearns(f, [member], data ?? { moves: {}, learnsets: {} } as PrepData).length > 0)
  })
}

/** Pokemon that fill at least one need, those that fill the most first. No needs = the list unchanged. */
export function filterByNeeds<T extends Agent>(mons: readonly T[], needs: readonly Need[], data: PrepData | null): T[] {
  if (!needs.length) return [...mons]
  return mons.map(mon => ({ mon, met: needsMet(mon, needs, data).length }))
    .filter(x => x.met > 0)
    .sort((a, b) => b.met - a.met)
    .map(x => x.mon)
}
