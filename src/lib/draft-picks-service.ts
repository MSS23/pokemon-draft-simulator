/**
 * Draft Picks Service — Pick flow methods extracted from DraftService
 *
 * Standalone functions for making picks, validating turns, undoing picks,
 * advancing turns, and auto-skipping.
 */
import { supabase } from './supabase'
import { broadcastOnDraftChannel } from './draft-broadcast'
import { teamIdForTurn } from '@/utils/draft'
import { priceCapError, type PriceCap } from '@/lib/draft-feasibility'
import { getFormatById, DEFAULT_FORMAT } from '@/lib/formats'
import { createFormatRulesEngine as createNewFormatRulesEngine } from '@/domain/rules'
import { fetchPokemon } from '@/lib/pokemon-api'
import type { DraftRow } from '@/types/supabase-helpers'
import { createLogger } from '@/lib/logger'
import { analytics } from '@/lib/analytics'
import type { DraftState } from './draft-service'
import { normalizePokemonName } from '@/lib/csv-parser'

const log = createLogger('DraftPicksService')

type Draft = DraftRow

/**
 * Send a broadcast event for a pick to all subscribers on the draft channel.
 * This replaces postgres_changes fan-out for picks, reducing O(N) RLS evaluations to O(1).
 * SUPA-04: Broadcast migration for picks.
 */
async function sendPickBroadcast(
  draftId: string,
  teamId: string,
  pokemonId: string,
  pokemonName: string,
  cost: number,
  pickOrder: number,
  round: number
): Promise<void> {
  if (!supabase) return

  const payload = {
    draftId,
    teamId,
    pokemonId,
    pokemonName,
    cost,
    pickOrder,
    round,
    timestamp: Date.now()
  }

  try {
    await broadcastOnDraftChannel(draftId, 'pick_made', payload)
    log.info('[SUPA-04] Broadcast pick_made sent for draft:', draftId)
  } catch (err) {
    // Broadcast failure is non-fatal — postgres_changes still delivers the event
    // as a fallback (picks table subscription stays active for this reason)
    log.warn('[SUPA-04] Broadcast send failed (postgres_changes fallback active):', err)
  }
}

// Re-export getDraftState and cache helpers from the main service at call time
// to avoid circular imports. We use a lazy import pattern.
async function getDraftStateLazy(draftId: string): Promise<DraftState | null> {
  const { DraftService } = await import('./draft-service')
  return DraftService.getDraftState(draftId)
}

async function invalidateCacheLazy(draftId?: string): Promise<void> {
  const { DraftService } = await import('./draft-service')
  DraftService.invalidateDraftStateCache(draftId)
}

async function getUserTeamViaService(draftId: string, userId: string): Promise<string | null> {
  // Call through the DraftService class so that vi.spyOn(DraftService, 'getUserTeam')
  // in tests can intercept the call. Direct calls bypass class-level spies.
  const { DraftService } = await import('./draft-service')
  return DraftService.getUserTeam(draftId, userId)
}

async function validatePokemonViaService(
  draft: Draft,
  pokemonId: string,
  pokemonName: string,
  proposedCost: number
): Promise<{ isValid: boolean; reason?: string; validatedCost: number }> {
  // Route through DraftService so test spies on the private method still work
  const mod = await import('./draft-service') as Record<string, unknown>
  const svc = mod.DraftService as { validatePokemonInFormat?: typeof validatePokemonInFormat }
  // DraftService.validatePokemonInFormat is private but assigned as a static property,
  // so test spies can intercept it. Fall back to the standalone function if not present.
  const fn = svc.validatePokemonInFormat || validatePokemonInFormat
  return fn(draft, pokemonId, pokemonName, proposedCost)
}

/**
 * Validate a Pokemon pick against the draft's format rules
 */
