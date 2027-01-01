/**
 * Server-authoritative draft "tick" — the safety net that guarantees a draft
 * makes progress even when no client is driving the timer.
 *
 * This is the ONLY place absent-user progression happens. It runs with the
 * service-role client and calls the service-role-only RPCs system_make_pick /
 * system_autopick_best / system_advance_turn / resolve_auction (see
 * migrations 20260705120100_auction_resolve_and_system_rpcs.sql and
 * 20261130220000_timeout_autopick_and_roster_completion.sql).
 *
 * Snake timeout order: wishlist pick, else the best affordable Pokemon by
 * points (the cheapest legal one before migration 20261229120000), else
 * (only when the team can legally pick nothing) skip the turn. With
 * settings.timeoutAction = 'wishlist_then_skip' that fallback step is
 * replaced by system_timeout_skip, which records an owed pick (made up after
 * the regular rounds) and the skip penalty (migration 20261201120000).
 *
 * The clock (src/lib/draft-clock.ts) excludes settings.quietHours and uses
 * settings.skipPenaltySeconds for a team whose previous turn was skipped.
 * Participants with auto_draft get their first valid queued Pokemon on the
 * first tick of their turn, without waiting for the timer.
 *
 * Two callers:
 *   - /api/draft/[id]/tick     — a connected client posts here when its local
 *                                timer hits 0 (responsive path).
 *   - /api/cron/draft-tick     — Vercel Cron sweeps active drafts every five
 *                                minutes (backstop for the all-tabs-closed case).
 *
 * Every operation is idempotent: system_* guard on the expected turn and
 * resolve_auction guards on expiry + auction status, so the client tick and the
 * cron tick racing each other is harmless.
 */
import { createServiceRoleClient } from '@/lib/supabase-server'
import { createLogger } from '@/lib/logger'
import { getServerSpeciesResolver } from '@/lib/server-format-pool'
import { isMissingRpc } from '@/lib/missing-rpc'
import { isMissingTable } from '@/lib/dropped-picks'
import { autoPickKeyPrefix, type AutoPickReason, type AutoPickSource } from '@/lib/auto-pick-reason'
import { canonicalCustomPool, pickNameFromSlug } from '@/lib/custom-pool-keys'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { unsafePicks } from '@/utils/budget-feasibility'
import { parseDraftClockSettings, turnElapsedSeconds, turnTimeLimit, type TurnClockState } from '@/lib/draft-clock'

const log = createLogger('draftTick')

// Cron retries a broken draft every five minutes. Log a new error at error level,
// and the same error again for the same draft and step at warn level only.
// shortcut: per-instance memory, so each cold start logs once at error; move
// to a durable drafts.tick_error_until backoff if logs still flood.
const lastTickError = new Map<string, string>()
const MAX_TRACKED_TICK_ERRORS = 1000

/** @internal exported for tests */
export function logTickError(step: string, draftId: string, message: string, extra: Record<string, unknown> = {}): void {
  const key = `${draftId}:${step}`
  if (lastTickError.get(key) === message) {
    log.warn(`${step} failed (repeat)`, { draftId, error: message, ...extra })
    return
  }
  if (lastTickError.size >= MAX_TRACKED_TICK_ERRORS) lastTickError.clear()
  lastTickError.set(key, message)
  log.error(`${step} failed`, { draftId, error: message, ...extra })
}

export interface TickResult {
  draftId: string
  action: 'none' | 'auction_resolved' | 'auto_picked' | 'skipped' | 'nomination_skipped' | 'not_expired' | 'not_active'
  detail?: string
  /** auto_picked only: where the Pokemon came from. 'queue' is private to the participant whose queue it was. */
  source?: AutoPickSource
  /** auto_picked only: why the server picked. Private like `source`: 'auto_draft' always means the queue. */
  reason?: AutoPickReason
  /**
   * auto_picked only, when nothing but a queue could have made this pick: what everyone but the owner of
   * that queue must be told instead, which is what this tick answers when nobody picked.
   */
  publicAction?: 'none' | 'not_expired'
  /** A pick from a queue only: the participant whose queue it was (co-owners each have their own). */
  participantId?: string
  /** auto_picked only: the pick number, which is the turn it was made for. */
  turn?: number
  /** auto_picked only: the team that got the Pokemon. */
  teamId?: string
  /** auto_picked only: the committed row, from the transaction that made it. Notices are built and deduplicated on it. */
  pickId?: string
  pokemonId?: string
}

