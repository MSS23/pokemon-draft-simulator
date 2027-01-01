/**
 * "Your turn came up" to a locked phone or a closed page. One neutral text, without a draft, team or account name: it
 * stays true when it arrives late, and it tells the next person who uses the device nothing. Runs after the response, never
 * throws and does nothing without VAPID keys (web-push.ts). Any number of callers may report one turn: the row in
 * draft_push_turns (migration 20270103150000) lets one of them send. The cron calls it for every running draft, so a
 * turn that began in the night pause, or that nobody reported, is announced within five minutes.
 * It says nothing about how the turn before ended: an automatic pick is private (see auto-pick-reason.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'
import { createLogger } from '@/lib/logger'
import { effectiveElapsedSeconds, parseDraftClockSettings, quietStatus, remainingTurnSeconds, turnTimeLimit, type QuietHours, type TurnClockState } from '@/lib/draft-clock'
import { auctionNominatorTeamId } from '@/utils/draft'
import { sendPush, vapidKeys } from '@/lib/web-push'

const log = createLogger('draft-push')
/** How long a push service keeps an alert for a phone that is offline, in an untimed draft. */
const UNTIMED_TTL_S = 15 * 60
/** Devices of one account that get an alert: the newest ones. */
export const MAX_DEVICES = 20

/** `seconds` from now, cut at the start of the next night pause. */
function untilNightPause(seconds: number, quietHours: QuietHours | null): number {
  const now = Date.now()
  let ttl = seconds
  // Each round takes off a pause that ends inside the time; one that only begins inside it leaves exactly its start.
  for (let next; (next = effectiveElapsedSeconds(now, now + ttl * 1000, quietHours)) < ttl;) ttl = next
  return Math.floor(ttl)
}

const TURNS_PER_REQUEST = 50

/**
 * The drafts whose listed turn nobody has announced yet, for the cron: a few requests instead of two or three for each
 * draft. When they cannot be read, all of them: pushDraftTurn checks everything again.
 */
export async function unannouncedTurns(db: SupabaseClient<Database>, drafts: { id: string; current_turn: number | null }[]): Promise<string[]> {
  if (!vapidKeys()) return []
  const announced = new Set<string>()
  for (let i = 0; i < drafts.length; i += TURNS_PER_REQUEST) {
    const turns = drafts.slice(i, i + TURNS_PER_REQUEST).filter(d => d.current_turn).map(d => `and(draft_id.eq.${d.id},turn.eq.${d.current_turn})`)
    if (!turns.length) continue
    const { data } = await (db as unknown as SupabaseClient).from('draft_push_turns').select('draft_id').or(turns.join(','))
    data?.forEach(row => announced.add(row.draft_id))
  }
  return drafts.filter(d => !announced.has(d.id)).map(d => d.id)
}

export async function pushDraftTurn(db: SupabaseClient<Database>, draftId: string): Promise<void> {
  const keys = vapidKeys()
  if (!keys) return
  // draft_push_turns is not in the generated types.
  const claims = () => (db as unknown as SupabaseClient).from('draft_push_turns')
  const read = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
    if (error) throw new Error(error.message)
    return data
  }
  try {
    /** The draft while it is somebody's turn right now, else null. */
    const running = async () => {
      const draft = read(await db.from('drafts').select('room_code, status, format, current_turn, turn_started_at, settings, deleted_at').eq('id', draftId).maybeSingle())
      if (!draft?.room_code || !draft.current_turn || !draft.turn_started_at || draft.status !== 'active' || draft.deleted_at) return null
      const clock = parseDraftClockSettings(draft.settings)
      if (quietStatus(Date.now(), clock.quietHours).isQuiet) return null
      const auction = draft.format === 'auction'
      // With a live lot everyone bids: it is nobody's turn.
      if (auction && read(await db.from('auctions').select('id').eq('draft_id', draftId).eq('status', 'active').limit(1))?.length) return null
      return { auction, clock, room: draft.room_code.toLowerCase(), settings: draft.settings, startedAt: draft.turn_started_at, turn: draft.current_turn }
    }
    const draft = await running()
    if (!draft) return
    const { auction, clock, turn } = draft
    if (read(await claims().select('draft_id').eq('draft_id', draftId).eq('turn', turn).maybeSingle())) return

    const teams = read(await db.from('teams').select('id, draft_order, timeout_penalty_pending').eq('draft_id', draftId)) as unknown as { id: string; draft_order: number; timeout_penalty_pending: boolean | null }[]
    const teamId = auction
      ? auctionNominatorTeamId(turn, teams.map(t => ({ id: t.id, draftOrder: t.draft_order })))
      : read(await db.rpc('get_current_team_id', { p_draft_id: draftId, p_turn: turn, p_total_teams: teams.length }))
    if (typeof teamId !== 'string') return

    const penalty = !auction && !!teams.find(t => t.id === teamId)?.timeout_penalty_pending
    const limit = turnTimeLimit(clock, penalty)
    const timeLeft = (d: typeof draft) => remainingTurnSeconds(d.startedAt, limit, Date.now(), clock.quietHours, d.settings as TurnClockState | null)
    if (limit > 0 && timeLeft(draft) <= 0) return

    const people = read(await db.from('participants').select('user_id').eq('draft_id', draftId).eq('team_id', teamId)) ?? []
    // A guest cannot prove who they are, so guests have no devices.
    const users = people.flatMap(p => (p.user_id && !p.user_id.startsWith('guest-') ? [p.user_id] : []))
    const devices = users.length
      ? read(await db.from('push_subscriptions').select('endpoint, p256dh, auth, user_id').in('user_id', users).order('updated_at', { ascending: false }).limit(MAX_DEVICES)) ?? []
      : []

    // Claimed with no device too, so the cron does not read all this again for the same turn.
    const claim = read(await (db as unknown as SupabaseClient).rpc('claim_push_turn', { p_draft_id: draftId, p_turn: turn }))
    if (!claim || !devices.length) return

    let reached = false
    const gone: string[] = []
    try {
      // The pick, a pause or a nomination may have happened since the first look.
      const now = await running()
      const left = now ? timeLeft(now) : 0
      if (now?.turn !== turn || (limit > 0 && left <= 0)) return
      const alert = {
        title: auction ? 'Your turn to nominate came up' : 'Your turn came up',
        body: `Open the draft room to see if it is still your ${auction ? 'turn' : 'pick'}.`,
        url: `/draft/${now.room}`,
        tag: `draft-turn-${now.room}`,
      }
      const ttl = untilNightPause(limit > 0 ? left : UNTIMED_TTL_S, now.clock.quietHours)
      await Promise.all(devices.map(async device => {
        const result = await sendPush(device, alert, keys, { ttl, topic: draftId.replace(/-/g, '') })
        if (result === 'sent') reached = true
        else if (result === 'gone') gone.push(device.endpoint)
        else log.warn('a push service refused an alert', result)
      }))
    } finally {
      // Nobody was told: the next caller (after a resume: the cron) may announce this turn.
      if (!reached) read(await claims().delete().eq('id', claim))
    }
    if (gone.length) read(await db.from('push_subscriptions').delete().in('endpoint', gone))
  } catch (err) {
    log.warn('pick alert failed', err instanceof Error ? err.message : err)
  }
}
