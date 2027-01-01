import { NextResponse } from 'next/server'
import { auth, clerkClient } from '@clerk/nextjs/server'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { createLogger } from '@/lib/logger'
import { guarded } from '@/lib/api-guard'
import { withTimeout } from '@/lib/with-timeout'
import { isMissingTable } from '@/lib/dropped-picks'

const log = createLogger('UserExportAPI')

const PAGE = 1000
// Keeps the ids of one request short enough for its address.
const IDS_PER_REQUEST = 100

/**
 * Every row of a query, in pages that continue after the last key read. It stops only at an empty page, because
 * Supabase may return fewer rows than asked for. Throws when any page fails, so an export is never partial.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readAll<Row = any>(table: string, query: () => any, key = 'id'): Promise<Row[]> {
  const rows: Row[] = []
  for (;;) {
    const page = query().order(key).limit(PAGE)
    const last = rows[rows.length - 1] as Record<string, unknown> | undefined
    const { data, error } = await (last ? page.gt(key, last[key]) : page)
    if (error) throw Object.assign(new Error(`${table}: ${error.message}`), { code: error.code })
    if (!data?.length) return rows
    rows.push(...data)
  }
}

/** readAll for a list of ids, a few at a time. A row found through two ids is returned once. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readAllFor<Row = any>(table: string, ids: string[], query: (ids: string[]) => any, key = 'id'): Promise<Row[]> {
  const rows = new Map<unknown, Row>()
  for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
    const chunk = ids.slice(i, i + IDS_PER_REQUEST)
    for (const row of await readAll<Row>(table, () => query(chunk), key)) rows.set((row as Record<string, unknown>)[key], row)
  }
  return [...rows.values()]
}

export const GET = guarded('UserExportAPI', async () => {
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
    const clerkUser = await withTimeout(clerk.users.getUser(userId), 5000)
    userEmail = clerkUser.emailAddresses?.[0]?.emailAddress
  } catch {
    // Non-critical, continue without email
  }

  let exportData: Record<string, unknown>
  try {
    exportData = { exportedAt: new Date().toISOString(), userId, email: userEmail, ...await readSections(db, userId) }
  } catch (err) {
    log.error('User export query failed', { error: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: 'Failed to export data' }, { status: 500 })
  }

  return new NextResponse(JSON.stringify(exportData, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="pokemon-draft-export-${new Date().toISOString().split('T')[0]}.json"`,
    },
  })
})

async function readSections(db: ReturnType<typeof createServiceRoleClient>, userId: string) {
  const [participants, ownedTeams] = await Promise.all([
    readAll<{ id: string; team_id: string | null }>('participants', () => db.from('participants').select('*').eq('user_id', userId)),
    readAll<{ id: string; draft_id: string | null }>('teams', () => db.from('teams').select('id, draft_id').eq('owner_id', userId)),
  ])

  const participantIds = participants.map(p => p.id)
  // A co-owner is linked to the team but its Discord id and sheet belong to the owner.
  const ownedIds = new Set(ownedTeams.map(t => t.id))
  const teamIds = [...new Set([...participants.map(p => p.team_id).filter((id): id is string => !!id), ...ownedIds])]
  const ownedDraftIds = [...new Set(ownedTeams.map(t => t.draft_id).filter((id): id is string => !!id))]

  // private_game_notes, discord_settings and push_subscriptions are not in the generated Database type yet.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const untyped = db as any

  const queries: Record<string, Promise<unknown[]>> = {
    profile: readAll('user_profiles', () => db.from('user_profiles').select('*').eq('user_id', userId)),
    teams: readAllFor('teams', teamIds, ids => db.from('teams').select('*').in('id', ids)),
    picks: readAllFor('picks', teamIds, ids => db.from('picks').select('*').in('team_id', ids)),
    bidHistory: readAllFor('bid_history', teamIds, ids => db.from('bid_history').select('*').in('team_id', ids)),
    wishlistItems: readAllFor('wishlist_items', participantIds, ids => db.from('wishlist_items').select('*').in('participant_id', ids)),
    // Migration 069 creates this table; until then there is nothing to export. Any other error still fails the export.
    autoDraftOptIns: readAllFor('auto_draft_opt_ins', participantIds,
      ids => db.from('auto_draft_opt_ins').select('*').in('participant_id', ids), 'participant_id')
      .catch((err: { code?: string }) => { if (isMissingTable(err)) return []; throw err }),
    // settings.teamSheets holds every coach's sheet; keep only this user's.
    hostedDrafts: readAll('drafts', () => db.from('drafts').select('*').eq('host_id', userId)).then(drafts => drafts.map(d => {
      const settings = d.settings as { teamSheets?: Record<string, unknown> } | null
      if (!settings?.teamSheets) return d
      const teamSheets = Object.fromEntries(Object.entries(settings.teamSheets).filter(([teamId]) => ownedIds.has(teamId)))
      return { ...d, settings: { ...settings, teamSheets } }
    })),
    customFormats: readAll('custom_formats', () => db.from('custom_formats').select('*').eq('created_by_user_id', userId)),
    // Omit the p256dh/auth key material; it is a credential, not personal data.
    pushSubscriptions: readAll('push_subscriptions', () => untyped.from('push_subscriptions')
      .select('id, endpoint, platform, created_at, updated_at').eq('user_id', userId)),
    leagueTeams: readAllFor('league_teams', teamIds, ids => db.from('league_teams').select('*').in('team_id', ids)),
    matches: readAllFor('matches', teamIds, ids => db.from('matches').select('*')
      .or(`home_team_id.in.(${ids}),away_team_id.in.(${ids})`)),
    trades: readAllFor('trades', teamIds, ids => db.from('trades').select('*')
      .or(`team_a_id.in.(${ids}),team_b_id.in.(${ids})`)),
    tradeApprovals: readAll('trade_approvals', () => db.from('trade_approvals').select('*').eq('approver_user_id', userId)),
    waiverClaims: readAllFor('waiver_claims', teamIds, ids => db.from('waiver_claims').select('*').in('team_id', ids)),
    chatMessages: readAll('chat_messages', () => db.from('chat_messages').select('*').eq('sender_id', userId)),
    privateNotes: readAll('private_game_notes', () => untyped.from('private_game_notes')
      .select('notebook_key, version, book').eq('user_id', userId), 'notebook_key'),
    // Only this user's own Discord id: the row also holds other coaches' ids and the webhook URLs.
    discordIds: readAllFor<{ draft_id: string; coach_discord_ids: Record<string, string> | null }>('discord_settings', ownedDraftIds,
      ids => untyped.from('discord_settings').select('draft_id, coach_discord_ids').in('draft_id', ids), 'draft_id')
      .then(rows => rows.flatMap(row => Object.entries(row.coach_discord_ids ?? {})
        .filter(([teamId]) => ownedIds.has(teamId))
        .map(([teamId, discordId]) => ({ draft_id: row.draft_id, team_id: teamId, discord_id: discordId })))),
  }

  const sections = await Promise.all(Object.entries(queries).map(async ([name, rows]) => [name, await rows] as const))
  return { participants, ...Object.fromEntries(sections) }
}
