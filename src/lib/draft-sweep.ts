/**
 * Which running drafts the five-minute cron can leave alone, worked out from its own list query. Most active drafts
 * have nothing due, and processDraftTick reads each one again with several queries.
 * It only ever says "nothing to do": a draft that may be due goes through processDraftTick, which reads fresh state.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseDraftClockSettings, turnElapsedSeconds, type TurnClockState } from '@/lib/draft-clock'
import { isMissingTable } from '@/lib/dropped-picks'
import type { Database } from '@/lib/supabase'

/** Single settings keys, because the whole settings hold the pool and every team sheet. */
export const SWEEP_COLUMNS = 'id, format, current_turn, turn_started_at, custom_format_id, '
  + ['timeLimit', 'skipPenaltySeconds', 'quietHours', 'turnClockSegments', 'turnResumedAt', 'turnPausedAt'].map(k => `${k}:settings->${k}`).join(', ')
  + ', firstPoolKey:settings->customPoolKeys->>0'

export interface SweepDraft extends TurnClockState {
  id: string
  format: string
  current_turn: number | null
  turn_started_at: string | null
  custom_format_id: string | null
  timeLimit?: unknown
  skipPenaltySeconds?: unknown
  quietHours?: unknown
  firstPoolKey?: string | null
}

/** True when a tick of this snake draft would change nothing, provided nobody in it has auto-draft on. */
export function nothingDue(draft: SweepDraft, now = Date.now()): boolean {
  if (draft.format !== 'snake') return false
  // processDraftTick saves the missing pool keys of an old custom draft.
  if (draft.custom_format_id && draft.firstPoolKey == null) return false
  if (!draft.turn_started_at || draft.current_turn == null) return true
  const { timeLimit, skipPenaltySeconds, quietHours } = parseDraftClockSettings(draft)
  if (timeLimit <= 0) return true
  // Whether this team owes the penalty is not known here, so the shorter limit counts.
  const limit = skipPenaltySeconds > 0 ? Math.min(timeLimit, skipPenaltySeconds) : timeLimit
  return turnElapsedSeconds(draft.turn_started_at, now, quietHours, draft) < limit
}

const PAGE = 1000

/** Running drafts in which somebody has auto-draft on; null when that is not known for certain. */
async function autoDraftIds(db: SupabaseClient<Database>): Promise<Set<string> | null> {
  // Not in the generated types: both tables' relation to drafts, and the opt-in table (069).
  const untyped = db as unknown as SupabaseClient
  const running = (table: string) => untyped.from(table).select('draft_id, drafts!inner(status)').eq('drafts.status', 'active').limit(PAGE)
  const [optIns, legacy] = await Promise.all([running('auto_draft_opt_ins'), running('participants').eq('auto_draft', true)])
  if ((optIns.error && !isMissingTable(optIns.error)) || legacy.error) return null
  const rows = [...(optIns.data ?? []), ...(legacy.data ?? [])]
  // A full page may hide more.
  return (optIns.data?.length ?? 0) >= PAGE || (legacy.data?.length ?? 0) >= PAGE ? null : new Set(rows.map(r => r.draft_id as string))
}

/** The ids of `drafts` that processDraftTick can skip in this run. */
export async function idleDraftIds(db: SupabaseClient<Database>, drafts: SweepDraft[]): Promise<Set<string>> {
  const idle = drafts.filter(d => nothingDue(d))
  const auto = idle.length ? await autoDraftIds(db) : null
  return new Set(auto ? idle.filter(d => !auto.has(d.id)).map(d => d.id) : [])
}
