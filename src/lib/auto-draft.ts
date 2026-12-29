/**
 * "Pick instantly from my queue": a participant flag (participants.auto_draft,
 * migration 20261201120000). When it is on, the server tick
 * (src/lib/draft-tick.ts) picks the first valid queued Pokemon for that team
 * on the first tick of its turn instead of waiting for the timer.
 *
 * Only the participant can change it (set_auto_draft checks clerk_user_id()),
 * so guests without a Clerk session cannot turn it on.
 * Feed these to AutoDraftControl (src/components/draft/PickQueueParts.tsx).
 */
import { supabase } from '@/lib/supabase'
import { createLogger } from '@/lib/logger'

const log = createLogger('AutoDraft')

// Column and RPC are not in the generated Database types yet.
interface UntypedClient {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, value: string) => {
        eq: (col: string, value: string) => {
          maybeSingle: () => Promise<{ data: { auto_draft?: boolean | null } | null; error: { message: string } | null }>
        }
      }
    }
  }
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
}

const client = () => supabase as unknown as UntypedClient | null

/** Current flag for this user in this draft (draft UUID). False when unknown. */
export async function getAutoDraft(draftUuid: string, userId: string): Promise<boolean> {
  const db = client()
  if (!db || !draftUuid || !userId) return false
  const { data, error } = await db.from('participants').select('auto_draft').eq('draft_id', draftUuid).eq('user_id', userId).maybeSingle()
  if (error) {
    log.warn('Could not read auto-draft flag', error.message)
    return false
  }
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
