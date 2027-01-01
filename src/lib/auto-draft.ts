/**
 * "Pick instantly from my queue": a row in auto_draft_opt_ins (migration
 * 20270101120000; the participants.auto_draft column before it). When it is on, the server tick
 * (src/lib/draft-tick.ts) picks the first valid queued Pokemon for that team
 * on the first tick of its turn instead of waiting for the timer.
 *
 * Only the participant can change it (set_auto_draft checks clerk_user_id()),
 * so guests without a Clerk session cannot turn it on.
 * Feed these to AutoDraftControl (src/components/draft/PickQueueParts.tsx).
 */
import { supabase } from '@/lib/supabase'
import { isMissingTable } from '@/lib/dropped-picks'

// The column and RPC are not in the generated Database types.
interface UntypedClient {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, value: string) => {
        eq: (col: string, value: string) => {
          maybeSingle: () => Promise<{ data: { auto_draft?: boolean | null } | null; error: { message: string } | null }>
        }
        limit: (n: number) => Promise<{ data: { participant_id: string }[] | null; error: { message: string; code?: string } | null }>
      }
    }
  }
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
}

const client = () => supabase as unknown as UntypedClient | null

/** Current flag for this user in this draft (draft UUID). Throws when it cannot be read: unknown is never "off". */
export async function getAutoDraft(draftUuid: string, userId: string): Promise<boolean> {
  const db = client()
  if (!db || !draftUuid || !userId) return false
  // Row level security returns the caller's own opt-in only.
  const mine = await db.from('auto_draft_opt_ins').select('participant_id').eq('draft_id', draftUuid).limit(1)
  if (!mine.error) return (mine.data ?? []).length > 0
  if (!isMissingTable(mine.error)) throw new Error(mine.error.message)
  // A database without migration 20270101120000.
  const { data, error } = await db.from('participants').select('auto_draft').eq('draft_id', draftUuid).eq('user_id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.auto_draft === true
}

/**
 * Turn auto-draft on or off for the signed-in user. Resolves true when saved,
 * false when the user has no participant row in this draft (or is not signed in).
 * Throws on a network/RPC error so the caller can roll back its toggle.
 */
export async function setAutoDraft(draftUuid: string, enabled: boolean): Promise<boolean> {
  const db = client()
  if (!db) throw new Error('Supabase not available')
  const { data, error } = await db.rpc('set_auto_draft', { p_draft_id: draftUuid, p_enabled: enabled })
  if (error) throw new Error(error.message || 'Could not update auto-draft')
  return data === true
}
