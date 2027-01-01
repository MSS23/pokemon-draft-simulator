import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { guarded } from '@/lib/api-guard'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { pushDraftTurn } from '@/lib/draft-push'
import { afterResponse, announceDraftProgress, announceFreeAgency, announceMatchResult, announceTrade } from '@/lib/discord-dispatch'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const schema = z.strictObject({
  kind: z.enum(['draft', 'turn', 'match', 'trade', 'waiver']),
  id: z.string().regex(UUID),
})

/**
 * "Something changed, post it if Discord is connected." The caller only names
 * the record; the server reads every fact itself, posts only completed
 * records, and posts each once. Answers 202 at once: the post runs after the
 * response, so Discord can never slow a pick or an approval.
 */
export const POST = guarded('api/discord/notify', async (request: NextRequest) => {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  const { kind, id } = parsed.data
  afterResponse(async () => {
    const db = createServiceRoleClient()
    if (kind === 'draft') await Promise.all([announceDraftProgress(db, id), pushDraftTurn(db, id)])
    else if (kind === 'turn') await pushDraftTurn(db, id)
    else if (kind === 'match') await announceMatchResult(db, id)
    else if (kind === 'trade') await announceTrade(db, id)
    else await announceFreeAgency(db, id)
  })
  return NextResponse.json({ queued: true }, { status: 202 })
})
