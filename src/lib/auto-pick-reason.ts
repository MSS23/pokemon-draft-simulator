/**
 * The server's record of the picks it made for a player: one private_game_notes row per pick and
 * owner, written by draft-tick and read back only by that owner (/api/draft/[id]/auto-picks).
 * Never put any of it in drafts.settings or another row the room can read, not even without the
 * reason: in an untimed draft every automatic pick is a queue pick, and a queue is private.
 */
export type AutoPickReason = 'timeout' | 'auto_draft'
export type AutoPickSource = 'queue' | 'best_available' | 'cheapest'
export interface OwnAutoPick { pickId: string; reason: AutoPickReason; source?: AutoPickSource }

const REASONS: readonly unknown[] = ['timeout', 'auto_draft'] satisfies AutoPickReason[]
const SOURCES: readonly unknown[] = ['queue', 'best_available', 'cheapest'] satisfies AutoPickSource[]

/** The start of every record key of one draft; the pick id follows. */
export const autoPickKeyPrefix = (draftId: string) => `auto-pick:${draftId}:`

/** One stored row, or null when it is not a well-formed record. */
export function readAutoPick(draftId: string, row: { notebook_key: string; book: unknown }): OwnAutoPick | null {
  const { reason, source } = (row.book ?? {}) as Partial<OwnAutoPick>
  if (!reason || !REASONS.includes(reason)) return null
  return { pickId: row.notebook_key.slice(autoPickKeyPrefix(draftId).length), reason, ...(SOURCES.includes(source) && { source }) }
}
