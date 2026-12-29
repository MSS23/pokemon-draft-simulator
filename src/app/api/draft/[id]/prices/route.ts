/**
 * POST /api/draft/[id]/prices: makes sure the draft has saved Pokemon prices before a free agent
 * claim. Takes no body: the server works the prices out from the draft's own format
 * (ensureDraftPrices). For a team owner, the host or a commissioner of the draft's leagues.
 * Answers { ready: true }, or { ready: false, reason } when no price can be worked out.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { ensureDraftPrices } from '@/lib/draft-prices'
import { createLogger } from '@/lib/logger'

const log = createLogger('api/draft/prices')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth()
  if (!userId) return reply({ error: 'Sign in to claim free agents.' }, 401)
  const { id } = await params
  if (!UUID.test(id)) return reply({ error: 'Draft not found.' }, 404)
  try {
    const db = createServiceRoleClient()
    const [draft, teams, leagues] = await Promise.all([
      db.from('drafts').select('host_id').eq('id', id).maybeSingle(),
      db.from('teams').select('id').eq('draft_id', id).eq('owner_id', userId).limit(1),
      db.from('leagues').select('settings').eq('draft_id', id),
    ])
    const failed = draft.error ?? teams.error ?? leagues.error
    if (failed) throw new Error(failed.message)
    if (!draft.data) return reply({ error: 'Draft not found.' }, 404)
    const member = draft.data.host_id === userId || !!teams.data?.length
      || (leagues.data ?? []).some(l => (l.settings as { commissionerId?: string } | null)?.commissionerId === userId)
    if (!member) return reply({ error: 'You are not part of this draft.' }, 403)
    return reply(await ensureDraftPrices(db, id))
  } catch (error) {
    log.error('prices failed', error instanceof Error ? error.message : error)
    return reply({ error: 'Could not check the prices of this draft. Try again.' }, 500)
  }
}
