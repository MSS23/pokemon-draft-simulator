import { supabase } from './supabase'
import { createLogger } from '@/lib/logger'

const log = createLogger('DraftBroadcast')

/**
 * Send a broadcast on a draft's realtime topic (`draft:<draft uuid>`; the RLS
 * policies cast that segment to uuid, so never pass the room code).
 *
 * Only sends on the page's live channel once it has joined. Two old patterns
 * are gone on purpose:
 * - a throwaway `supabase.channel(topic)` returns the EXISTING live channel,
 *   so removeChannel() afterwards tore down the page's subscription;
 * - send() on an unjoined channel falls back to POST /realtime/v1/api/broadcast,
 *   which 401s when that request carries no valid JWT.
 * Broadcasts are only a refetch nudge: postgres_changes and the DB stay the
 * source of truth, so skipping one is safe.
 */
export async function broadcastOnDraftChannel(
  draftId: string,
  event: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!supabase) return
  const topic = `realtime:draft:${draftId}`
  const live = supabase.getChannels().find((c) => c.topic === topic)
  if (!live || (live.state as string) !== 'joined') {
    log.info(`Skipping ${event} broadcast: draft channel not joined`)
    return
  }
  await live.send({ type: 'broadcast', event, payload })
}
