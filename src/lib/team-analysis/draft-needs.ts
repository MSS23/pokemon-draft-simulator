/** What a roster still needs, for the strip shown while drafting (live room and mock draft). */
import { PREP_FLAG_CATEGORIES, whoLearns } from '@/lib/prep/flags'
import type { PrepData } from '@/lib/prep/types'
import { teamTypeChart } from '@/lib/prep/type-matchups'
import type { PokemonTypeName } from '@/utils/type-effectiveness'
import { learnsetKey } from './roles'

/** This many of the team weak to one attacking type makes it a shared weakness. */
export const SHARED_WEAKNESS = 3

export interface NeedsMon {
  name: string
  types: string[]
  abilities?: string[]
  /** Species base Speed. */
  speed?: number
}

export interface NeedRole {
  id: string
  label: string
  /** Names that fill it; null while movepools load (or could not). */
  have: string[] | null
}

export interface DraftNeeds {
  weaknesses: { type: PokemonTypeName; count: number }[]
  fastest: { name: string; speed: number } | null
  roles: NeedRole[]
}

// Entry hazards matter over a long singles game; a four-turn doubles game wants Fake Out and redirection.
export const NEED_ROLES: Record<'doubles' | 'singles', [string, string][]> = {
  doubles: [['intimidate', 'Intimidate'], ['speed', 'Speed control'], ['fakeout', 'Fake Out'], ['redirect', 'Redirection']],
  singles: [['hazards', 'Hazards'], ['removal', 'Hazard removal'], ['speed', 'Speed control'], ['intimidate', 'Intimidate']],
}

export function draftNeeds(roster: NeedsMon[], data: PrepData | null, doubles: boolean): DraftNeeds {
  const weaknesses = teamTypeChart(roster.map(m => ({ name: m.name, types: m.types.map(t => t.toLowerCase()), abilities: m.abilities ?? [] }))).rows
    .filter(r => r.weak >= SHARED_WEAKNESS)
    .map(r => ({ type: r.type, count: r.weak }))
    .sort((a, b) => b.count - a.count)
  const fastest = roster.reduce<DraftNeeds['fastest']>(
    (best, m) => (m.speed != null && m.speed > (best?.speed ?? -1) ? { name: m.name, speed: m.speed } : best), null)
  const team = roster.map(m => ({ name: learnsetKey(m.name), abilities: m.abilities }))
  const roles = NEED_ROLES[doubles ? 'doubles' : 'singles'].map(([id, label]) => {
    const flags = PREP_FLAG_CATEGORIES.find(c => c.id === id)!.flags!
    if (!data && flags.some(f => !f.startsWith('ab:'))) return { id, label, have: null }
    const names = new Set(flags.flatMap(f => whoLearns(f, team, data ?? { moves: {}, learnsets: {} } as PrepData)))
    return { id, label, have: roster.filter((_, i) => names.has(team[i].name)).map(m => m.name) }
  })
  return { weaknesses, fastest, roles }
}
