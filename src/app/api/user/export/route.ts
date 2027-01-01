import { NextResponse } from 'next/server'
import { auth, clerkClient } from '@clerk/nextjs/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { createLogger } from '@/lib/logger'

const log = createLogger('UserExportAPI')

type Result = { data: unknown; error: { message: string } | null }

const EMPTY: Result = { data: [], error: null }

export async function GET() {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Export requires the service role key — falling back to the anon key would
  // silently respect RLS and return a partial dump, which fails GDPR-style
  // export contracts. Refuse the request instead.
  let db: ReturnType<typeof createServiceRoleClient>
  try {
    db = createServiceRoleClient()
  } catch {
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })
  }

  // Get user email from Clerk
  let userEmail: string | undefined
  try {
    const clerk = await clerkClient()
    const clerkUser = await clerk.users.getUser(userId)
    userEmail = clerkUser.emailAddresses?.[0]?.emailAddress
  } catch {
    // Non-critical, continue without email
  }

  const fail = (what: string, error: { message: string }) => {
    log.error('User export query failed', { table: what, error: error.message })
    return NextResponse.json({ error: 'Failed to export data' }, { status: 500 })
  }

  const [participants, ownedTeams] = await Promise.all([
    db.from('participants').select('*').eq('user_id', userId),
    db.from('teams').select('id, draft_id').eq('owner_id', userId),
  ])
  if (participants.error) return fail('participants', participants.error)
  if (ownedTeams.error) return fail('teams', ownedTeams.error)

  const participantIds = (participants.data ?? []).map(p => p.id)
  const teamIds = [...new Set([
    ...(participants.data ?? []).map(p => p.team_id).filter((id): id is string => !!id),
    ...(ownedTeams.data ?? []).map(t => t.id),
  ])]
  // A co-owner is linked to the team but its Discord id and sheet belong to the owner.
  const ownedIds = (ownedTeams.data ?? []).map(t => t.id)
  const ownedDraftIds = [...new Set((ownedTeams.data ?? []).map(t => t.draft_id).filter(Boolean))]
  // `.in(col, [])` is not valid PostgREST, so empty id lists short-circuit.
  const byTeams = (q: () => PromiseLike<Result>) => (teamIds.length ? q() : Promise.resolve(EMPTY))
  const teamList = teamIds.join(',')

  // private_game_notes, discord_settings and push_subscriptions are not in the generated Database type yet.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const untyped = db as any

  const queries: Record<string, PromiseLike<Result>> = {
    profile: db.from('user_profiles').select('*').eq('user_id', userId),
    teams: byTeams(() => db.from('teams').select('*').in('id', teamIds)),
    picks: byTeams(() => db.from('picks').select('*').in('team_id', teamIds)),
    bidHistory: byTeams(() => db.from('bid_history').select('*').in('team_id', teamIds)),
    wishlistItems: participantIds.length
      ? db.from('wishlist_items').select('*').in('participant_id', participantIds)
      : Promise.resolve(EMPTY),
    // settings.teamSheets holds every coach's sheet; keep only this user's.
    hostedDrafts: db.from('drafts').select('*').eq('host_id', userId).then(({ data, error }) => ({
      error,
      data: (data ?? []).map(d => {
        const settings = d.settings as { teamSheets?: Record<string, unknown> } | null
        if (!settings?.teamSheets) return d
        const teamSheets = Object.fromEntries(Object.entries(settings.teamSheets).filter(([teamId]) => ownedIds.includes(teamId)))
        return { ...d, settings: { ...settings, teamSheets } }
      }),
    })),
    customFormats: db.from('custom_formats').select('*').eq('created_by_user_id', userId),
    // Omit the p256dh/auth key material; it is a credential, not personal data.
    pushSubscriptions: untyped.from('push_subscriptions')
      .select('id, endpoint, platform, created_at, updated_at').eq('user_id', userId),
    leagueTeams: byTeams(() => db.from('league_teams').select('*').in('team_id', teamIds)),
    matches: byTeams(() => db.from('matches').select('*')
      .or(`home_team_id.in.(${teamList}),away_team_id.in.(${teamList})`)),
    trades: byTeams(() => db.from('trades').select('*')
      .or(`team_a_id.in.(${teamList}),team_b_id.in.(${teamList})`)),
    tradeApprovals: db.from('trade_approvals').select('*').eq('approver_user_id', userId),
    waiverClaims: byTeams(() => db.from('waiver_claims').select('*').in('team_id', teamIds)),
    chatMessages: db.from('chat_messages').select('*').eq('sender_id', userId),
    privateNotes: untyped.from('private_game_notes').select('notebook_key, version, book').eq('user_id', userId),
    // Only this user's own Discord id: the row also holds other coaches' ids and the webhook URLs.
    discordIds: ownedDraftIds.length
      ? untyped.from('discord_settings').select('draft_id, coach_discord_ids').in('draft_id', ownedDraftIds)
          .then(({ data, error }: { data: { draft_id: string; coach_discord_ids: Record<string, string> | null }[] | null; error: Result['error'] }) => ({
            error,
            data: (data ?? []).flatMap(row => Object.entries(row.coach_discord_ids ?? {})
              .filter(([teamId]) => ownedIds.includes(teamId))
              .map(([teamId, discordId]) => ({ draft_id: row.draft_id, team_id: teamId, discord_id: discordId }))),
          }))
      : Promise.resolve(EMPTY),
  }

  const keys = Object.keys(queries)
  const results = await Promise.all(keys.map(k => queries[k]))
  const sections: Record<string, unknown> = {}
  for (let i = 0; i < keys.length; i++) {
    const { data, error } = results[i]
    if (error) return fail(keys[i], error)
    sections[keys[i]] = data ?? []
  }

  const exportData = {
    exportedAt: new Date().toISOString(),
    userId,
    email: userEmail,
    participants: participants.data ?? [],
    ...sections,
  }

  return new NextResponse(JSON.stringify(exportData, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="pokemon-draft-export-${new Date().toISOString().split('T')[0]}.json"`,
    },
  })
}
