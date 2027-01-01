/**
 * POST /api/tournament/create
 *
 * Server-side tournament-lobby creation. Same rationale as
 * /api/draft/create — bypasses RLS via the service role key + Clerk auth().
 */

import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { createRequestKey, findEarlierRooms, insertRoom } from '@/lib/room-create'
import { guarded } from '@/lib/api-guard'
import { validateName } from '@/lib/profanity'
import { createLogger } from '@/lib/logger'

const log = createLogger('api/tournament/create')

const MAX_PLAYERS = 32

interface CreateTournamentBody {
  name: string
  formatId: string
  tournamentType: 'single-elimination' | 'double-elimination'
  matchFormat: 'best_of_1' | 'best_of_3'
  hostName: string
}

export const POST = guarded('api/tournament/create', async (request: NextRequest) => {
  // 1. Authenticate via Clerk
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to create a tournament.' }, { status: 401 })
  }

  // 2. Privileged client (throws when the service role key is missing)
  let supabase: ReturnType<typeof createServiceRoleClient>
  try {
    supabase = createServiceRoleClient()
  } catch {
    log.error('Service role key not configured')
    return NextResponse.json(
      { error: 'Tournaments cannot be created right now. Please try again later.' },
      { status: 503 },
    )
  }

  // 3. Parse + validate
  let body: CreateTournamentBody
  try {
    body = (await request.json()) as CreateTournamentBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })

  const nameCheck = validateName(body.name, { fieldLabel: 'Tournament name', maxLength: 60 })
  if (!nameCheck.ok) return NextResponse.json({ error: nameCheck.reason }, { status: 400 })
  const hostCheck = validateName(body.hostName, { fieldLabel: 'Host name', maxLength: 50 })
  if (!hostCheck.ok) return NextResponse.json({ error: hostCheck.reason }, { status: 400 })

  if (body.tournamentType !== 'single-elimination') {
    return NextResponse.json(
      { error: 'Double elimination is not available yet. Choose single elimination.' },
      { status: 400 },
    )
  }
  if (!['best_of_1', 'best_of_3'].includes(body.matchFormat)) {
    return NextResponse.json({ error: 'Invalid matchFormat' }, { status: 400 })
  }
  if (!body.formatId) {
    return NextResponse.json({ error: 'formatId is required' }, { status: 400 })
  }

  // 4. The browser may have lost the answer to a request that did create the tournament.
  const createKey = createRequestKey(userId, body)
  const earlier = await findEarlierRooms<{ room_code: string; leagues: { id: string }[] }>(supabase, userId, createKey, 'room_code, leagues(id)')
  // The league row is written last, so a room without one never finished.
  const made = earlier.find((room) => room.leagues.length > 0)
  if (made) return NextResponse.json({ leagueId: made.leagues[0].id, roomCode: made.room_code.toUpperCase() })

  // 5. Placeholder draft row
  const { room, error: draftErr } = await insertRoom(supabase, {
    name: body.name,
    host_id: userId,
    format: 'snake',
    ruleset: body.formatId,
    budget_per_team: 0,
    max_teams: MAX_PLAYERS,
    status: 'setup',
    settings: {
      draftType: 'points',
      formatId: body.formatId,
      tournamentOnly: true,
      // submit_team_sheet only writes into an existing teamSheets object
      teamSheets: {},
      createKey,
    },
  })

  if (!room) {
    log.error('drafts insert failed', draftErr)
    return NextResponse.json(
      { error: 'Could not create the tournament lobby. Try again.' },
      { status: 500 },
    )
  }
  const { id: draftId, roomCode } = room
  const rollback = async () => {
    const { error } = await supabase.from('drafts').delete().eq('id', draftId)
    if (error) log.error('rollback failed; an unfinished tournament remains', { draftId, error: error.message })
  }

  // 6. Host's team
  const { error: teamErr } = await supabase
    .from('teams')
    .insert({
      draft_id: draftId,
      name: body.hostName,
      owner_id: userId,
      budget_remaining: 0,
      draft_order: 1,
      undos_remaining: 0,
    })
  if (teamErr) {
    log.error('host team insert failed; rolling back', teamErr)
    await rollback()
    return NextResponse.json(
      { error: 'Could not add your team to the tournament. Try again.' },
      { status: 500 },
    )
  }

  // 7. League row
  const { data: leagueRow, error: leagueErr } = await supabase
    .from('leagues')
    .insert({
      draft_id: draftId,
      name: body.name,
      league_type: 'knockout',
      status: 'scheduled',
      current_week: 0,
      total_weeks: 0,
      settings: {
        matchFormat: body.matchFormat,
        tournamentType: body.tournamentType,
        commissionerId: userId,
        formatId: body.formatId,
        roomCode,
      },
    })
    .select('id')
    .single()

  if (leagueErr || !leagueRow) {
    log.error('leagues insert failed; rolling back', leagueErr)
    await rollback()
    return NextResponse.json(
      { error: 'Could not create the tournament. Try again.' },
      { status: 500 },
    )
  }

  return NextResponse.json({
    leagueId: (leagueRow as { id: string }).id,
    roomCode,
  })
})