export async function validatePokemonInFormat(
  draft: Draft,
  pokemonId: string,
  pokemonName: string,
  proposedCost: number
): Promise<{ isValid: boolean; reason?: string; validatedCost: number }> {
  try {
    if (draft.custom_format_id) {
      const { data: customFormat, error } = await supabase
        .from('custom_formats')
        .select('pokemon_pricing')
        .eq('id', draft.custom_format_id)
        .single()
      if (error || !customFormat) {
        return { isValid: false, reason: 'Custom draft pool could not be loaded', validatedCost: proposedCost }
      }

      const normalizedName = normalizePokemonName(pokemonName)
      const pricing = customFormat.pokemon_pricing || {}
      const matchedEntry = Object.entries(pricing).find(([name]) => normalizePokemonName(name) === normalizedName)
      if (!matchedEntry) {
        return { isValid: false, reason: `${pokemonName} is not in this custom draft pool`, validatedCost: proposedCost }
      }
      return { isValid: true, validatedCost: matchedEntry[1] }
    }

    // Get format from draft settings
    const formatId = draft.settings?.formatId || DEFAULT_FORMAT
    const format = getFormatById(formatId)

    if (!format) {
      return {
        isValid: false,
        reason: `Invalid format: ${formatId}`,
        validatedCost: proposedCost
      }
    }

    // Fetch the Pokemon object to validate
    const pokemon = await fetchPokemon(pokemonId)

    // Use NEW format rules engine to validate (async)
    const rulesEngine = await createNewFormatRulesEngine(format.id)
    const validation = await rulesEngine.validatePokemon(pokemon)

    if (!validation.isLegal) {
      return {
        isValid: false,
        reason: validation.reason,
        validatedCost: proposedCost
      }
    }

    // Return validated cost from format rules
    return {
      isValid: true,
      validatedCost: validation.cost
    }
  } catch (error) {
    log.error('Error validating Pokemon in format:', error)
    return {
      isValid: false,
      reason: 'Failed to validate Pokemon against format rules',
      validatedCost: proposedCost
    }
  }
}

/**
 * Make a pick using the atomic database function.
 * This eliminates race conditions by performing all operations in a single transaction.
 */
/**
 * Make-up queue for a wishlist_then_skip draft: team ids of draft_owed_picks
 * in skip order. Turn (teams x picks) + k belongs to entry k (1-based); see
 * teamIdForTurn in src/utils/draft.ts and get_current_team_id in SQL.
 * Empty when the table is missing (migration not applied) or unreadable.
 */
export async function fetchMakeupQueue(draftUuid: string): Promise<string[]> {
  if (!supabase) return []
  // Not in the generated Database types yet (migration 20261201120000).
  const untyped = supabase as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (col: string, value: string) => {
          order: (col: string, opts: { ascending: boolean }) => Promise<{ data: Array<{ team_id: string }> | null; error: unknown }>
        }
      }
    }
  }
  const { data, error } = await untyped.from('draft_owed_picks').select('team_id').eq('draft_id', draftUuid).order('id', { ascending: true })
  if (error || !data) return []
  return data.map(row => row.team_id)
}