/**
 * Advance a single draft if its current turn / auction has timed out.
 * Safe to call repeatedly and concurrently. Throws when the draft's state cannot be read.
 */
export async function processDraftTick(draftId: string): Promise<TickResult> {
  const db = createServiceRoleClient()

  const { data: draft, error: draftError } = await db
    .from('drafts')
    .select('id, status, format, current_turn, current_round, turn_started_at, settings, deleted_at, custom_format_id')
    .eq('id', draftId)
    .single()

  // PGRST116 = no such row. Anything else is a failed read, which must not look like a finished draft.
  if (draftError && draftError.code !== 'PGRST116') throw new Error(draftError.message)
  if (!draft) {
    return { draftId, action: 'not_active', detail: 'Draft not found' }
  }
  // Soft-deleted drafts can still carry status='active'; never progress them.
  if (draft.status !== 'active' || draft.deleted_at) {
    return { draftId, action: 'not_active' }
  }

  // ---- Auction drafts: resolve the active auction once it has expired ----
  if (draft.format === 'auction') {
    const { data: auction, error: auctionError } = await db
      .from('auctions')
      .select('id, auction_end, status')
      .eq('draft_id', draft.id)
      .eq('status', 'active')
      .maybeSingle()

    if (auctionError) throw new Error(auctionError.message)
    if (!auction) {
      // No active auction means we are waiting on a nomination. If the team on
      // the clock has run out the nomination window, skip their turn so an AFK
      // nominator cannot deadlock the draft.
      const nominationLimit = Number(
        (draft.settings as Record<string, unknown> | null)?.timeLimit ?? 0
      )
      if (!nominationLimit || nominationLimit <= 0 || !draft.turn_started_at || draft.current_turn == null) {
        return { draftId, action: 'none', detail: 'No active auction' }
      }
      const nominationElapsed = turnElapsedSeconds(
        draft.turn_started_at, Date.now(), parseDraftClockSettings(draft.settings).quietHours,
        draft.settings as TurnClockState | null)
      if (nominationElapsed < nominationLimit) {
        return { draftId, action: 'not_expired', detail: 'Awaiting nomination' }
      }
      const { data: skipResult, error: skipError } = await db.rpc('system_skip_nomination', {
        p_draft_id: draft.id,
        p_expected_turn: draft.current_turn,
      })
      if (skipError) {
        logTickError('system_skip_nomination', draftId, skipError.message)
        return { draftId, action: 'none', detail: skipError.message }
      }
      const skipped = skipResult as { skipped?: boolean; reason?: string } | null
      return skipped?.skipped
        ? { draftId, action: 'nomination_skipped' }
        : { draftId, action: 'none', detail: skipped?.reason }
    }

    // resolve_auction guards expiry itself; calling early is a safe no-op.
    const { data: result, error } = await db.rpc('resolve_auction', {
      p_draft_id: draft.id,
      p_auction_id: auction.id,
    })
    if (error) {
      logTickError('resolve_auction', draftId, error.message)
      return { draftId, action: 'none', detail: error.message }
    }
    const resolved = (result as { resolved?: boolean; reason?: string } | null)
    if (resolved?.resolved) {
      return { draftId, action: 'auction_resolved' }
    }
    return { draftId, action: resolved?.reason === 'Auction not yet expired' ? 'not_expired' : 'none', detail: resolved?.reason }
  }

  // ---- Snake drafts: auto-pick from wishlist or skip on timeout ----
  // Legacy custom drafts lack settings.customPoolKeys, so SQL counted every
  // pricing key (even ones the dex cannot resolve) as pickable and the draft
  // could never complete. Persist the resolvable pool once, before any pick.
  let customPool: CustomPoolLoad | undefined
  if (draft.custom_format_id && !Array.isArray((draft.settings as Record<string, unknown> | null)?.customPoolKeys)) {
    customPool = await loadCustomPoolCandidates(db, draft.custom_format_id)
    if (customPool.kind === 'ok') {
      const { error: keysErr } = await db.rpc('system_set_custom_pool_keys', {
        p_draft_id: draft.id,
        p_keys: customPool.candidates.map((c) => c.key),
      })
      if (keysErr) logTickError('system_set_custom_pool_keys', draftId, keysErr.message)
    }
  }

  if (!draft.turn_started_at || draft.current_turn == null) {
    return { draftId, action: 'none', detail: 'Turn not initialized' }
  }
  const clock = parseDraftClockSettings(draft.settings)
  const expectedTurn = draft.current_turn

  // Whose turn it is, looked up once and only when needed.
  let turnTeam: { teamId: string } | { error: string } | undefined
  const resolveTeam = async (): Promise<{ teamId: string } | { error: string }> => {
    if (turnTeam) return turnTeam
    const { count: teamCount, error: countError } = await db
      .from('teams')
      .select('id', { count: 'exact', head: true })
      .eq('draft_id', draft.id)
    if (countError) throw new Error(countError.message)
    const totalTeams = teamCount ?? 0
    if (totalTeams === 0) return (turnTeam = { error: 'No teams' })
    const { data: currentTeamId, error: teamErr } = await db.rpc('get_current_team_id', {
      p_draft_id: draft.id,
      p_turn: expectedTurn,
      p_total_teams: totalTeams,
    })
    if (teamErr) logTickError('get_current_team_id', draftId, teamErr.message)
    turnTeam = teamErr || !currentTeamId
      ? { error: 'Could not determine current team' }
      : { teamId: currentTeamId as string }
    return turnTeam
  }

  // Skip penalty: only drafts that set one pay for the extra lookup.
  let penaltyPending = false
  if (clock.timeLimit > 0 && clock.skipPenaltySeconds > 0) {
    const team = await resolveTeam()
    if ('teamId' in team) penaltyPending = await readPenaltyPending(db, team.teamId)
  }
  const timeLimit = turnTimeLimit(clock, penaltyPending)
  // Quiet hours excluded, manual pauses honoured (settings.turnClockSegments).
  const elapsedSec = turnElapsedSeconds(draft.turn_started_at, Date.now(), clock.quietHours, draft.settings as TurnClockState | null)

  if (!timeLimit || elapsedSec < timeLimit) {
    // Turn still running (or untimed): only auto-draft participants act now.
    const auto = await tryAutoDraftPick(db, draft, resolveTeam, expectedTurn)
    if (auto) return pickedResult(db, draftId, expectedTurn, 'auto_draft', auto, timeLimit ? 'not_expired' : 'none')
    return timeLimit
      ? { draftId, action: 'not_expired' }
      : { draftId, action: 'none', detail: 'No time limit' }
  }

  const team = await resolveTeam()
  if ('error' in team) return { draftId, action: 'none', detail: team.error }
  const currentTeamId = team.teamId

  // Try to auto-pick the highest-priority affordable, un-drafted wishlist mon.
  const autoPick = await tryWishlistAutoPick(db, draft, currentTeamId, expectedTurn)
  if (autoPick.kind === 'picked') {
    // Without a fallback pick, a pick at the timeout can only be a queued one.
    return pickedResult(db, draftId, expectedTurn, 'timeout', autoPick.pick, clock.timeoutAction === 'wishlist_then_skip' ? 'none' : undefined)
  }
  // A transient query/RPC failure must not cost the team its pick: leave the
  // turn for the next tick to retry. After the grace window, skip anyway so a
  // deterministic error cannot stall the draft forever.
  const withinGrace = elapsedSec < timeLimit + AUTO_PICK_ERROR_GRACE_SEC
  if (autoPick.kind === 'error' && withinGrace) {
    return { draftId, action: 'none', detail: autoPick.message }
  }

  // League rule: no wishlist pick means a skip; the pick is made up at the end.
  if (clock.timeoutAction === 'wishlist_then_skip') {
    // Not in the generated Database types yet (migration 20261201120000).
    const rpc = db.rpc.bind(db) as unknown as UntypedRpc
    const { data: skipData, error: skipErr } = await rpc('system_timeout_skip', {
      p_draft_id: draft.id,
      p_expected_turn: expectedTurn,
    })
    if (skipErr) {
      logTickError('system_timeout_skip', draftId, skipErr.message)
      return { draftId, action: 'none', detail: skipErr.message }
    }
    const skip = skipData as { skipped?: boolean; owed?: string; reason?: string } | null
    return skip?.skipped
      ? { draftId, action: 'skipped', detail: skip.owed }
      : { draftId, action: 'none', detail: skip?.reason }
  }

  // No wishlist pick: take the best affordable Pokemon so the team keeps its slot.
  const fallback = await tryFallbackAutoPick(db, draft.id, draft.custom_format_id ?? null, currentTeamId, expectedTurn, customPool)
  if (fallback.kind === 'picked') {
    return pickedResult(db, draftId, expectedTurn, 'timeout', fallback.pick)
  }
  if (fallback.kind === 'error' && withinGrace) {
    return { draftId, action: 'none', detail: fallback.message }
  }

  // The team can legally pick nothing — skip the turn.
  const { data: advanced, error: skipErr } = await db.rpc('system_advance_turn', {
    p_draft_id: draft.id,
    p_expected_turn: expectedTurn,
  })
  if (skipErr) {
    logTickError('system_advance_turn', draftId, skipErr.message)
    return { draftId, action: 'none', detail: skipErr.message }
  }
  // A concurrent tick may have made the pick: then nothing was skipped, and saying so would be wrong.
  const advance = advanced as { skipped?: boolean; reason?: string; error?: string } | null
  return advance?.skipped
    ? { draftId, action: 'skipped' }
    : { draftId, action: 'none', detail: advance?.reason ?? advance?.error }
}

