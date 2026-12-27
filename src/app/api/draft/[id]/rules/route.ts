/**
 * GET / PUT /api/draft/[id]/rules: the draft host or the commissioner of a league made from
 * the draft reads and changes the power-rules after creation (Tera Captains, complex bans,
 * night pause). Forme pricing is fixed at creation because it shapes the pool.
 * Writes merge only these keys into drafts.settings with the service role.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { normalizeQuietHours } from '@/lib/draft-clock'
import { quietHoursSchema } from '@/lib/schemas'
import { complexBansSchema, readLeagueRules, teraCaptainRulesSchema } from '@/lib/league-rules/schema'
import { mergeDraftSettings } from '@/lib/league-rules/settings-write'
import { createLogger } from '@/lib/logger'

const log = createLogger('api/draft/rules')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** Draft host, or commissioner of a league made from this draft. */
async function authorize(draftId: string) {
  const { userId } = await auth()
  if (!userId) return { error: reply({ error: 'Sign in to manage league rules.' }, 401) }
  if (!UUID.test(draftId)) return { error: reply({ error: 'Draft not found.' }, 404) }
  const db = createServiceRoleClient()
  const [{ data: draft }, { data: leagues }] = await Promise.all([
    db.from('drafts').select('id, host_id, status, settings').eq('id', draftId).maybeSingle(),
    db.from('leagues').select('settings').eq('draft_id', draftId),
  ])
  if (!draft) return { error: reply({ error: 'Draft not found.' }, 404) }
  const commissioner = (leagues ?? []).some(l => (l.settings as { commissionerId?: string } | null)?.commissionerId === userId)
  if (draft.host_id !== userId && !commissioner) return { error: reply({ error: 'Only the host or commissioner can change league rules.' }, 403) }
  return { db, draft }
}

/** What the rules editor needs: the rules, the night pause and the pool's format. */
function view(settings: unknown, status: string | null) {
  const s = (settings ?? {}) as Record<string, unknown>
  const rules = readLeagueRules(s)
  return {
    status,
    formatId: typeof s.formatId === 'string' ? s.formatId : null,
    timeLimit: Number(s.timeLimit) || 0,
    quietHours: normalizeQuietHours(s.quietHours),
    teraCaptains: rules.teraCaptains,
    complexBans: rules.complexBans,
    formePricing: { mode: rules.formePricing.mode, exclusive: rules.formePricing.exclusive, prices: rules.formePricing.prices },
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if (ctx.error) return ctx.error
  return reply({ rules: view(ctx.draft.settings, ctx.draft.status) })
}

const putSchema = z.strictObject({
  teraCaptains: teraCaptainRulesSchema.nullable().optional(),
  complexBans: complexBansSchema.optional(),
  quietHours: quietHoursSchema.nullable().optional(),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if (ctx.error) return ctx.error
  const parsed = putSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return reply({ error: `Invalid rules: ${issue ? `${issue.path.join('.') || 'body'} ${issue.message}` : 'check the form'}.` }, 400)
  }
  const patch = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined))
  if (Object.keys(patch).length === 0) return reply({ error: 'Nothing to save.' }, 400)
  try {
    const settings = await mergeDraftSettings(ctx.db, id, patch)
    return reply({ rules: view(settings, ctx.draft.status) })
  } catch (error) {
    log.error('save failed', error instanceof Error ? error.message : error)
    return reply({ error: 'Could not save league rules.' }, 500)
  }
}