export async function makePick(draftId: string, userId: string, pokemonId: string, pokemonName: string, cost: number): Promise<{
  pickId: string
  newBudget: number
  nextTurn: number
  isComplete: boolean
}> {
  if (!supabase) throw new Error('Supabase not available')

  // Get draft state to resolve room_code to UUID and get team info
  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    throw new Error('Draft not found')
  }

  const draftUuid = draftState.draft.id
  const currentTurn = draftState.draft.current_turn || 1

  // Get user's team
  const teamId = await getUserTeamViaService(draftId, userId)
  if (!teamId) {
    throw new Error('User not in this draft')
  }

  // Validate Pokemon against format rules (client-side pre-check)
  // Routed via DraftService so test spies can intercept
  const formatValidation = await validatePokemonViaService(draftState.draft, pokemonId, pokemonName, cost)
  if (!formatValidation.isValid) {
    throw new Error(formatValidation.reason || 'Pokemon is not legal in this format')
  }

  const validatedCost = formatValidation.validatedCost

  // Resolve tier membership for a friendly client-side pre-check. The database
  // repeats this check atomically and owns the actual cap decision.
  const scoringSystem = draftState.draft.settings?.scoringSystem
  const pickCost = validatedCost
  if (scoringSystem === 'tiered') {
    const tierConfig = draftState.draft.settings?.tierConfig as { tiers: import('@/types').TierDefinition[] } | undefined
    if (tierConfig?.tiers?.length) {
      const { getPokemonTier } = await import('@/lib/tier-utils')
      const tier = getPokemonTier(validatedCost, tierConfig.tiers)
      if (!tier) {
        throw new Error(`${pokemonName} doesn't fit into any tier in this draft.`)
      }
      const usedSlots = draftState.picks.filter(pick =>
        pick.team_id === teamId && pick.tier_name?.toUpperCase() === tier.name.toUpperCase()
      ).length
      if (usedSlots >= tier.slotsPerTeam) {
        throw new Error(`${tier.label} is full. Your roster allows ${tier.slotsPerTeam} pick${tier.slotsPerTeam === 1 ? '' : 's'} from this tier.`)
      }
    }
  }

  // Friendly price-cap pre-check; make_draft_pick enforces the same rule.
  const capReason = priceCapError(
    pickCost,
    draftState.picks.filter(pick => pick.team_id === teamId).map(pick => pick.cost ?? 0),
    draftState.draft.settings?.priceCaps as PriceCap[] | undefined,
  )
  if (capReason) throw new Error(capReason)

  // Call the atomic database function
  // This performs all validation and updates in a single transaction with row-level locking
  const { data, error } = await supabase.rpc('make_draft_pick', {
    p_draft_id: draftUuid,
    p_team_id: teamId,
    p_user_id: userId,
    p_pokemon_id: pokemonId,
    p_pokemon_name: pokemonName,
    p_cost: pickCost,
    p_expected_turn: currentTurn
  })

  if (error) {
    log.error('Database RPC error:', error)
    throw new Error(error?.message || 'Failed to make pick')
  }

  // The function returns a JSONB object with success/error info
  if (!data) {
    throw new Error('No response from pick function')
  }

  // Cast RPC JSONB response to expected shape
  const result = data as Record<string, unknown>

  if (!result.success) {
    // The atomic function returned an error (validation failed)
    const errorMessage = (result.error as string) || 'Failed to make pick'
    log.error('Atomic function error:', errorMessage, result)

    // Provide user-friendly error messages
    if (errorMessage.includes('Not your turn')) {
      throw new Error('Not your turn! The turn may have changed. Please wait for your turn.')
    }
    if (errorMessage.includes('Insufficient budget')) {
      throw new Error(`Insufficient budget! You have ${result.budgetRemaining || 0} points but this costs ${result.cost || validatedCost} points.`)
    }
    if (errorMessage.includes('Maximum picks reached')) {
      throw new Error(`Your team has reached the maximum number of picks (${result.maxPicks || 6}).`)
    }
    if (errorMessage.includes('Tier cap reached') || errorMessage.includes('Price cap reached')) {
      throw new Error(errorMessage)
    }
    if (errorMessage.includes('already drafted')) {
      throw new Error('This Pokemon has already been drafted in this draft.')
    }
    if (errorMessage.includes('not active')) {
      throw new Error('Draft is not active. It may have been paused or completed.')
    }

    throw new Error(errorMessage)
  }

  log.info('Success:', {
    pickId: result.pickId,
    newBudget: result.newBudget,
    nextTurn: result.nextTurn,
    isComplete: result.isComplete
  })

  // SUPA-04: Broadcast the pick to all subscribers on the draft channel.
  // This is in addition to the postgres_changes event — belt-and-suspenders during migration.
  const teamCount = draftState.teams.length || 1
  const pickOrder = currentTurn
  const round = Math.floor((currentTurn - 1) / teamCount) + 1
  await sendPickBroadcast(
    draftUuid,
    teamId,
    pokemonId,
    pokemonName,
    pickCost,
    pickOrder,
    round
  ).catch(err => log.warn('Pick broadcast failed:', err))

  // Invalidate cache so the next getDraftState fetches fresh data
  await invalidateCacheLazy(draftId)

  try {
    const teamCount = draftState.teams.length || 1
    const pickProps = {
      draftId,
      pokemonId,
      round: Math.floor((currentTurn - 1) / teamCount) + 1,
      cost: pickCost,
    }
    analytics.pickMade(pickProps)
    analytics.firstPick({ ...pickProps, userId })
  } catch { /* analytics failure is non-fatal */ }

  const newBudget = Number(result.newBudget ?? result.budgetRemaining ?? 0)
  const nextTurn = Number(result.nextTurn ?? result.newTurn ?? currentTurn + 1)
  return {
    pickId: result.pickId as string,
    newBudget,
    nextTurn,
    isComplete: result.isComplete as boolean
  }
}

export async function makeProxyPick(draftId: string, hostUserId: string, targetTeamId: string, pokemonId: string, pokemonName: string, cost: number): Promise<void> {
  // Validate format rules for proxy pick too
  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    throw new Error('Draft not found')
  }

  const formatValidation = await validatePokemonInFormat(draftState.draft, pokemonId, pokemonName, cost)
  if (!formatValidation.isValid) {
    throw new Error(formatValidation.reason || 'Pokemon is not legal in this format')
  }

  // For production Supabase implementation - verify host permissions and make pick for target team
  // This would need to be implemented when moving beyond demo mode
  throw new Error('Proxy picking not yet implemented for production mode')
}

