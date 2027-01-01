import { NextResponse, type NextRequest } from 'next/server'
import { auth, currentUser } from '@clerk/nextjs/server'
import bcrypt from 'bcryptjs'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { validateName } from '@/lib/profanity'
import { deriveDisplayName } from '@/lib/display-name'
import { createLogger } from '@/lib/logger'
import { guarded } from '@/lib/api-guard'
import { withTimeout } from '@/lib/with-timeout'
import { getFormatById } from '@/lib/formats'
import { isPasswordAttemptBlocked, recordPasswordFailure } from '@/lib/password-attempt-limit'
import { afterResponse, announceLobbyJoin } from '@/lib/discord-dispatch'
import { roomCodes } from '@/lib/room-utils'

const log = createLogger('api/draft/join')

const NAME_MAX = 50
/** "Ash", then "Ash (2)" to "Ash (9)" when the name is already used in the room. */
const NAME_ATTEMPTS = 9

function numberedName(name: string, attempt: number): string {
  if (attempt === 1) return name
  const suffix = ` (${attempt})`
  // The regex drops half of an emoji cut in two.
  return name.slice(0, NAME_MAX - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + suffix
}

interface JoinDraftBody {
  roomCode?: string
  teamName?: string
  displayName?: string
  password?: string
  asSpectator?: boolean
}

/**
 * Room preview for the join page. RLS hides private drafts from non-members,
 * but anyone holding the room code must be able to see the room before
 * joining it (the POST below already lets them join). Service role, minimal
 * non-sensitive fields only.
 */
export const GET = guarded('api/draft/join', async (request: NextRequest) => {
  const roomCode = request.nextUrl.searchParams.get('roomCode')?.trim().toLowerCase()
  if (!roomCode || !/^[a-z0-9]{6}$/.test(roomCode)) {
    return NextResponse.json({ error: 'Enter a valid 6-character room code.' }, { status: 400 })
  }
  const { data, error } = await createServiceRoleClient()
    .from('drafts')
    .select('room_code, status, format, max_teams, has_password, settings, teams(id), participants(display_name, is_host, user_id, team_id)')
    .in('room_code', roomCodes(roomCode))
    .is('deleted_at', null)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'Could not load this draft. Please try again.' }, { status: 503 })
  // Generated types lack the drafts->participants relation (same cast as getDraftState).
  const draft = data as unknown as {
    room_code: string; status: string; format: string; max_teams: number; has_password: boolean | null
    settings: unknown; teams: { id: string }[]; participants: { display_name: string | null; is_host: boolean; user_id: string | null; team_id: string | null }[]
  } | null
  if (!draft) {
    return NextResponse.json({ error: 'Draft room not found.' }, { status: 404 })
  }
  const { userId } = await auth()
  const settings = (draft.settings ?? {}) as { timeLimit?: number; pokemonPerTeam?: number; formatId?: string }
  return NextResponse.json({
    roomCode: draft.room_code.toUpperCase(),
    maxTeams: draft.max_teams,
    currentTeams: draft.teams.length,
    draftType: draft.format,
    formatName: (settings.formatId && getFormatById(settings.formatId)?.name) || null,
    timeLimit: settings.timeLimit ?? 60,
    pokemonPerTeam: settings.pokemonPerTeam ?? 6,
    createdBy: draft.participants.find((p) => p.is_host)?.display_name || 'Unknown',
    status: draft.status === 'setup' ? 'waiting' : draft.status,
    hasPassword: !!draft.has_password,
    // The caller already plays in this room: a full or started draft is still theirs to open.
    hasTeam: !!userId && draft.participants.some((p) => p.user_id === userId && !!p.team_id),
  })
})

/** Clerk username -> name -> email local-part -> 'Player' (never an id slice). */
async function clerkDisplayName(): Promise<string> {
  try {
    const u = await withTimeout(currentUser(), 5000)
    const name = deriveDisplayName(u && {
      username: u.username,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.primaryEmailAddress?.emailAddress,
    })
    return validateName(name, { fieldLabel: 'Display name', maxLength: 50 }).ok ? name : 'Player'
  } catch (err) {
    log.warn('currentUser() failed; using generic display name', err)
    return 'Player'
  }
}

