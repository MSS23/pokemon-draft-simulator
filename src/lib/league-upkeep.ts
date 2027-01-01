/**
 * League work that needs no open browser: completing trades whose veto window ended and running weekly waivers.
 * Called by the draft-tick cron after its response. Server only (service role).
 *
 * Both steps are safe to repeat: the RPCs (migration 066) lock what they touch and only take trades and claims
 * that are due, and Discord posts go through the same once-only claim as every other post.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureDraftPrices } from './draft-prices'
import { announceFreeAgency, announceTrade } from './discord-dispatch'
import { createLogger } from './logger'
import { isMissingRpc } from './missing-rpc'
import type { Database } from './supabase'
import { leagueTimeZone } from './trade-deadline'
import { lastWaiverRun, readWaiverRun } from './waiver-rules'

const log = createLogger('league-upkeep')

type Db = SupabaseClient<Database>

const PAGE = 200

/** Tells open league pages to read again: the same topics, event and privacy as the nudges browsers send. Never throws. */
async function nudge(db: Db, leagueId: string): Promise<void> {
  // The hub listens on the first topic, the trades and free agents pages on the second.
  await Promise.all(['league-roster-invalidate', 'league-trades'].map(async topic => {
    try {
      const channel = db.channel(`${topic}:${leagueId}`, { config: { private: true } })
      await channel.httpSend('trade_update', { event: 'league_upkeep' }, { timeout: 5000 })
    } catch (err) {
      log.warn('League nudge not sent', { leagueId, topic, error: err instanceof Error ? err.message : String(err) })
    }
  }))
}

/** Trades waiting to be settled. null when the read fails: then only the nudge is lost. */
async function acceptedTrades(db: Db) {
  const { data, error } = await db.from('trades').select('id, league_id').eq('status', 'accepted').order('id')
  if (error) log.warn('Could not list accepted trades', { error: error.message })
  return data
}

async function settleTrades(db: Db, changed: Set<string>): Promise<void> {
  // The RPC returns completed trades only, and it also cancels those that no longer fit.
  const before = await acceptedTrades(db)
  const { data, error } = await db.rpc('system_settle_due_trades')
  if (error) {
    if (!isMissingRpc(error)) log.error('Could not settle trades', { error: error.message })
    return
  }
  const after = before?.length ? await acceptedTrades(db) : null
  const waiting = new Set(after?.map(t => t.id))
  if (after) before!.filter(t => !waiting.has(t.id)).forEach(t => changed.add(t.league_id))
  for (const id of data ?? []) await announceTrade(db, id)
}

async function runWaivers(db: Db, now: Date, changed: Set<string>): Promise<void> {
  // Every weekly league with claims waiting, page by page, so a busy league never hides another.
  for (let after: string | undefined; ;) {
    const { data, error } = await db.rpc('system_waiver_leagues', { p_after: after, p_limit: PAGE })
    if (isMissingRpc(error)) return
    if (error) throw new Error(error.message)
    const leagues = data ?? []
    for (const league of leagues) {
      // One league failing must not stop the ones after it.
      await runLeague(db, league, now, changed).catch(err => log.error('Waiver run failed', { leagueId: league.league_id, error: err instanceof Error ? err.message : String(err) }))
    }
    if (leagues.length < PAGE) return
    after = leagues[leagues.length - 1].league_id
  }
}

type WaiverLeague = Database['public']['Functions']['system_waiver_leagues']['Returns'][number]

async function runLeague(db: Db, league: WaiverLeague, now: Date, changed: Set<string>): Promise<void> {
  const cutoff = lastWaiverRun(readWaiverRun(league.settings), leagueTimeZone(league.settings, league.draft_settings), now)
  if (Date.parse(league.oldest_claim) > cutoff.getTime()) return
  // An older draft without saved prices gets them first. This throws when they cannot be saved now, and the
  // claims wait for the next run. If there can never be any, the run rejects the claims and says why.
  await ensureDraftPrices(db, league.draft_id)
  const { data, error } = await db.rpc('run_waiver_claims', { p_league_id: league.league_id, p_cutoff: cutoff.toISOString() })
  if (error) {
    log.error('Waiver run failed', { leagueId: league.league_id, error: error.message })
    return
  }
  // A claim was due, so the run decided it: a rejection changes the page too, but is not in `data`.
  changed.add(league.league_id)
  for (const id of data ?? []) await announceFreeAgency(db, id)
}

/** Never throws: one step failing must not stop the other, or the cron. */
export async function runLeagueUpkeep(db: Db, now = new Date()): Promise<void> {
  const changed = new Set<string>()
  for (const step of [() => settleTrades(db, changed), () => runWaivers(db, now, changed)]) {
    try {
      await step()
    } catch (err) {
      log.error('League upkeep step failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }
  await Promise.all([...changed].map(id => nudge(db, id)))
}
