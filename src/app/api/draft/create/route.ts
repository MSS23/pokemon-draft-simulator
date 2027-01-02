/**
 * POST /api/draft/create
 *
 * Server-side draft creation. Uses the Supabase **service role key** to
 * bypass RLS and Clerk's server-side `auth()` to authenticate the host.
 *
 * Why this exists: when the Clerk → Supabase JWT bridge is misconfigured
 * (for example, Supabase's native Clerk third-party auth integration isn't
 * enabled), every
 * client-side write hits anon-key RLS and fails with code 42501. This route
 * lets the host create a draft without depending on that bridge.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import bcrypt from 'bcryptjs'
import { createRequest, createRoomOnce, readFinished, stillCreating, wasRejected, type Finished } from '@/lib/room-create'
import { DEFAULT_FORMAT } from '@/lib/formats'
import { getServerFormatPool, getServerSpeciesResolver, type ServerCatalogueEntry, type ServerFormatPool } from '@/lib/server-format-pool'
import { checkDraftFeasibility } from '@/lib/draft-feasibility'
import { canonicalCustomPool } from '@/lib/custom-pool-keys'
import { containsProfanity, validateName } from '@/lib/profanity'
import { createLogger } from '@/lib/logger'
import { guarded } from '@/lib/api-guard'
import { validateTierConfig } from '@/lib/tier-utils'
import { createDraftRequestSchema, validateRequestBody } from '@/lib/schemas'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { applyServerFormePricing } from '@/lib/league-rules/server-formes'
import type { Database } from '@/lib/supabase'
import type { TierDefinition } from '@/types'

const log = createLogger('api/draft/create')

/** With ABANDONED_MS in room-create: a room this old and unfinished has no request working on it any more. */
export const maxDuration = 30

