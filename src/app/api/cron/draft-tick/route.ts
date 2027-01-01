import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { processDraftTick, type TickResult } from '@/lib/draft-tick'
import { afterResponse, announceDraftProgress } from '@/lib/discord-dispatch'
import { pushDraftTurn, unannouncedTurns } from '@/lib/draft-push'
import { idleDraftIds, SWEEP_COLUMNS, type SweepDraft } from '@/lib/draft-sweep'
import { runLeagueUpkeep } from '@/lib/league-upkeep'
import { MAX_DRAFTS_PER_RUN, selectDraftTickPage } from '@/lib/draft-tick-page'
import { createLogger } from '@/lib/logger'
import { withTimeout } from '@/lib/with-timeout'

// Service-role sweep across active drafts. Node-only, never cached.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// The sweep and the league upkeep after the response share this. Work cut short is still due in the next run.
export const maxDuration = 60

const PARALLEL_DRAFTS = 10
const SWEEP_BUDGET_MS = 25_000

const log = createLogger('api/cron/draft-tick')

/**
 * Vercel Cron backstop that guarantees drafts make progress even when no client
 * is connected to drive the timer. Configured in vercel.json to run every
 * five minutes. Sweeps a page of active drafts and advances any whose turn /
 * auction has timed out. Idempotent with the client-triggered
 * /api/draft/[id]/tick route. After the response it also completes trades whose
 * veto window ended and runs weekly waivers (league-upkeep.ts).
 *
 * Auth: Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` when
 * CRON_SECRET is set in the project env. We reject anything else so the
 * endpoint can't be driven by the public.
 */
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    log.error('CRON_SECRET not configured — refusing to run')
    return NextResponse.json({ error: 'Not configured' }, { status: 503 })
  }

  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const db = createServiceRoleClient()
    const activeFrom = (start: number) => db
      .from('drafts')
      .select(SWEEP_COLUMNS, { count: 'exact' })
      .eq('status', 'active')
      // Soft-deleted drafts keep status='active'; never auto-pick for them.
      .is('deleted_at', null)
      .order('id', { ascending: true })
      .range(start, start + MAX_DRAFTS_PER_RUN - 1)

    // The first page also says how many there are; another page is read only when it is this run's turn.
    let active = await activeFrom(0)
    const total = active.count ?? 0
    const { page, pageCount, rangeStart } = selectDraftTickPage(Date.now(), total)
    if (!active.error && rangeStart > 0) active = await activeFrom(rangeStart)
    if (active.error) {
      log.error('Failed to list active drafts', { error: active.error.message })
      return NextResponse.json({ error: 'Query failed' }, { status: 500 })
    }

    const drafts = (active.data ?? []) as unknown as SweepDraft[]
    const idle = await idleDraftIds(db, drafts)
    // A random first draft: a run that hits the time limit must not always miss the same ones.
    const start = Math.floor(Math.random() * drafts.length)
    const queue = [...drafts.slice(start), ...drafts.slice(0, start)].filter((d) => !idle.has(d.id))
    const results: TickResult[] = []
    const failures: { draftId: string; error: string }[] = []
    let next = 0
    let timeUp = false
    const announce = (done: TickResult[]) => Promise.all(done
      .filter((r) => r.action === 'auto_picked' || r.action === 'skipped')
      .map((r) => announceDraftProgress(db, r.draftId)))
    const worker = async () => {
      while (!timeUp && next < queue.length) {
        const { id } = queue[next++]
        try {
          const result = await processDraftTick(id)
          results.push(result)
          // After the time limit nothing waits for the others: one of them may never answer.
          if (timeUp) await Promise.all([announce([result]), result.action !== 'not_active' && pushDraftTurn(db, id)])
        } catch (err) {
          failures.push({ draftId: id, error: err instanceof Error ? err.message : String(err) })
        }
      }
    }
    // Drafts left over wait for the next run or a client's tick; every step is safe to repeat.
    const sweep = Promise.all(Array.from({ length: PARALLEL_DRAFTS }, worker))
    await withTimeout(sweep, SWEEP_BUDGET_MS).catch(() => { timeUp = true })
    const unfinished = queue.length - results.length - failures.length
    if (failures.length || unfinished) {
      log.error('Cron sweep incomplete', { failed: failures.length, unfinished, ...failures[0] })
    }

    // Announce picks and skips the sweep made, after the response (never blocks the sweep).
    const inTime = [...results]
    afterResponse(() => announce(inTime))
    // Drafts still in progress at the time limit finish, and are announced, after the response.
    afterResponse(() => sweep)
    // Every running draft, not only those that moved: a turn that began in the night pause is announced when it ends.
    afterResponse(async () => {
      const moved = inTime.filter((r) => !['none', 'not_expired', 'not_active'].includes(r.action)).map((r) => r.draftId)
      const still = new Set([...idle, ...inTime.filter((r) => r.action === 'none' || r.action === 'not_expired').map((r) => r.draftId)])
      const running = [...moved, ...await unannouncedTurns(db, drafts.filter((d) => still.has(d.id)))]
      for (let i = 0; i < running.length; i += PARALLEL_DRAFTS) {
        await Promise.all(running.slice(i, i + PARALLEL_DRAFTS).map((id) => pushDraftTurn(db, id)))
      }
    })

    afterResponse(() => runLeagueUpkeep(db))

    const advanced = results.filter(
      (r) => r.action !== 'none' && r.action !== 'not_expired' && r.action !== 'not_active'
    ).length

    if (pageCount > 1) {
      log.info(`Cron swept active-draft page ${page + 1}/${pageCount}`)
    }

    return NextResponse.json(
      { scanned: drafts.length, advanced, failed: failures.length, unfinished, totalActive: total, page: page + 1, pageCount },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err) {
    log.error('Cron sweep failed', { error: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
}
