import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { planRosterImport } from '@/lib/sheets-import/roster-plan'
import { createLogger } from '@/lib/logger'

const log = createLogger('api/draft/import-rosters')

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

const bodySchema = z.strictObject({
  dryRun: z.boolean(),
  rosters: z.array(z.strictObject({
    teamId: z.string().regex(UUID),
    pokemon: z.array(z.strictObject({
      // Draft id: National Dex number, or PokeAPI id for forms and Megas
      id: z.string().regex(/^\d{1,5}$/),
      name: z.string().trim().min(1).max(60),
      cost: z.number().int().min(0).max(5000).optional(),
    })).min(1).max(40),
  })).min(1).max(64),
})

/** Draft host, or commissioner of a league made from this draft. */
async function authorize(id: string) {
  const { userId } = await auth()
  if (!userId) return { error: reply({ error: 'Sign in to import rosters.' }, 401) }
  if (!UUID.test(id)) return { error: reply({ error: 'Draft not found.' }, 404) }
  const db = createServiceRoleClient()
  const [{ data: draft }, { data: leagues }] = await Promise.all([
    db.from('drafts').select('id, host_id, status, budget_per_team').eq('id', id).maybeSingle(),
    db.from('leagues').select('id, settings').eq('draft_id', id),
  ])
  if (!draft) return { error: reply({ error: 'Draft not found.' }, 404) }
  const commissioner = (leagues ?? []).some(l => (l.settings as { commissionerId?: string } | null)?.commissionerId === userId)
  if (draft.host_id !== userId && !commissioner) return { error: reply({ error: 'Only the draft host or league commissioner can import rosters.' }, 403) }
  return { db, draft }
}

/** Every saved price, page by page: a big pool has more rows than one request returns (1,000). */
async function loadPoolCosts(db: ReturnType<typeof createServiceRoleClient>, draftId: string) {
  const data: { pokemon_id: string; cost: number }[] = []
  for (let from = 0; ; from += 1000) {
    const page = await db.from('pokemon_tiers').select('pokemon_id, cost').eq('draft_id', draftId).order('pokemon_id').range(from, from + 999)
    if (page.error) return { data, error: page.error }
    data.push(...page.data)
    if (page.data.length < 1000) return { data, error: null }
  }
}

/** GET: the teams a sheet's coaches can map to, and the budget for overrun warnings. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if (ctx.error) return ctx.error
  const { data, error } = await ctx.db.from('teams').select('id, name, abbreviation, coach_display_name').eq('draft_id', id).order('draft_order')
  if (error) return reply({ error: 'Could not load the draft teams.' }, 500)
  return reply({
    status: ctx.draft.status,
    budgetPerTeam: ctx.draft.budget_per_team,
    teams: (data ?? []).map(t => ({ id: t.id, name: t.name, abbreviation: t.abbreviation, coachDisplayName: t.coach_display_name })),
  })
}

/**
 * POST /api/draft/[id]/import-rosters  { dryRun, rosters: [{ teamId, pokemon: [{ id, name, cost? }] }] }
 * dryRun returns the plan Apply would run; Apply inserts only missing picks
 * and converges budgets (roster-plan.ts).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await authorize(id)
  if (ctx.error) return ctx.error
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return reply({ error: 'Invalid roster import.' }, 400)
  const { dryRun, rosters } = parsed.data
  const { db, draft } = ctx
  // A live draft derives whose turn it is from its pick count; extra picks would shift it.
  if (draft.status !== 'completed') return reply({ error: 'Rosters can be imported once the draft is finished.' }, 409)

  const [teamsRes, picksRes, tiersRes] = await Promise.all([
    db.from('teams').select('id, name, budget_remaining').eq('draft_id', id),
    db.from('picks').select('team_id, pokemon_id, pokemon_name, cost, pick_order').eq('draft_id', id),
    loadPoolCosts(db, id),
  ])
  const loadError = teamsRes.error ?? picksRes.error ?? tiersRes.error
  if (loadError) {
    log.error('load failed', loadError.message)
    return reply({ error: 'Could not load the draft rosters.' }, 500)
  }
  const teams = teamsRes.data ?? []
  const teamIds = new Set(teams.map(t => t.id))
  if (rosters.some(r => !teamIds.has(r.teamId))) return reply({ error: 'A roster is mapped to a team that is not in this draft.' }, 400)

  const plan = planRosterImport({
    budgetPerTeam: draft.budget_per_team,
    teams,
    picks: picksRes.data ?? [],
    poolCost: new Map(tiersRes.data.map(t => [t.pokemon_id, t.cost])),
  }, rosters)
  if (dryRun) return reply({ dryRun: true, plan })

  if (plan.inserts.length > 0) {
    const { error } = await db.from('picks').insert(plan.inserts.map(row => ({ ...row, draft_id: id })))
    if (error) {
      // UNIQUE (draft_id, pokemon_id): someone added one of these Pokémon since the plan was made.
      if (error.code === '23505') return reply({ error: 'Rosters changed while importing. Preview again, then apply.' }, 409)
      log.error('insert failed', error.message)
      return reply({ error: 'Could not add the imported picks.' }, 500)
    }
  }
  for (const budget of plan.budgets) {
    const { error } = await db.from('teams').update({ budget_remaining: budget.after }).eq('id', budget.teamId).eq('draft_id', id)
    if (error) {
      log.error('budget update failed', error.message)
      return reply({ error: 'Picks were added but a budget was not updated. Apply again to finish.' }, 500)
    }
  }
  return reply({ dryRun: false, plan })
}