export async function validateUserTeam(draftId: string, userId: string, teamId: string): Promise<boolean> {
  if (!supabase) return false

  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) return false

  const { data: participant } = await supabase
    .from('participants')
    .select('team_id')
    .eq('draft_id', draftState.draft.id)
    .eq('user_id', userId)
    .single()

  return participant?.team_id === teamId
}

export async function getUserTeam(draftId: string, userId: string): Promise<string | null> {
  if (!supabase) return null

  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) return null

  // Debug logging to help troubleshoot participant lookup issues
  log.info('Looking up participant:', {
    draftId,
    userId,
    draftUuid: draftState.draft.id
  })

  const { data: participant, error } = await supabase
    .from('participants')
    .select('team_id, user_id')
    .eq('draft_id', draftState.draft.id)
    .eq('user_id', userId)
    .maybeSingle()

  if (error) {
    log.error('Error looking up participant:', error)
    throw new Error(`Failed to look up participant: ${error?.message || 'Unknown error'}`)
  }

  if (!participant) {
    log.warn('No participant found for user. All participants in draft:',
      draftState.participants.map(p => ({
        userId: p.user_id,
        teamId: p.team_id,
        displayName: p.display_name
      }))
    )
  }

  return participant?.team_id || null
}

export async function validateUserCanPick(draftId: string, userId: string): Promise<{ canPick: boolean; teamId: string | null; reason?: string }> {
  // Get draft state
  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    return { canPick: false, teamId: null, reason: 'Draft not found' }
  }

  // Check if draft is active
  if (draftState.draft.status !== 'active') {
    return { canPick: false, teamId: null, reason: 'Draft is not active' }
  }

  // SEC-03: Server-side guest ID validation — the userId here comes from the
  // client (localStorage for guests). If the ID does not exist in participants,
  // canPick returns false and makePick returns an error. A fabricated guest ID
  // that was never registered via joinDraft will have no participant record.
  // Get user's team (via DraftService so test spies intercept)
  const userTeamId = await getUserTeamViaService(draftId, userId)
  if (!userTeamId) {
    return { canPick: false, teamId: null, reason: 'You are not part of this draft' }
  }

  // For auction drafts, different validation logic
  if (draftState.draft.format === 'auction') {
    return { canPick: false, teamId: userTeamId, reason: 'Use auction bidding for auction drafts' }
  }

  // Check if it's user's turn (snake draft logic)
  const currentTurn = draftState.draft.current_turn || 1

  // Status was checked above; turns can run past teams x picks (snake modulo,
  // or the make-up queue in wishlist_then_skip drafts), as get_current_team_id.
  const settings = draftState.draft.settings
  const maxPicks = settings?.maxPokemonPerTeam ?? settings?.pokemonPerTeam ?? 6
  const inMakeup = settings?.timeoutAction === 'wishlist_then_skip' && currentTurn > draftState.teams.length * maxPicks
  const currentTeamId = teamIdForTurn({
    turn: currentTurn,
    teams: draftState.teams.map(team => ({ id: team.id, draftOrder: team.draft_order })),
    maxPicks,
    makeupQueue: inMakeup ? await fetchMakeupQueue(draftState.draft.id) : null,
  })

  if (!currentTeamId || currentTeamId !== userTeamId) {
    return { canPick: false, teamId: userTeamId, reason: 'It is not your turn' }
  }

  return { canPick: true, teamId: userTeamId }
}

/**
 * Undo the last pick in a draft (only if allowUndos is enabled in settings)
 */
export async function undoLastPick(draftId: string, userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not available')

  // Get draft state and check if undos are allowed for this draft.
  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    throw new Error('Draft not found')
  }

  if (!draftState.draft.settings?.allowUndos) {
    throw new Error('Undo is not enabled for this draft')
  }

  // Check if user is host (only host can undo). Server-side, the RPC also
  // enforces owner-or-host via clerk_user_id() — this is the friendly UI guard.
  const participant = draftState.participants.find(p => p.user_id === userId)
  if (!participant?.is_host) {
    throw new Error('Only the host can undo picks')
  }

  // Identify the most recent pick (its team is the target the RPC undoes).
  const lastPick = draftState.picks.slice().sort((a, b) => b.pick_order - a.pick_order)[0]
  if (!lastPick) {
    throw new Error('No picks to undo')
  }

  // Delegate to the atomic, JWT-bound undo_last_pick RPC (delete + budget refund
  // + turn rollback in a single transaction). The old client implementation did
  // those as three unlocked writes and could corrupt budget/turn under a
  // concurrent pick or a double-undo.
  const { data, error } = await supabase.rpc('undo_last_pick', {
    p_draft_id: draftState.draft.id,
    p_team_id: lastPick.team_id,
  })

  if (error) {
    log.error('undo_last_pick RPC failed:', error)
    throw new Error('Failed to undo pick')
  }

  const result = data as { success?: boolean; error?: string } | null
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to undo pick')
  }
}