export const POST = guarded('api/draft/create', async (request: NextRequest) => {
  // 1. Authenticate via Clerk
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to create a draft.' }, { status: 401 })
  }

  // 2. Build the privileged (typed) Supabase client
  let supabase: ReturnType<typeof createServiceRoleClient>
  try {
    supabase = createServiceRoleClient()
  } catch {
    log.error('Service role key not configured')
    return NextResponse.json(
      { error: 'Drafts cannot be created right now. Please try again later.' },
      { status: 503 },
    )
  }

  // 3. Parse + validate the body
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = validateRequestBody(createDraftRequestSchema, raw)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 })
  }
  const { attempt, ...body } = parsed.data

  const hostNameCheck = validateName(body.hostName, { fieldLabel: 'Host name', maxLength: 50 })
  if (!hostNameCheck.ok) {
    return NextResponse.json({ error: hostNameCheck.reason }, { status: 400 })
  }
  const teamNameCheck = validateName(body.teamName, { fieldLabel: 'Team name', maxLength: 50 })
  if (!teamNameCheck.ok) {
    return NextResponse.json({ error: teamNameCheck.reason }, { status: 400 })
  }

  // name, description and tags are shown on the public /watch-drafts list.
  const draftName = body.name?.trim() || `${body.hostName.trim()}'s Draft`
  const draftNameCheck = validateName(draftName, { fieldLabel: 'Draft name', maxLength: 100 })
  if (!draftNameCheck.ok) {
    return NextResponse.json({ error: draftNameCheck.reason }, { status: 400 })
  }
  if (containsProfanity(body.description) || body.tags?.some((t) => containsProfanity(t))) {
    return NextResponse.json({ error: 'Description or tags contain inappropriate language' }, { status: 400 })
  }

  const s = body.settings
  const tierConfig = s.tierConfig as { tiers: TierDefinition[] } | null | undefined
  if (!Number.isFinite(s.maxTeams) || s.maxTeams < 2 || s.maxTeams > 32) {
    return NextResponse.json({ error: 'maxTeams must be between 2 and 32' }, { status: 400 })
  }
  const tierValidation = s.draftType === 'tiered'
    ? validateTierConfig(tierConfig?.tiers || [])
    : null
  if (tierValidation && !tierValidation.valid) {
    return NextResponse.json({ error: tierValidation.errors[0] }, { status: 400 })
  }

  const pokemonPerTeam = tierValidation?.rosterSize ?? s.pokemonPerTeam
  const minPokemon = s.draftType === 'auction' || s.draftType === 'tiered' ? 1 : 6
  if (typeof pokemonPerTeam !== 'number' || pokemonPerTeam < minPokemon || pokemonPerTeam > 30) {
    return NextResponse.json(
      { error: `pokemonPerTeam must be between ${minPokemon} and 30` },
      { status: 400 },
    )
  }
  const budgetPerTeam = s.budgetPerTeam ?? 100
  // League clock rules. Snake only (auctions keep their bid clock); the
  // penalty needs a pick timer. Absent keys keep today's behaviour.
  const isSnake = s.draftType !== 'auction'
  // Price caps are enforced by the snake pick RPCs only; never accept them silently.
  if (!isSnake && s.priceCaps?.length) {
    return NextResponse.json(
      { error: 'Price caps apply to snake (points or tiered) drafts only. Remove them for an auction draft.' },
      { status: 400 },
    )
  }
  // Separate forme pricing adds pool entries and an exclusivity rule that the snake pick
  // path enforces; custom pools already price each forme they list.
  const separateFormes = s.formePricing?.mode === 'separate'
  if (separateFormes && (!isSnake || body.customFormat)) {
    return NextResponse.json(
      { error: 'Separate Mega / forme pricing applies to snake drafts with a built-in pool. A custom pool already prices each forme it lists.' },
      { status: 400 },
    )
  }
  const teraCaptains = s.teraCaptains?.enabled ? s.teraCaptains : undefined
  const complexBans = s.complexBans?.length ? s.complexBans : undefined
  const priceCaps = isSnake && s.priceCaps?.length
    ? s.priceCaps.map((c) => (c.maxCost == null ? { minCost: c.minCost, maxCount: c.maxCount } : { minCost: c.minCost, maxCost: c.maxCost, maxCount: c.maxCount }))
    : undefined
  const timeoutAction = isSnake && s.timeoutAction === 'wishlist_then_skip' ? 'wishlist_then_skip' as const : undefined
  const skipPenaltySeconds = isSnake && s.timeLimit > 0 && s.skipPenaltySeconds ? s.skipPenaltySeconds : undefined
  const quietHours = s.timeLimit > 0 && s.quietHours ? s.quietHours : undefined
  if (s.budgetPerTeam != null && (s.budgetPerTeam < 10 || s.budgetPerTeam > 5000)) {
    return NextResponse.json({ error: 'budgetPerTeam must be between 10 and 5000' }, { status: 400 })
  }

  if (body.customFormat) {
    const entries = Object.entries(body.customFormat.pokemonPricing || {})
    if (entries.length < 1 || entries.length > 2000) {
      return NextResponse.json({ error: 'Custom formats must contain between 1 and 2000 Pokemon.' }, { status: 400 })
    }
    if (entries.some(([name, cost]) => !name || !Number.isInteger(cost) || cost < 0 || cost > 5000)) {
      return NextResponse.json({ error: 'Every custom Pokemon needs an integer point value from 0 to 5000.' }, { status: 400 })
    }

  }

  const isAuction = s.draftType === 'auction'
  const isTiered = s.draftType === 'tiered'
  const dbFormat: 'snake' | 'auction' = isAuction ? 'auction' : 'snake'
  const scoringSystem: 'budget' | 'tiered' = isTiered ? 'tiered' : 'budget'
  const formatId = s.formatId || DEFAULT_FORMAT
  let allowedPokemonIds: string[] | undefined
  let formatPool: ServerFormatPool | undefined
  if (!body.customFormat) {
    try {
      formatPool = await getServerFormatPool(formatId)
      allowedPokemonIds = formatPool.ids
    } catch (error) {
      log.error('Could not resolve authoritative format pool', error)
      return NextResponse.json({ error: 'The selected Pokemon format could not be loaded.' }, { status: 500 })
    }
  }

  // Block setups that can never finish (pool too small, budget below the
  // cheapest full roster, tier caps unfillable). Pool and costs come from
  // server data: the format pack for built-ins, the stored pricing (matched
  // against the dex like the draft page does) for custom pools.
  let poolCosts: number[]
  // Raw pricing keys a pick can be made against (canonicalCustomPool): the pool
  // the SQL pick helpers use for legality and completion, and the feasibility
  // count (aliases, numeric keys and duplicates never inflate it).
  let customPoolKeys: string[] | undefined
  if (body.customFormat) {
    // Fail closed: without the dex, unknown names would count as draftable.
    let resolver: Map<string, ServerCatalogueEntry>
    try {
      resolver = await getServerSpeciesResolver()
    } catch (error) {
      log.error('Dex index unavailable; cannot verify custom pool', error)
      return NextResponse.json(
        { error: "Couldn't verify the custom Pokemon pool right now. Please try again." },
        { status: 503 },
      )
    }
    const pool = canonicalCustomPool(body.customFormat.pokemonPricing, (key) => resolver.get(key))
    poolCosts = pool.map((entry) => entry.cost)
    customPoolKeys = pool.map((entry) => entry.key)
  } else {
    poolCosts = (formatPool?.entries ?? []).map((e) => e.cost)
  }
  const feasibility = checkDraftFeasibility({
    draftType: s.draftType,
    maxTeams: s.maxTeams,
    rosterSize: pokemonPerTeam,
    budgetPerTeam,
    poolCosts,
    tiers: tierConfig?.tiers,
    customPool: !!body.customFormat,
    priceCaps,
  })
  if (!feasibility.ok) {
    return NextResponse.json(
      { error: feasibility.issues.map((i) => i.message).join(' ') },
      { status: 400 },
    )
  }

  // Formes join the pool after the feasibility check, which stays on the species-only pool
  // (with exclusivity a species still fills one slot).
  let formePricing: { mode: 'separate'; exclusive: boolean; prices: Record<string, number>; groups: Record<string, string> } | undefined
  if (separateFormes && formatPool && s.formePricing) {
    try {
      const priced = await applyServerFormePricing(formatId, formatPool, s.formePricing)
      formatPool = priced.pool
      allowedPokemonIds = priced.pool.ids
      formePricing = { mode: 'separate', exclusive: s.formePricing.exclusive, prices: s.formePricing.prices, groups: priced.groups }
    } catch (error) {
      log.error('Could not load the forme catalogue', error)
      return NextResponse.json({ error: 'Separate forme pricing could not be set up right now. Please try again.' }, { status: 503 })
    }
  }

  const thisRequest = createRequest(userId, attempt, body)
  const finished: Finished<
    { room_code: string; participants: { user_id: string; team_id: string | null }[] },
    { roomCode: string; draftId: string; draftUuid: string; teamId: string }
  > = {
    columns: 'room_code, participants(user_id, team_id)',
    // The host is seated last, so a room without them is not finished.
    answer: (made) => {
      const teamId = made.participants.find((p) => p.user_id === userId)?.team_id
      return teamId ? { roomCode: made.room_code.toUpperCase(), draftId: made.room_code.toLowerCase(), draftUuid: made.id, teamId } : null
    },
  }
  /** Lists a public room only now that it is finished, so one that a dead request left behind is never listed. A retry does it again. */
  const answerWith = async (room: { roomCode: string; draftId: string; draftUuid: string; teamId: string }) => {
    if (body.isPublic) {
      const { error } = await supabase.from('drafts').update({ is_public: true }).eq('id', room.draftUuid)
      if (error) {
        log.error('publishing the draft failed', error)
        return stillCreating()
      }
    }
    return NextResponse.json(room)
  }

  // 5. Optional: insert custom_formats row first (FK target for drafts)
  let customFormatId: string | null = null
  if (body.customFormat) {
    const { data: cf, error: cfErr } = await supabase
      .from('custom_formats')
      .insert({
        name: body.customFormat.name,
        description: body.customFormat.description,
        created_by_user_id: userId,
        created_by_display_name: body.hostName,
        is_public: false,
        pokemon_pricing: body.customFormat.pokemonPricing,
      })
      .select('id')
      .single()

    if (cfErr || !cf) {
      log.error('custom_formats insert failed', cfErr)
      return NextResponse.json(
        { error: 'Failed to save the custom Pokemon pool. Please try again.' },
        { status: 500 },
      )
    }
    customFormatId = (cf as { id: string }).id
  }

  // 6. Insert the draft row
  const draftInsert: Database['public']['Tables']['drafts']['Insert'] = {
    name: draftName,
    host_id: userId,
    format: dbFormat,
    max_teams: s.maxTeams,
    budget_per_team: isTiered ? 99999 : budgetPerTeam,
    status: 'setup',
    is_public: false, // until it is finished: answerWith
    current_round: 1,
    settings: {
      timeLimit: s.timeLimit,
      pokemonPerTeam,
      maxPokemonPerTeam: pokemonPerTeam,
      formatId,
      allowedPokemonIds,
      customPoolKeys,
      draftType: s.draftType,
      scoringSystem,
      tierConfig: tierConfig ?? undefined,
      createLeague: s.createLeague ?? undefined,
      splitIntoConferences: s.splitIntoConferences ?? undefined,
      leagueWeeks: s.leagueWeeks ?? undefined,
      matchPlatform: s.matchPlatform ?? undefined,
      quietHours,
      timeoutAction,
      skipPenaltySeconds,
      priceCaps,
      teraCaptains,
      formePricing,
      complexBans,
      createKey: thisRequest.key,
    },
  }

  if (body.description) draftInsert.description = body.description
  if (body.tags) draftInsert.tags = body.tags
  if (body.password) draftInsert.has_password = true
  if (customFormatId) draftInsert.custom_format_id = customFormatId

  const created = await createRoomOnce(supabase, thisRequest, { ...draftInsert, host_id: userId }, finished)
  if (!('room' in created)) {
    // This request's own copy of the pool; an earlier room keeps the one it was made with.
    if (customFormatId) await supabase.from('custom_formats').delete().eq('id', customFormatId)
    if ('made' in created) return answerWith(created.made)
    if ('pending' in created) return stillCreating()
    log.error('drafts insert failed', created.error)
    return NextResponse.json(
      { error: 'Failed to create draft' },
      { status: 500 },
    )
  }
  const { id: draftId, roomCode } = created.room
  const rollbackDraft = async () => {
    const { error } = await supabase.from('drafts').delete().eq('id', draftId)
    if (error) log.error('rollback failed; an unfinished draft remains', { draftId, error: error.message })
    if (customFormatId) {
      await supabase.from('custom_formats').delete().eq('id', customFormatId)
    }
  }

  // None of these needs another one's result. Supabase reports a failure in `error`, so all have finished before a rollback.
  const [passwordResult, tiersResult, { data: team, error: teamErr }] = await Promise.all([
    // The bcrypt hash goes to the service-role-only draft_passwords table, so the anon key
    // never exposes it (see migration 028).
    body.password
      ? bcrypt.hash(body.password, 12).then((password) => supabase.from('draft_passwords').insert({ draft_id: draftId, password }))
      : null,
    // Persist authoritative per-species costs. make_draft_pick, system_make_pick
    // and nominate_auction price picks from pokemon_tiers and reject species
    // with no row, so a built-in draft without these rows cannot be drafted.
    formatPool?.entries.length
      ? supabase.from('pokemon_tiers').insert(formatPool.entries.map((e) => ({
          draft_id: draftId,
          pokemon_id: e.id,
          pokemon_name: e.name,
          cost: e.cost,
          is_legal: true,
        })))
      : null,
    supabase
      .from('teams')
      .insert({
        draft_id: draftId,
        name: body.teamName,
        owner_id: userId,
        draft_order: 1,
        budget_remaining: isTiered ? 99999 : budgetPerTeam,
      })
      .select('id')
      .single(),
  ])

  const failed = passwordResult?.error ? { step: 'draft_passwords', cause: passwordResult.error, message: 'Failed to store draft password' }
    : tiersResult?.error ? { step: 'pokemon_tiers', cause: tiersResult.error, message: 'Failed to store draft pool' }
    : teamErr || !team ? { step: 'teams', cause: teamErr, message: 'Failed to create host team' }
    : null
  if (failed || !team) {
    log.error(`${failed?.step} insert failed; rolling back draft`, failed?.cause)
    await rollbackDraft()
    return NextResponse.json({ error: failed?.message }, { status: 500 })
  }
  const teamId = (team as { id: string }).id

  // 8. Insert host participant, last: createRoomOnce takes a room without one for unfinished
  const { error: pErr } = await supabase
    .from('participants')
    .insert({
      draft_id: draftId,
      user_id: userId,
      display_name: body.hostName,
      team_id: teamId,
      is_host: true,
      last_seen: new Date().toISOString(),
    })

  if (pErr) {
    log.error('participants insert failed', pErr)
    if (!wasRejected(pErr)) {
      // The host may be seated, or about to be: never delete the room, a retry finds out.
      const check = await readFinished(supabase, draftId, finished)
      return 'made' in check && check.made ? answerWith(check.made) : stillCreating()
    }
    await supabase.from('teams').delete().eq('id', teamId)
    await rollbackDraft()
    return NextResponse.json(
      { error: 'Failed to register host' },
      { status: 500 },
    )
  }

  return answerWith({ roomCode, draftId: roomCode.toLowerCase(), draftUuid: draftId, teamId })
})