type ServiceDb = ReturnType<typeof createServiceRoleClient>

async function pickedResult(db: ServiceDb, draftId: string, turn: number, reason: AutoPickReason, { name, ...pick }: CommittedPick, publicAction?: TickResult['publicAction']): Promise<TickResult> {
  await recordAutoPick(db, draftId, pick, reason, publicAction)
  return { draftId, action: 'auto_picked', detail: name, turn, reason, ...pick, ...(publicAction && { publicAction }) }
}

/**
 * Tells the picking team's own accounts, and nobody else, that the server made this pick (see
 * auto-pick-reason.ts). The pick stands whatever happens here; without the record, only the caller of
 * this tick hears about it. One new row per pick, so ticks and host saves cannot undo each other.
 * A co-owner never learns that it came from another owner's queue: their record leaves the source out,
 * and there is none when only a queue can have made the pick (`publicAction`).
 */
async function recordAutoPick(db: ServiceDb, draftId: string, { pickId, teamId, source, participantId }: Omit<CommittedPick, 'name'>, reason: AutoPickReason, publicAction?: TickResult['publicAction']): Promise<void> {
  if (!pickId || !teamId) return
  try {
    const { data, error } = await db.from('participants').select('id, user_id').eq('draft_id', draftId).eq('team_id', teamId)
    if (error) throw new Error(error.message)
    // A guest cannot prove who they are, so a guest's record would have no reader.
    const rows = (data ?? []).flatMap(({ id, user_id }) => {
      if (!user_id || user_id.startsWith('guest-')) return []
      const maySeeSource = source !== 'queue' || id === participantId
      if (publicAction && !maySeeSource) return []
      return [{ user_id, notebook_key: autoPickKeyPrefix(draftId) + pickId, version: 1, book: { reason, ...(source && maySeeSource && { source }) } }]
    })
    if (!rows.length) return
    const { error: saveError } = await db.from('private_game_notes').upsert(
      rows,
      { onConflict: 'user_id,notebook_key', ignoreDuplicates: true },
    )
    if (saveError) throw new Error(saveError.message)
  } catch (err) {
    log.warn('Auto-pick not recorded', { draftId, error: err instanceof Error ? err.message : String(err) })
  }
}

