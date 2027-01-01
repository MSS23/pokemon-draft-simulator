import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { isDiscordSnowflake, maskWebhookUrl, sendDiscordWebhook, validateDiscordWebhookUrl } from '@/lib/discord-webhook'
import { DRAFT_RESULTS_KEY, loadDiscordSettings, postDraftResults, postStandings, postWeeklyMatchups } from '@/lib/discord-dispatch'
import { normalizeQuietHours } from '@/lib/draft-clock'
import { createLogger } from '@/lib/logger'

const log = createLogger('api/draft/discord')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EVENTS = ['lobbyJoin', 'onTheClock', 'pickMade', 'draftResults', 'trade', 'freeAgency', 'matchResult'] as const

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** Draft host, or commissioner of a league made from this draft. */
async function authorize(draftId: string) {
  const { userId } = await auth()
  if (!userId) return { error: reply({ error: 'Sign in to manage Discord.' }, 401) }
  if (!UUID.test(draftId)) return { error: reply({ error: 'Draft not found.' }, 404) }
  const db = createServiceRoleClient()
  const [{ data: draft }, { data: leagues }] = await Promise.all([
    db.from('drafts').select('id, host_id').eq('id', draftId).maybeSingle(),
    db.from('leagues').select('id, settings, current_week').eq('draft_id', draftId),
  ])
  if (!draft) return { error: reply({ error: 'Draft not found.' }, 404) }
  const commissioner = (leagues ?? []).some(l => (l.settings as { commissionerId?: string } | null)?.commissionerId === userId)
  if (draft.host_id !== userId && !commissioner) return { error: reply({ error: 'Only the host or commissioner can manage Discord.' }, 403) }
  return { db, leagues: leagues ?? [] }
}

/** What the browser may see: never a webhook URL, only its masked form. */
function view(row: Awaited<ReturnType<typeof loadDiscordSettings>>) {
  return {
    draftWebhook: row?.draft_webhook_url ? maskWebhookUrl(row.draft_webhook_url) : null,
    leagueWebhook: row?.league_webhook_url ? maskWebhookUrl(row.league_webhook_url) : null,
    coachDiscordIds: row?.coach_discord_ids ?? {},
    quietHours: row?.quiet_hours ?? null,
    events: row?.events ?? {},
    lastStatus: row?.last_status ?? null,
    lastError: row?.last_error ?? null,
    lastSentAt: row?.last_sent_at ?? null,
    // The results launchpad's "posted" tick comes from the stored claim, not from the browser.
    draftResultsPosted: row?.posted_keys?.includes(DRAFT_RESULTS_KEY) ?? false,
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if ('error' in ctx) return ctx.error
  const { data, error } = await ctx.db.from('discord_settings').select('*').eq('draft_id', id).maybeSingle()
  if (error) return reply({ error: 'Discord settings are not available yet (database update pending).', available: false }, 503)
  return reply({ settings: view(data), leagues: ctx.leagues.map(l => ({ id: l.id, currentWeek: l.current_week })) })
}

const saveSchema = z.strictObject({
  // undefined = keep, '' = remove, string = replace
  draftWebhook: z.string().max(300).optional(),
  leagueWebhook: z.string().max(300).optional(),
  coachDiscordIds: z.record(z.string().regex(UUID), z.string().max(25)).optional(),
  quietHours: z.strictObject({ start: z.string(), end: z.string(), timeZone: z.string() }).nullable().optional(),
  events: z.partialRecord(z.enum(EVENTS), z.boolean()).optional(),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if ('error' in ctx) return ctx.error
  const parsed = saveSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply({ error: 'Invalid settings.' }, 400)
  const body = parsed.data

  const update: Record<string, unknown> = { draft_id: id, updated_at: new Date().toISOString() }
  for (const [key, column] of [['draftWebhook', 'draft_webhook_url'], ['leagueWebhook', 'league_webhook_url']] as const) {
    const value = body[key]
    if (value === undefined) continue
    if (value.trim() === '') { update[column] = null; continue }
    const valid = validateDiscordWebhookUrl(value)
    if (!valid.ok) return reply({ error: `${key === 'draftWebhook' ? 'Draft' : 'League'} channel: ${valid.error}` }, 400)
    update[column] = valid.url
  }
  if (body.coachDiscordIds) {
    const ids: Record<string, string> = {}
    for (const [teamId, raw] of Object.entries(body.coachDiscordIds)) {
      const v = raw.trim()
      if (!v) continue
      if (!isDiscordSnowflake(v)) return reply({ error: `"${v}" is not a Discord user ID (17 to 20 digits).` }, 400)
      ids[teamId] = v
    }
    update.coach_discord_ids = ids
  }
  if (body.quietHours !== undefined) {
    const q = body.quietHours && normalizeQuietHours(body.quietHours)
    if (body.quietHours && !q) return reply({ error: 'Quiet hours need HH:MM times and a valid time zone.' }, 400)
    update.quiet_hours = q ?? null
  }
  if (body.events) update.events = body.events

  const { data, error } = await ctx.db.from('discord_settings').upsert(update as never, { onConflict: 'draft_id' }).select('*').maybeSingle()
  if (error) {
    log.error('save failed', error.message)
    return reply({ error: 'Could not save Discord settings.' }, 500)
  }
  return reply({ settings: view(data) })
}

const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('test'), channel: z.enum(['draft', 'league']) }),
  z.strictObject({ action: z.literal('testPing'), teamId: z.string().regex(UUID) }),
  z.strictObject({ action: z.literal('weekly'), leagueId: z.string().regex(UUID), week: z.number().int().min(1).max(52) }),
  z.strictObject({ action: z.literal('standings'), leagueId: z.string().regex(UUID) }),
  z.strictObject({ action: z.literal('draftResults') }),
])

