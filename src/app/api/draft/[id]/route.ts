import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { createLogger } from '@/lib/logger'
import { guarded } from '@/lib/api-guard'
import { roomCodes } from '@/lib/room-utils'

const log = createLogger('api/draft/[id]')

/**
 * Soft-delete a draft (host only). Done server-side because the live RLS
 * policy on public.drafts rejects the browser's UPDATE that sets deleted_at
 * ("new row violates row-level security policy"), so every host saw
 * "Failed to delete". `id` is the room code.
 */
export const DELETE = guarded('api/draft/[id]', async (_request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })

  const roomCode = (await params).id.trim().toLowerCase()
  if (!/^[a-z0-9]{6}$/.test(roomCode)) {
    return NextResponse.json({ error: 'Invalid room code.' }, { status: 400 })
  }

  const db = createServiceRoleClient()
  const { data: draft, error: draftError } = await db
    .from('drafts')
    .select('id, host_id, deleted_at')
    .in('room_code', roomCodes(roomCode))
    .maybeSingle()
  if (draftError) throw new Error(draftError.message)
  if (!draft || draft.deleted_at) return NextResponse.json({ error: 'Draft not found.' }, { status: 404 })
  if (draft.host_id !== userId) return NextResponse.json({ error: 'Only the host can delete this draft.' }, { status: 403 })

  // A league reads its format and Pokemon pool from its draft; deleting the draft
  // left the league's Free Agents page empty (2026-12-10).
  const { count: leagueCount, error: leagueError } = await db
    .from('leagues')
    .select('id', { count: 'exact', head: true })
    .eq('draft_id', draft.id)
  // An unknown count must never read as "no league".
  if (leagueError) throw new Error(leagueError.message)
  if (leagueCount) {
    return NextResponse.json({ error: "This draft has a league, so it can't be deleted." }, { status: 409 })
  }

  const now = new Date().toISOString()
  const { error } = await db
    .from('drafts')
    .update({ deleted_at: now, deleted_by: userId, updated_at: now })
    .eq('id', draft.id)
  if (error) {
    log.error('soft-delete failed', { draftId: draft.id, error: error.message })
    return NextResponse.json({ error: 'Failed to delete draft.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
})