type TickDraft = { id: string; settings: unknown; custom_format_id: string | null }
type UntypedRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>

const AUTO_PICK_ERROR_GRACE_SEC = 60

/** What the committing RPC returned about its pick. */
type CommittedPick = { name: string } & Pick<TickResult, 'pickId' | 'pokemonId' | 'teamId' | 'source' | 'participantId'>
type AutoPickResult =
  | { kind: 'picked'; pick: CommittedPick }
  | { kind: 'empty' }
  | { kind: 'error'; message: string }

/**
 * Attempt the first affordable, legal-by-availability, un-drafted wishlist item
 * for the given team via the trusted system_make_pick RPC. Distinguishes
 * "nothing pickable" (empty) from a failed query/RPC (error), so a transient
 * failure is retried instead of skipping the turn.
 */
async function tryWishlistAutoPick(
  db: ServiceDb,
  draft: TickDraft,
  teamId: string,
  expectedTurn: number,
  onlyParticipantIds?: string[]
): Promise<AutoPickResult> {
  const draftId = draft.id
  let participantIds = onlyParticipantIds
  if (!participantIds) {
    // A team can have more than one participant (co-owners); use every
    // participant's wishlist rather than .maybeSingle(), which errors on 2+ rows.
    const { data: participants, error: partErr } = await db
      .from('participants')
      .select('id')
      .eq('draft_id', draftId)
      .eq('team_id', teamId)
    if (partErr) return { kind: 'error', message: partErr.message }
    participantIds = (participants ?? []).map((p) => p.id)
  }
  if (participantIds.length === 0) return { kind: 'empty' }

  const { data: wishlist, error: wishErr } = await db
    .from('wishlist_items')
    .select('participant_id, pokemon_id, pokemon_name, cost, priority')
    .eq('draft_id', draftId)
    .in('participant_id', participantIds)
    .eq('is_available', true)
    .order('priority', { ascending: true })

  if (wishErr) return { kind: 'error', message: wishErr.message }
  if (!wishlist || wishlist.length === 0) return { kind: 'empty' }

  const [{ data: team, error: teamErr }, { data: existingPicks, error: picksErr }] = await Promise.all([
    db.from('teams').select('budget_remaining').eq('id', teamId).single(),
    db.from('picks').select('pokemon_id, team_id').eq('draft_id', draftId),
  ])
  if (teamErr || !team) return { kind: 'error', message: teamErr?.message ?? 'Team not found' }
  const budget = team.budget_remaining ?? 0
  if (picksErr) return { kind: 'error', message: picksErr.message }
  const drafted = new Set((existingPicks ?? []).map((p) => p.pokemon_id))

  let catalogue: Awaited<ReturnType<typeof getServerSpeciesResolver>> | null = null
  let unsafe: Set<string>
  try {
    if (draft.custom_format_id) catalogue = await getServerSpeciesResolver()
    unsafe = await loadUnsafeFormes(db, draft, drafted, budget, (existingPicks ?? []).filter((p) => p.team_id === teamId).length)
  } catch (err) {
    return { kind: 'error', message: err instanceof Error ? err.message : 'Pokemon pool unavailable' }
  }

  for (const item of wishlist) {
    if (drafted.has(item.pokemon_id) || unsafe.has(item.pokemon_id)) continue
    if (item.cost > budget) continue
    // The queue's name comes from the browser and custom pools are priced by name, so the id decides the name.
    let name = item.pokemon_name
    if (catalogue) {
      const entry = catalogue.get(item.pokemon_id)
      if (entry?.id !== item.pokemon_id) continue
      name = pickNameFromSlug(entry.name)
    }

    const { data: result, error } = await db.rpc('system_make_pick', {
      p_draft_id: draftId,
      p_team_id: teamId,
      p_pokemon_id: item.pokemon_id,
      p_pokemon_name: name,
      p_cost: item.cost,
      p_expected_turn: expectedTurn,
    })
    if (error) {
      logTickError('system_make_pick', draftId, error.message, { teamId })
      return { kind: 'error', message: error.message }
    }
    const pickResult = result as { success?: boolean; error?: string; pickId?: string } | null
    if (pickResult?.success) {
      return { kind: 'picked', pick: { pickId: pickResult.pickId, teamId, pokemonId: item.pokemon_id, name, source: 'queue', participantId: item.participant_id } }
    }
    // A full tier or stale wishlist row should not block lower-priority legal
    // choices. Stop only when another tick already moved this turn.
    if (pickResult?.error?.toLowerCase().includes('turn')) return { kind: 'empty' }
  }
  return { kind: 'empty' }
}