/**
 * Undo a specific pick by ID (for more control)
 */
export async function undoPickById(draftId: string, userId: string, pickId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not available')

  // Get draft state and check if undos are allowed
  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    throw new Error('Draft not found')
  }

  if (!draftState.draft.settings?.allowUndos) {
    throw new Error('Undo is not enabled for this draft')
  }

  // Check if user is host
  const participant = draftState.participants.find(p => p.user_id === userId)
  if (!participant?.is_host) {
    throw new Error('Only the host can undo picks')
  }

  // Get the specific pick
  const pick = draftState.picks.find(p => p.id === pickId)
  if (!pick) {
    throw new Error('Pick not found')
  }

  // Don't allow undoing old picks that would break the sequence
  const lastPick = draftState.picks.sort((a, b) => b.pick_order - a.pick_order)[0]
  if (pick.pick_order !== lastPick.pick_order) {
    throw new Error('Can only undo the most recent pick')
  }

  // Use the same logic as undoLastPick
  await undoLastPick(draftId, userId)
}

// NOTE: AFK auto-skip is server-authoritative (system_advance_turn via
// draft-tick); the old client-side autoSkipTurn was removed with it.

/**
 * Host-only manual turn advance for SNAKE drafts. Auction turn progression is
 * owned by resolve_auction / system_skip_nomination — never call this there.
 */
export async function advanceTurn(draftId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not available')

  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    throw new Error('Draft not found')
  }

  const internalId = draftState.draft.id
  const totalTeams = draftState.teams.length
  const maxRounds = draftState.draft.settings?.maxPokemonPerTeam || 10
  const currentTurn = draftState.draft.current_turn || 1
  const nextTurn = currentTurn + 1
  const nextRound = Math.floor((nextTurn - 1) / totalTeams) + 1

  // Complete only when every roster is full, never by turn count.
  const isComplete = draftState.teams.every(team =>
    draftState.picks.filter(pick => pick.team_id === team.id).length >= maxRounds
  )

  // Apply any pending timer changes when advancing turn
  const currentSettings = draftState.draft.settings || {}
  let updatedSettings = currentSettings
  if (currentSettings.pendingTimerChange !== undefined) {
    updatedSettings = {
      ...currentSettings,
      timeLimit: currentSettings.pendingTimerChange,
      pendingTimerChange: undefined // Clear the pending flag
    }
  }

  const updateData = isComplete
    ? {
        status: 'completed' as const,
        updated_at: new Date().toISOString(),
        settings: updatedSettings,
        turn_started_at: null // Clear turn_started_at when draft completes
      }
    : {
        current_turn: nextTurn,
        current_round: nextRound,
        updated_at: new Date().toISOString(),
        settings: updatedSettings,
        turn_started_at: new Date().toISOString() // Track when turn started for disconnect handling
      }

  // Add optimistic locking to prevent concurrent turn advancements
  const { data: updateResult, error } = await (supabase
    .from('drafts'))
    .update(updateData)
    .eq('id', internalId)
    .eq('current_turn', currentTurn) // Optimistic lock: only update if turn hasn't changed
    .select()

  if (error) {
    log.error('Error advancing turn:', error)
    throw new Error('Failed to advance turn')
  }

  if (!updateResult || updateResult.length === 0) {
    // Optimistic lock failed - turn was already advanced by another process.
    // Treat as idempotent success when the draft has already moved past `currentTurn`.
    const { data: latest } = await (supabase
      .from('drafts'))
      .select('current_turn,status')
      .eq('id', internalId)
      .maybeSingle()

    if (latest && (latest.status === 'completed' || (latest.current_turn ?? 0) >= nextTurn)) {
      log.info('Turn already advanced past currentTurn — treating as success', {
        currentTurn,
        nextTurn,
        latestTurn: latest.current_turn,
        status: latest.status,
      })
      return
    }

    log.warn('Optimistic lock failed - turn was already advanced', {
      currentTurn,
      latestTurn: latest?.current_turn,
    })
    throw new Error('Turn was already advanced by another process')
  }
}