/** Test message, test ping, or a host / commissioner post: weekly matchups, standings, draft results. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if ('error' in ctx) return ctx.error
  const parsed = actionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply({ error: 'Invalid request.' }, 400)
  const body = parsed.data

  if (body.action === 'weekly' || body.action === 'standings') {
    if (!ctx.leagues.some(l => l.id === body.leagueId)) return reply({ error: 'League not found.' }, 404)
    const result = body.action === 'weekly'
      ? await postWeeklyMatchups(ctx.db, body.leagueId, body.week)
      : await postStandings(ctx.db, body.leagueId)
    return reply(result, result.ok ? 200 : 400)
  }

  if (body.action === 'draftResults') {
    const result = await postDraftResults(ctx.db, id)
    return reply(result, result.ok ? 200 : 400)
  }

  const row = await loadDiscordSettings(ctx.db, id)
  if (!row) return reply({ error: 'Save a webhook first.' }, 400)
  const url = body.action === 'test' && body.channel === 'league'
    ? row.league_webhook_url || row.draft_webhook_url
    : row.draft_webhook_url
  if (!url) return reply({ error: 'Save a webhook first.' }, 400)

  let payload: object
  if (body.action === 'testPing') {
    const userId = row.coach_discord_ids?.[body.teamId]
    if (!userId) return reply({ error: 'Add that coach\'s Discord user ID first.' }, 400)
    payload = {
      username: 'DraftPokemon',
      content: `<@${userId}> test ping from DraftPokemon. You will be mentioned like this when you are on the clock.`,
      allowed_mentions: { parse: [], users: [userId] },
    }
  } else {
    payload = { username: 'DraftPokemon', content: 'DraftPokemon is connected to this channel.', allowed_mentions: { parse: [] } }
  }
  const result = await sendDiscordWebhook(url, payload)
  await ctx.db.from('discord_settings').update({
    last_status: result.ok ? `ok (${result.status ?? 204})` : 'failed',
    last_error: result.ok ? null : result.error ?? null,
    last_sent_at: new Date().toISOString(),
  }).eq('draft_id', id)
  return reply(result.ok ? { ok: true } : { ok: false, error: result.error ?? 'Discord did not accept the message.' }, result.ok ? 200 : 502)
}