/**
 * Formes after which the team could not fill its roster, where a species' formes exclude each
 * other. system_make_pick refuses every such pick since migration 20261229120000; this keeps
 * them out of the queue on a database without it too.
 */
async function loadUnsafeFormes(db: ServiceDb, draft: TickDraft, drafted: ReadonlySet<string>, budget: number, held: number): Promise<Set<string>> {
  const settings = (draft.settings ?? {}) as { scoringSystem?: string; maxPokemonPerTeam?: number; pokemonPerTeam?: number }
  const { mode, exclusive, groups } = readLeagueRules(settings).formePricing
  if (draft.custom_format_id || settings.scoringSystem === 'tiered' || mode !== 'separate' || !exclusive || !Object.keys(groups).length) return new Set()
  const { data, error } = await db
    .from('pokemon_tiers')
    .select('pokemon_id, cost')
    .eq('draft_id', draft.id)
    .eq('is_legal', true)
    .limit(1000) // PostgREST's page; the cheapest ones set the reserve, and SQL judges any beyond it
    .order('cost')
  if (error) throw new Error(error.message)
  const open = (data ?? []).filter((p) => !drafted.has(p.pokemon_id)).map((p) => ({ id: p.pokemon_id, cost: p.cost }))
  return unsafePicks(open, groups, budget, (settings.maxPokemonPerTeam ?? settings.pokemonPerTeam ?? 6) - held)
}

