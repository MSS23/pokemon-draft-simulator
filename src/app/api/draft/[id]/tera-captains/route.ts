/**
 * PUT /api/draft/[id]/tera-captains: a coach declares their own team's Tera Captains.
 * Only the team's owner, only picks on that team, checked against the league's rules
 * (count, point caps, ineligible Pokemon) and the declaration deadline. After the deadline only
 * a captain that left the team can be replaced (checkCaptainChange). Stored in
 * drafts.settings.teraCaptainDeclarations[teamId] with the service role.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { checkCaptainChange } from '@/lib/league-rules/tera-captains'
import { changeDraftSettings, mergeSettings } from '@/lib/league-rules/settings-write'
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

/** Stops the save with an answer for the coach. */
class Refused extends Error {
  constructor(readonly status: number, readonly errors: string[]) { super(errors[0]) }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { userId } = await auth()
  if (!userId) return reply({ error: 'Sign in to declare Tera Captains.' }, 401)
  if (!UUID.test(id)) return reply({ error: 'Draft not found.' }, 404)
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply({ error: 'Choose your Tera Captains from your roster.' }, 400)
  const { teamId, pickIds } = parsed.data

  const db = createServiceRoleClient()
  const [{ data: draft }, { data: team }] = await Promise.all([
    db.from('drafts').select('id').eq('id', id).maybeSingle(),
    db.from('teams').select('id, owner_id, draft_id').eq('id', teamId).maybeSingle(),
  ])
  if (!draft) return reply({ error: 'Draft not found.' }, 404)
  if (!team || team.draft_id !== id) return reply({ error: 'Team not found in this draft.' }, 404)
  if (team.owner_id !== userId) return reply({ error: 'You can only declare captains for your own team.' }, 403)

  const declaration = { pickIds, declaredAt: new Date().toISOString() }
  let total = 0
  try {
    // The check runs on the settings the write is compared with, so two saves cannot both fill one open slot.
    await changeDraftSettings(db, id, async settings => {
      const rules = readLeagueRules(settings)
      if (!rules.teraCaptains.enabled) throw new Refused(409, ['Tera Captains are off in this league.'])
      // Read after the settings: a captain declared there is then never missing from an older roster.
      const { data: picks, error } = await db.from('picks').select('id, pokemon_name, cost').eq('draft_id', id).eq('team_id', teamId)
      if (error) throw new Error(error.message)
      const roster = (picks ?? []).map(p => ({ id: p.id, name: p.pokemon_name, cost: p.cost ?? 0 }))
      const change = checkCaptainChange(rules.teraCaptains, roster, rules.teraCaptainDeclarations[teamId]?.pickIds ?? [], pickIds, Date.now())
      if (change.errors.length) throw new Refused(change.window.state === 'closed' ? 409 : 400, change.errors)
      declaration.pickIds = change.pickIds
      total = change.total
      return { settings: mergeSettings(settings, { teraCaptainDeclarations: { [teamId]: declaration } }, true) }
    })
  } catch (error) {
    if (error instanceof Refused) return reply({ error: error.message, errors: error.errors }, error.status)
    log.error('save failed', error instanceof Error ? error.message : error)
    return reply({ error: 'Could not save your Tera Captains. Try again.' }, 500)
  }
  return reply({ declaration, total })
}
