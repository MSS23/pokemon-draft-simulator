import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { processDraftTick } from '@/lib/draft-tick'
import { afterResponse, announceDraftProgress } from '@/lib/discord-dispatch'
import { runLeagueUpkeep } from '@/lib/league-upkeep'
import { MAX_DRAFTS_PER_RUN, selectDraftTickPage } from '@/lib/draft-tick-page'
import { createLogger } from '@/lib/logger'

// Service-role sweep across active drafts. Node-only, never cached.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
    const { count: totalActive, error: countError } = await db
      .from('drafts')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active')
      // Soft-deleted drafts keep status='active'; never auto-pick for them.
      .is('deleted_at', null)

    if (countError) {
      log.error('Failed to count active drafts', { error: countError.message })
      return NextResponse.json({ error: 'Query failed' }, { status: 500 })
    }

    const total = totalActive ?? 0
    const { page, pageCount, rangeStart } = selectDraftTickPage(Date.now(), total)
    const { data: activeDrafts, error } = await db
      .from('drafts')
      .select('id')
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('id', { ascending: true })
      .range(rangeStart, rangeStart + MAX_DRAFTS_PER_RUN - 1)

    if (error) {
      log.error('Failed to list active drafts', { error: error.message })
      return NextResponse.json({ error: 'Query failed' }, { status: 500 })
    }

    const drafts = activeDrafts ?? []
    const results = await Promise.allSettled(
      drafts.map((d) => processDraftTick(d.id))
    )

    // Announce picks and skips the sweep made, after the response (never blocks the sweep).
    const moved = drafts.filter((_, i) => {
      const r = results[i]
      return r.status === 'fulfilled' && (r.value.action === 'auto_picked' || r.value.action === 'skipped')
    })
    if (moved.length) afterResponse(() => Promise.all(moved.map(d => announceDraftProgress(db, d.id))))

    afterResponse(() => runLeagueUpkeep(db))

    const advanced = results.filter(
      (r) => r.status === 'fulfilled' && r.value.action !== 'none' && r.value.action !== 'not_expired' && r.value.action !== 'not_active'
    ).length

    if (pageCount > 1) {
      log.info(`Cron swept active-draft page ${page + 1}/${pageCount}`)
    }

    return NextResponse.json(
      { scanned: drafts.length, advanced, totalActive: total, page: page + 1, pageCount },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err) {
    log.error('Cron sweep failed', { error: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
}
