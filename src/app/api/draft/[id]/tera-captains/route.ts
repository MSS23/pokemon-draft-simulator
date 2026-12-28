/**
 * PUT /api/draft/[id]/tera-captains: a coach declares their own team's Tera Captains.
 * Only the team's owner, only picks on that team, checked against the league's rules
 * (count, point caps, ineligible Pokemon) and the declaration deadline. Stored in
 * drafts.settings.teraCaptainDeclarations[teamId] with the service role.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { checkCaptains } from '@/lib/league-rules/tera-captains'
import { mergeDraftSettings } from '@/lib/league-rules/settings-write'
import { createLogger } from '@/lib/logger'

const log = createLogger('api/draft/tera-captains')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

const bodySchema = z.strictObject({
  teamId: z.string().regex(UUID),
  pickIds: z.array(z.string().regex(UUID)).min(1).max(6),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { userId } = await auth()
  if (!userId) return reply({ error: 'Sign in to declare Tera Captains.' }, 401)
  if (!UUID.test(id)) return reply({ error: 'Draft not found.' }, 404)
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply({ error: 'Choose your Tera Captains from your roster.' }, 400)
  const { teamId, pickIds } = parsed.data

  const db = createServiceRoleClient()
  const [{ data: draft }, { data: team }, { data: picks }] = await Promise.all([
    db.from('drafts').select('id, settings').eq('id', id).maybeSingle(),
    db.from('teams').select('id, owner_id, draft_id').eq('id', teamId).maybeSingle(),
    db.from('picks').select('id, pokemon_name, cost').eq('draft_id', id).eq('team_id', teamId),
  ])
  if (!draft) return reply({ error: 'Draft not found.' }, 404)
  if (!team || team.draft_id !== id) return reply({ error: 'Team not found in this draft.' }, 404)
  if (team.owner_id !== userId) return reply({ error: 'You can only declare captains for your own team.' }, 403)

  const rules = readLeagueRules(draft.settings).teraCaptains
  if (!rules.enabled) return reply({ error: 'Tera Captains are off in this league.' }, 409)
  if (rules.declarationDeadline && Date.now() > Date.parse(rules.declarationDeadline)) {
    return reply({ error: 'Tera Captain declarations are closed.' }, 409)
  }
  const roster = (picks ?? []).map(p => ({ id: p.id, name: p.pokemon_name, cost: p.cost ?? 0 }))
  const check = checkCaptains(rules, roster, pickIds)
  if (check.errors.length) return reply({ error: check.errors[0], errors: check.errors }, 400)

  const declaration = { pickIds, declaredAt: new Date().toISOString() }
  try {
    await mergeDraftSettings(db, id, { teraCaptainDeclarations: { [teamId]: declaration } }, true)
  } catch (error) {
    log.error('save failed', error instanceof Error ? error.message : error)
    return reply({ error: 'Could not save your Tera Captains.' }, 500)
  }
  return reply({ declaration, total: check.total })
}