/**
 * Auto-draft: when a participant of the team on the clock turned on
 * auto-draft (set_auto_draft), pick the first valid queued
 * Pokemon now. system_make_pick checks budget, reserve, slots, tier and price
 * caps; refused items are passed over in queue order. The opt-ins are read first: most drafts
 * have none, and then whose turn it is does not matter. Returns the committed pick,
 * or null (nothing valid: the normal timer path still applies). Throws when the opt-ins cannot be read.
 */
async function tryAutoDraftPick(
  db: ServiceDb,
  draft: TickDraft,
  resolveTeam: () => Promise<{ teamId: string } | { error: string }>,
  expectedTurn: number,
): Promise<CommittedPick | null> {
  const [legacy, optIns] = await Promise.all([
    db.from('participants').select('id, team_id').eq('draft_id', draft.id).eq('auto_draft', true),
    // Since migration 20270101120000 the opt-in is a private row and the column is always false.
    db.from('auto_draft_opt_ins').select('participant_id, participants!inner(team_id)').eq('draft_id', draft.id),
  ])
  // Before migration 20261201120000 the column is missing: no auto-draft.
  if (legacy.error) return null
  // Not "nobody opted in": the caller answers with an error and asks again.
  if (optIns.error && !isMissingTable(optIns.error)) throw new Error(`Auto-draft opt-ins could not be read: ${optIns.error.message}`)
  const opted = [
    ...(legacy.data ?? []),
    // Generated types lack this relation.
    ...((optIns.data ?? []) as unknown as { participant_id: string; participants: { team_id: string | null } }[])
      .map((o) => ({ id: o.participant_id, team_id: o.participants.team_id })),
  ]
  if (opted.length === 0) return null
  const team = await resolveTeam()
  if (!('teamId' in team)) return null
  const ids = opted.filter((p) => p.team_id === team.teamId).map((p) => p.id)
  if (ids.length === 0) return null
  const result = await tryWishlistAutoPick(db, draft, team.teamId, expectedTurn, ids)
  return result.kind === 'picked' ? result.pick : null
}

