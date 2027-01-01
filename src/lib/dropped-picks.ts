/**
 * Pokemon dropped in free agency (migration 069). Their pick row is gone, so their KO and status rows
 * name them in the dropped_* columns, and dropped_picks keeps the Pokemon under the same id as before.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './supabase'

type Id = string | null | undefined

/** The Pokemon that fainted: a current pick or a dropped one. Null on a kill tally. */
export const victimKey = (row: { pick_id?: Id; dropped_pick_id?: Id }): string | null => row.pick_id ?? row.dropped_pick_id ?? null
/** The Pokemon that scored the KO: a current pick or a dropped one. */
export const scorerKey = (row: { scorer_pick_id?: Id; dropped_scorer_pick_id?: Id }): string | null =>
  row.scorer_pick_id ?? row.dropped_scorer_pick_id ?? null

/** True when the database does not have the table yet (its migration is not applied). */
export const isMissingTable = (error: { code?: string } | null | undefined): boolean =>
  error?.code === 'PGRST205' || error?.code === '42P01'

export interface DroppedPick {
  id: string
  team_id: string
  pokemon_id: string
  pokemon_name: string
  cost: number
  teams: { name: string } | null
}

/** Dropped Pokemon of a draft or a team, or by id. None while the table does not exist; other errors throw. */
export async function loadDroppedPicks(
  db: SupabaseClient<Database>, column: 'id' | 'draft_id' | 'team_id', values: string[],
): Promise<DroppedPick[]> {
  if (!values.length) return []
  const { data, error } = await db.from('dropped_picks')
    .select('id, team_id, pokemon_id, pokemon_name, cost, teams(name)').in(column, values)
  if (error && !isMissingTable(error)) throw new Error(`Failed to load dropped Pokemon: ${error.message}`)
  return (data ?? []) as unknown as DroppedPick[]
}

/** The Pokemon behind these ids, whichever team has them now: current picks first, then dropped ones. */
export async function loadPicksById(
  db: SupabaseClient<Database>, keys: (string | null)[],
): Promise<Map<string, DroppedPick & { dropped?: true }>> {
  const ids = [...new Set(keys.filter((id): id is string => !!id))]
  if (!ids.length) return new Map()
  const found = new Map<string, DroppedPick & { dropped?: true }>()
  // 100 at a time keeps the request address short for a whole league.
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100)
    const { data, error } = await db.from('picks').select('id, team_id, pokemon_id, pokemon_name, cost, teams(name)').in('id', chunk)
    if (error) throw new Error(`Failed to load Pokemon: ${error.message}`)
    for (const p of (data ?? []) as unknown as DroppedPick[]) found.set(p.id, p)
    for (const p of await loadDroppedPicks(db, 'id', chunk.filter(id => !found.has(id)))) found.set(p.id, { ...p, dropped: true })
  }
  return found
}