export const POST = guarded('api/draft/join', async (request: NextRequest) => {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to join a draft.' }, { status: 401 })
  }

  let body: JoinDraftBody
  try {
    body = await request.json() as JoinDraftBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)
    || ['roomCode', 'teamName', 'displayName', 'password'].some(key => {
      const value = body[key as keyof JoinDraftBody]
      return value !== undefined && typeof value !== 'string'
    }) || (body.asSpectator !== undefined && typeof body.asSpectator !== 'boolean')) {
    return NextResponse.json({ error: 'Invalid draft join details.' }, { status: 400 })
  }

  const roomCode = body.roomCode?.trim().toLowerCase()
  if (!roomCode || !/^[a-z0-9]{6}$/.test(roomCode)) {
    return NextResponse.json({ error: 'Enter a valid 6-character room code.' }, { status: 400 })
  }

  const asSpectator = body.asSpectator === true
  const teamName = body.teamName?.trim() || ''
  if (!asSpectator) {
    const teamCheck = validateName(teamName, { fieldLabel: 'Team name', maxLength: 50 })
    if (!teamCheck.ok) return NextResponse.json({ error: teamCheck.reason }, { status: 400 })
  }

  const db = createServiceRoleClient()
  const { data: draft, error: draftError } = await db
    .from('drafts')
    .select('id, has_password, settings, status, max_teams, teams(id, owner_id)')
    // Older draft rooms use lowercase codes while tournament rooms use
    // uppercase. Room codes are user-facing and intentionally case-insensitive.
    .in('room_code', roomCodes(roomCode))
    .is('deleted_at', null)
    .maybeSingle()

  if (draftError) return NextResponse.json({ error: 'Could not load this draft. Please try again.' }, { status: 503 })
  if (!draft) {
    return NextResponse.json({ error: 'Draft room not found.' }, { status: 404 })
  }

  if (draft.has_password) {
    if (!body.password) {
      return NextResponse.json({ error: 'This draft requires a password.' }, { status: 401 })
    }
    const attemptKey = `user:${userId}`
    if (await isPasswordAttemptBlocked(attemptKey)) {
      return NextResponse.json(
        { error: 'Too many incorrect passwords. Try again in a minute.' },
        { status: 429, headers: { 'Retry-After': '60' } },
      )
    }
    const { data: passwordRow, error: passwordError } = await db
      .from('draft_passwords')
      .select('password')
      .eq('draft_id', draft.id)
      .maybeSingle()
    if (passwordError) return NextResponse.json({ error: 'Could not verify the password. Please try again.' }, { status: 503 })
    if (!passwordRow || !(await bcrypt.compare(body.password, passwordRow.password))) {
      await recordPasswordFailure(attemptKey)
      return NextResponse.json({ error: 'Incorrect password.' }, { status: 401 })
    }
  }

  const settings = (draft.settings ?? {}) as Record<string, unknown>
  const isTournament = settings.tournamentOnly === true
  let leagueId: string | null = null

  if (isTournament) {
    const { data: league, error: leagueError } = await db
      .from('leagues')
      .select('id, status')
      .eq('draft_id', draft.id)
      .maybeSingle()

    if (leagueError) return NextResponse.json({ error: 'Could not load this tournament. Please try again.' }, { status: 503 })
    if (!league) {
      return NextResponse.json({ error: 'Tournament lobby not found.' }, { status: 404 })
    }
    if (league.status !== 'scheduled') {
      return NextResponse.json({ error: 'This tournament has already started.' }, { status: 409 })
    }
    leagueId = league.id

    // Tournament joins before the atomic join RPC existed created a team but
    // no participant row. Treat that legacy team as a rejoin instead of
    // creating a duplicate team for the same Clerk user.
    const { data: existingTeam, error: existingTeamError } = await db
      .from('teams')
      .select('id')
      .eq('draft_id', draft.id)
      .eq('owner_id', userId)
      .maybeSingle()

    if (existingTeamError) return NextResponse.json({ error: 'Could not load this tournament. Please try again.' }, { status: 503 })
    if (existingTeam) {
      return NextResponse.json({
        draftId: roomCode,
        leagueId,
        teamId: existingTeam.id,
        asSpectator: false,
        displayName: body.displayName?.trim() || await clerkDisplayName(),
        rejoined: true,
      })
    }
  }

  const { data: profile } = await db
    .from('user_profiles')
    .select('display_name')
    .eq('user_id', userId)
    .maybeSingle()

  const proposedDisplayName = profile?.display_name || body.displayName || await clerkDisplayName()
  const displayCheck = validateName(proposedDisplayName, { fieldLabel: 'Display name', maxLength: 50 })
  const displayName = displayCheck.ok ? proposedDisplayName.trim() : await clerkDisplayName()

  // New Clerk accounts have no user_profiles row (no user.created webhook yet)
  // and a browser insert fails whenever the session falls back to anon.
  // Create it here with the service role; a concurrent insert is a no-op.
  if (!profile) {
    const { error: profileError } = await db
      .from('user_profiles')
      .upsert({ user_id: userId, display_name: displayName }, { onConflict: 'user_id', ignoreDuplicates: true })
    if (profileError) log.warn('Could not create user_profiles row on join', { error: profileError.message })
  }

  // The name comes from the profile and cannot be edited on the join form, so a clash gets a number, not an error.
  let seatedName = displayName
  // join_draft_atomic also seats a spectator who asks for a team (067).
  const join = async () => {
    for (let attempt = 1; ; attempt++) {
      seatedName = numberedName(displayName, attempt)
      const result = await db.rpc('join_draft_atomic', {
        p_draft_id: draft.id,
        p_user_id: userId,
        p_display_name: seatedName,
        p_team_name: asSpectator ? null : teamName,
        p_as_spectator: asSpectator,
      })
      const nameTaken = !result.error && !result.data?.success && /^Username .* is already in this draft$/.test(result.data?.error ?? '')
      if (!nameTaken || attempt === NAME_ATTEMPTS) return result
    }
  }
  const { data, error } = await join()

  if (error) {
    log.error('join_draft_atomic failed', { draftId: draft.id, error: error.message })
    return NextResponse.json({ error: 'Could not join this draft. Please try again.' }, { status: 500 })
  }
  if (!data?.success) {
    const message = data?.error || 'Could not join this draft.'
    const status = message.includes('already taken') ? 409 : message.includes('not found') ? 404 : 400
    return NextResponse.json({ error: message }, { status })
  }

  // The lobby can close between the status check above and the RPC, which then
  // seats the late joiner as a spectator. Tell them why instead of silently spectating.
  if (isTournament && !asSpectator && data.asSpectator === true) {
    const { data: league } = await db.from('leagues').select('status').eq('id', leagueId ?? '').maybeSingle()
    if (league && league.status !== 'scheduled') {
      return NextResponse.json({ error: 'This tournament has already started.' }, { status: 409 })
    }
  }

  if (data.teamId && data.asSpectator !== true && data.rejoined !== true) {
    const teamId: string = data.teamId
    afterResponse(() => announceLobbyJoin(db, draft.id, teamId))
  }

  return NextResponse.json({
    draftId: roomCode,
    leagueId,
    teamId: data.teamId || '',
    asSpectator: data.asSpectator === true,
    displayName: seatedName,
    rejoined: data.rejoined === true,
  })
})