async function readPenaltyPending(db: ServiceDb, teamId: string): Promise<boolean> {
  const { data, error } = await db
    .from('teams')
    .select('timeout_penalty_pending')
    .eq('id', teamId)
    .maybeSingle()
  if (error || !data) return false
  return (data as unknown as { timeout_penalty_pending?: boolean | null }).timeout_penalty_pending === true
}

/**
 * Timeout fallback: system_autopick_best picks the most expensive legal,
 * un-drafted Pokemon that leaves the points to fill the roster, in SQL (same
 * rules as make_draft_pick). A database without migration 20261229120000 keeps
 * the old rule, system_autopick_cheapest.
 * Custom pools are keyed by name only, so their ids are resolved here from the
 * canonical pool (canonicalCustomPool) and passed in.
 */
async function tryFallbackAutoPick(
  db: ServiceDb,
  draftId: string,
  customFormatId: string | null,
  teamId: string,
  expectedTurn: number,
  preloaded?: CustomPoolLoad
): Promise<AutoPickResult> {
  let candidates: CustomPoolCandidate[] | null = null
  if (customFormatId) {
    const pool = preloaded ?? await loadCustomPoolCandidates(db, customFormatId)
    if (pool.kind === 'error') return pool
    candidates = pool.candidates
  }

  const rpc = db.rpc.bind(db) as unknown as UntypedRpc
  const args = { p_draft_id: draftId, p_expected_turn: expectedTurn, p_candidates: candidates }
  let fn = 'system_autopick_best'
  let { data, error } = await rpc(fn, args)
  if (isMissingRpc(error)) {
    fn = 'system_autopick_cheapest'
    ;({ data, error } = await rpc(fn, args))
  }
  if (error) {
    logTickError(fn, draftId, error.message)
    return { kind: 'error', message: error.message }
  }
  const result = data as { success?: boolean; picked?: boolean; pickId?: string; teamId?: string; pokemonId?: string; pokemonName?: string; error?: string } | null
  if (result?.success && result.picked) {
    return {
      kind: 'picked',
      pick: {
        pickId: result.pickId, teamId: result.teamId ?? teamId, pokemonId: result.pokemonId, name: result.pokemonName ?? 'Pokemon',
        source: fn === 'system_autopick_best' ? 'best_available' : 'cheapest',
      },
    }
  }
  if (result?.success === false) {
    // Another tick already moved this turn or finished the draft: nothing to do here.
    if (/turn|draft is not active/i.test(result.error ?? '')) return { kind: 'empty' }
    logTickError(fn, draftId, result.error ?? 'unknown')
    return { kind: 'error', message: result.error ?? 'Auto-pick failed' }
  }
  return { kind: 'empty' }
}

interface CustomPoolCandidate { key: string; id: string; name: string }
type CustomPoolLoad = { kind: 'ok'; candidates: CustomPoolCandidate[] } | { kind: 'error'; message: string }

async function loadCustomPoolCandidates(db: ServiceDb, customFormatId: string): Promise<CustomPoolLoad> {
  const { data: format, error } = await db
    .from('custom_formats')
    .select('pokemon_pricing')
    .eq('id', customFormatId)
    .single()
  if (error || !format) return { kind: 'error', message: error?.message ?? 'Custom format not found' }
  try {
    return { kind: 'ok', candidates: await resolveCustomPoolCandidates(format.pokemon_pricing ?? {}) }
  } catch (err) {
    return { kind: 'error', message: err instanceof Error ? err.message : 'Pokemon index unavailable' }
  }
}

/**
 * Canonical custom pool (custom-pool-keys.ts) as auto-pick candidates: only
 * keys a pick can be made against, with the id/name the client submits.
 * The same list is backfilled as settings.customPoolKeys.
 * @internal exported for tests
 */
export async function resolveCustomPoolCandidates(pricing: Record<string, number>): Promise<CustomPoolCandidate[]> {
  const catalogue = await getServerSpeciesResolver()
  return canonicalCustomPool(pricing, (key) => catalogue.get(key)).map(({ key, id, name }) => ({ key, id, name }))
}
