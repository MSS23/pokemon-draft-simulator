/**
 * Waiver Wire / Free Agent Service
 *
 * Handles mid-season roster changes:
 * - Browse available (undrafted) Pokemon
 * - Claim free agents with optional drop
 * - Budget validation for claims
 * - Waiver history tracking
 *
 * Note: waiver_claims is fully typed in the Database type in supabase.ts.
 */

import { notifyDiscord } from '@/lib/discord-notify'
import { supabase } from './supabase'
import { broadcastLeagueUpdate } from './league-broadcast'
import { friendlyError } from './friendly-error'
import { isMissingRpc } from './missing-rpc'
import { canDrop, claimNote, MAX_PENDING_CLAIMS, NO_PRICE, readWaiverRun, type WaiverRun } from './waiver-rules'
import { rosterRules } from './trade-rules'
import type { WaiverClaim, Pick } from '@/types'



interface WaiverClaimRow {
  id: string
  league_id: string
  team_id: string
  claimed_pokemon_id: string
  claimed_pokemon_name: string
  dropped_pick_id: string | null
  status: string
  waiver_priority: number | null
  claimed_at: string
  processed_at: string | null
  notes: string | null
  created_at: string
}

const OWN_DROP = 'You cannot claim the Pokemon you are dropping'
/** PostgREST returns at most 1000 rows per request. */
const PRICE_PAGE = 1000

export class WaiverService {
  /**
   * Get all Pokemon IDs currently picked by any team in this draft
   */
  static async getDraftedPokemonIds(draftId: string): Promise<Set<string>> {
    if (!supabase) throw new Error('Supabase not available')

    const { data, error } = await supabase
      .from('picks')
      .select('pokemon_id')
      .eq('draft_id', draftId)

    if (error) throw new Error(`Failed to get drafted Pokemon: ${error?.message || 'Unknown error'}`)

    return new Set((data || []).map(p => p.pokemon_id))
  }

  /** Saved prices of the Pokemon that may be claimed (Pokemon id to points). Empty = the draft saved none. */
  private static async readSavedPrices(draftId: string): Promise<Record<string, number>> {
    if (!supabase) throw new Error('Supabase not available')
    const prices: Record<string, number> = {}
    for (let from = 0; ; from += PRICE_PAGE) {
      const { data, error } = await supabase
        .from('pokemon_tiers')
        .select('pokemon_id, cost')
        .eq('draft_id', draftId)
        .eq('is_legal', true)
        .order('pokemon_id')
        .range(from, from + PRICE_PAGE - 1)
      if (error) throw new Error(`Failed to load the draft's prices: ${error.message}`)
      for (const row of data ?? []) prices[row.pokemon_id] = row.cost
      if ((data?.length ?? 0) < PRICE_PAGE) return prices
    }
  }

  /**
   * The prices claims are charged in a built-in draft. An older draft without saved ones gets them from
   * the server first (/api/draft/[id]/prices). `unavailable` = the server cannot work them out, and why.
   * Throws when they cannot be checked now. Not for custom pools: those price by their own list.
   */
  static async getDraftPrices(draftId: string): Promise<{ prices: Record<string, number> } | { unavailable: string }> {
    const saved = await this.readSavedPrices(draftId)
    if (Object.keys(saved).length) return { prices: saved }
    const response = await fetch(`/api/draft/${draftId}/prices`, { method: 'POST' })
    const body = (await response.json().catch(() => null)) as { ready?: boolean; reason?: string; error?: string } | null
    if (!response.ok || !body) throw new Error(body?.error ?? 'Could not check the prices of this draft. Try again.')
    if (!body.ready) return { unavailable: body.reason ?? 'this draft has no Pokémon prices' }
    return { prices: await this.readSavedPrices(draftId) }
  }

  /** The draft's own price for a claim; null = a custom pool, priced by the database. Throws when there is none. */
  private static async claimPrice(draftId: string, customFormatId: string | null | undefined, pokemonId: string): Promise<number | null> {
    if (customFormatId) return null
    const found = await this.getDraftPrices(draftId)
    if ('unavailable' in found) throw new Error(`Free agents cannot be claimed: ${found.unavailable}.`)
    const price = found.prices[pokemonId]
    if (price === undefined) throw new Error(NO_PRICE)
    return price
  }

  /**
   * Submit a waiver claim (pick up a free agent, optionally dropping a roster Pokemon)
   */
  static async claimPokemon(
    leagueId: string,
    teamId: string,
    pokemonId: string,
    pokemonName: string,
    shownCost: number,
    dropPickId: string
  ): Promise<WaiverClaim> {
    if (!supabase) throw new Error('Supabase not available')

    if (!dropPickId) {
      throw new Error('You must drop a Pokemon to claim a free agent')
    }

    // Validate team budget
    const { data: team } = await supabase
      .from('teams')
      .select('budget_remaining, draft_id')
      .eq('id', teamId)
      .single()

    if (!team) throw new Error('Team not found')

    // Claims off or rosters locked: nothing else matters. The RPC checks both again.
    const settings = await this.getWaiverSettings(leagueId)
    this.assertClaimsOpen(settings)

    // Calculate refund from dropped Pokemon
    const { data: dropPick } = await supabase
      .from('picks')
      .select('cost, pokemon_id')
      .eq('id', dropPickId)
      .single()

    if (!dropPick) throw new Error('Drop pick not found')
    if (!canDrop({ pokemonId: dropPick.pokemon_id }, pokemonId)) throw new Error(OWN_DROP)

    const { data: draft, error: draftError } = await supabase.from('drafts').select('settings, custom_format_id').eq('id', team.draft_id).maybeSingle()
    if (draftError || !draft) throw new Error('Could not load the draft for this league. Try again.')
    // `shownCost` only words the points check below in a custom pool. The database never charges what it is sent.
    const pokemonCost = await this.claimPrice(team.draft_id, draft.custom_format_id, pokemonId) ?? shownCost
    const dropRefund = dropPick.cost || 0
    const netCost = pokemonCost - dropRefund

    // Tiered drafts have no points: the RPC checks the tier's slots instead.
    if (rosterRules(draft.settings).usesBudget && netCost > 0 && (team.budget_remaining || 0) < netCost) {
      throw new Error(`Insufficient budget. Need ${netCost} pts extra (${pokemonCost} claim - ${dropRefund} refund), have ${team.budget_remaining || 0} pts`)
    }

    // Advisory pre-checks for friendlier errors — the RPC re-checks all of
    // these atomically and is the actual gate.
    if (settings.waiverDeadline && Date.now() > new Date(settings.waiverDeadline).getTime()) {
      throw new Error('The free agency deadline has passed')
    }
    if (!settings.allowInSeasonWaivers) {
      // Pre-season window: locked once any match has been played
      const firstGamePlayed = await this.hasFirstGameBeenPlayed(leagueId)
      if (firstGamePlayed) {
        throw new Error('Free agent claims are locked once the first match has been played')
      }
    }
    const maxClaims = settings.freeAgentPicksAllowed ?? settings.maxWaiverClaimsPerSeason ?? 3
    const existingClaims = await this.getTeamClaimsThisSeason(teamId, leagueId)
    if (existingClaims >= maxClaims) {
      throw new Error(`Free agent pick limit reached (${maxClaims} allowed before first game)`)
    }

    // Atomic server-side claim: verifies team ownership, drop-pick ownership,
    // budget, claim limits, and swaps the roster + budget in one transaction.
    // (The old client-side flow was FK-blocked on the pick delete and
    // permission-denied on the budget update, both silently.)
    const { data: claimId, error } = await supabase.rpc('process_waiver_claim' as never, {
      p_league_id: leagueId,
      p_team_id: teamId,
      p_pokemon_id: pokemonId,
      p_pokemon_name: pokemonName,
      p_pokemon_cost: pokemonCost,
      p_drop_pick_id: dropPickId,
    } as never)

    if (error) throw new Error(`Failed to submit claim: ${error?.message || 'Unknown error'}`)
    notifyDiscord('waiver', claimId as unknown as string)

    this.broadcastRosterChange(leagueId)
    const { data: rawClaim } = await supabase
      .from('waiver_claims')
      .select('id, league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, status, waiver_priority, claimed_at, processed_at, notes, created_at')
      .eq('id', claimId as unknown as string)
      .single()

    if (!rawClaim) throw new Error('Claim processed but could not be reloaded')
    return this.mapClaim(rawClaim as WaiverClaimRow)
  }

  /**
   * Queue a claim for the weekly run. A plain insert (RLS: own team, status pending); the run checks every rule.
   */
  static async queueClaim(
    leagueId: string,
    teamId: string,
    pokemon: { id: string; name: string; cost: number },
    drop: { pickId: string; pokemonId: string; name: string }
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase not available')
    this.assertClaimsOpen(await this.getWaiverSettings(leagueId))
    if (!canDrop(drop, pokemon.id)) throw new Error(OWN_DROP)
    const { data: waiting, error: readError } = await supabase
      .from('waiver_claims')
      .select('claimed_pokemon_id')
      .eq('league_id', leagueId)
      .eq('team_id', teamId)
      .eq('status', 'pending')
    if (readError) throw new Error(`Failed to load your claims: ${readError.message}`)
    if (waiting.some(c => c.claimed_pokemon_id === pokemon.id)) throw new Error('You already have a claim on this Pokémon')
    if (waiting.length >= MAX_PENDING_CLAIMS) throw new Error(`You can have ${MAX_PENDING_CLAIMS} claims waiting. Cancel one first.`)
    // A claim the weekly run could never price must not be queued.
    const draft = await this.leagueDraft(leagueId)
    const price = await this.claimPrice(draft.id, draft.customFormatId, pokemon.id) ?? pokemon.cost

    const { error } = await supabase.from('waiver_claims').insert({
      league_id: leagueId,
      team_id: teamId,
      claimed_pokemon_id: pokemon.id,
      claimed_pokemon_name: pokemon.name,
      dropped_pick_id: drop.pickId,
      status: 'pending',
      notes: claimNote(drop.name, price),
    })
    if (error) throw new Error(`Failed to queue claim: ${error.message}`)
  }

  private static async leagueDraft(leagueId: string): Promise<{ id: string; customFormatId: string | null }> {
    if (!supabase) throw new Error('Supabase not available')
    const { data: league } = await supabase.from('leagues').select('draft_id').eq('id', leagueId).maybeSingle()
    const { data: draft } = league
      ? await supabase.from('drafts').select('id, custom_format_id').eq('id', league.draft_id).maybeSingle()
      : { data: null }
    if (!draft) throw new Error('Could not load the draft for this league. Try again.')
    return { id: draft.id, customFormatId: draft.custom_format_id }
  }

  private static assertClaimsOpen(settings: { enableWaivers: boolean; rosterLocked: boolean }): void {
    if (!settings.enableWaivers) throw new Error('Free agent claims are off in this league')
    if (settings.rosterLocked) throw new Error('Rosters are currently locked by the commissioner')
  }

  /** Team ids in the order the weekly run takes their claims. */
  static async getClaimOrder(leagueId: string): Promise<string[]> {
    if (!supabase) throw new Error('Supabase not available')
    const { data, error } = await supabase.rpc('waiver_priority_order', { p_league_id: leagueId })
    if (error) throw new Error(`Failed to load the waiver order: ${error.message}`)
    return [...(data ?? [])].sort((a, b) => a.priority - b.priority).map(r => r.team_id)
  }

  /** Withdraw a waiting claim. Zero rows deleted = the run already took it. */
  static async cancelClaim(claimId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase not available')
    const { data, error } = await supabase.from('waiver_claims').delete().eq('id', claimId).eq('status', 'pending').select('id')
    if (error) throw new Error(`Failed to cancel claim: ${error.message}`)
    if (!data.length) throw new Error('This claim was already processed')
  }

  /** Commissioner: process every waiting claim now. Returns how many went through. */
  static async runClaims(leagueId: string): Promise<number> {
    if (!supabase) throw new Error('Supabase not available')
    // Claims queued before the draft had prices need them now. Without any, the run would reject them all.
    const draft = await this.leagueDraft(leagueId)
    if (!draft.customFormatId) {
      const found = await this.getDraftPrices(draft.id)
      if ('unavailable' in found) throw new Error(`Waivers cannot run: ${found.unavailable}.`)
    }
    const { data, error } = await supabase.rpc('run_waiver_claims', { p_league_id: leagueId })
    if (isMissingRpc(error)) throw new Error('Weekly waivers need a database update first. Claims stay queued.')
    if (error) throw new Error(friendlyError(new Error(error.message), 'Could not run waivers'))
    const done = data ?? []
    for (const id of done) notifyDiscord('waiver', id)
    this.broadcastRosterChange(leagueId)
    return done.length
  }

  /** Whether veto windows and weekly waivers are installed (migration 066). Throws when that cannot be checked. */
  static async movesReady(): Promise<boolean> {
    if (!supabase) throw new Error('Supabase not available')
    const { data, error } = await supabase.rpc('league_moves_ready')
    if (isMissingRpc(error)) return false
    if (error) throw new Error(error.message)
    return data === true
  }

  /**
   * Get waiver transaction history for a league
   */
  static async getWaiverHistory(leagueId: string): Promise<WaiverClaim[]> {
    if (!supabase) throw new Error('Supabase not available')

    const { data, error } = await supabase
      .from('waiver_claims')
      .select('id, league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, dropped_pick_id, status, waiver_priority, claimed_at, processed_at, notes, created_at')
      .eq('league_id', leagueId)
      .order('created_at', { ascending: false })

    if (error) throw new Error(`Failed to get waiver history: ${error?.message || 'Unknown error'}`)

    return ((data || []) as WaiverClaimRow[]).map(this.mapClaim)
  }

  /**
   * Count claims a team has made this season
   */
  static async getTeamClaimsThisSeason(teamId: string, leagueId: string): Promise<number> {
    if (!supabase) throw new Error('Supabase not available')

    const { count, error } = await supabase
      .from('waiver_claims')
      .select('id', { count: 'exact', head: true })
      .eq('league_id', leagueId)
      .eq('team_id', teamId)
      // 'pending' excluded: a claim that failed mid-processing must not burn a slot
      .in('status', ['completed', 'approved'])

    if (error) throw new Error(`Failed to count claims: ${error?.message || 'Unknown error'}`)

    return (count as number) || 0
  }

  /**
   * Get team's picks (for drop selection)
   */
  static async getTeamPicks(teamId: string): Promise<Pick[]> {
    if (!supabase) throw new Error('Supabase not available')

    const { data, error } = await supabase
      .from('picks')
      .select('id, draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round, created_at')
      .eq('team_id', teamId)
      .order('pick_order', { ascending: true })

    if (error) throw new Error(`Failed to get team picks: ${error?.message || 'Unknown error'}`)

    return (data || []).map(p => ({
      id: p.id,
      draftId: p.draft_id,
      teamId: p.team_id,
      pokemonId: p.pokemon_id,
      pokemonName: p.pokemon_name,
      cost: p.cost || 0,
      tierName: p.tier_name,
      pickOrder: p.pick_order || 0,
      round: p.round || 1,
      createdAt: p.created_at,
    }))
  }

  /**
   * Get waiver settings from league
   */
  /**
   * Check if any match in this league has been played (completed or in_progress)
   */
  static async hasFirstGameBeenPlayed(leagueId: string): Promise<boolean> {
    if (!supabase) throw new Error('Supabase not available')

    const { count, error } = await supabase
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('league_id', leagueId)
      .in('status', ['completed', 'in_progress'])

    if (error) throw new Error(`Failed to check match status: ${error?.message || 'Unknown error'}`)
    return (count ?? 0) > 0
  }

  static async getWaiverSettings(leagueId: string): Promise<{
    enableWaivers: boolean
    maxWaiverClaimsPerSeason: number
    freeAgentPicksAllowed: number | undefined
    waiverPriority: 'fcfs' | 'inverse_standings'
    allowInSeasonWaivers: boolean
    waiverDeadline: string | null
    rosterLocked: boolean
    run: WaiverRun
  }> {
    if (!supabase) throw new Error('Supabase not available')

    const { data, error } = await supabase
      .from('leagues')
      .select('settings')
      .eq('id', leagueId)
      .single()
    if (error) throw new Error(`Failed to load the league's claim settings: ${error.message}`)

    const settings = (data?.settings || {}) as Record<string, unknown>

    return {
      enableWaivers: (settings.enableWaivers as boolean) ?? true,
      maxWaiverClaimsPerSeason: (settings.maxWaiverClaimsPerSeason as number) ?? 3,
      freeAgentPicksAllowed: settings.freeAgentPicksAllowed as number | undefined,
      waiverPriority: (settings.waiverPriority as 'fcfs' | 'inverse_standings') ?? 'fcfs',
      allowInSeasonWaivers: (settings.allowInSeasonWaivers as boolean) ?? false,
      waiverDeadline: (settings.waiverDeadline as string) || null,
      rosterLocked: (settings.rosterLocked as boolean) ?? false,
      run: readWaiverRun(settings),
    }
  }

  /** A nudge for open pages: the league hub listens on the first topic, the trades page on the second. */
  private static broadcastRosterChange(leagueId: string): void {
    for (const topic of ['league-roster-invalidate', 'league-trades']) {
      void broadcastLeagueUpdate(`${topic}:${leagueId}`, { event: 'waiver_completed' }).catch(() => {})
    }
  }

  private static mapClaim(row: WaiverClaimRow): WaiverClaim {
    return {
      id: row.id,
      leagueId: row.league_id,
      teamId: row.team_id,
      claimedPokemonId: row.claimed_pokemon_id,
      claimedPokemonName: row.claimed_pokemon_name,
      droppedPickId: row.dropped_pick_id,
      status: row.status as WaiverClaim['status'],
      waiverPriority: row.waiver_priority,
      claimedAt: row.claimed_at,
      processedAt: row.processed_at,
      notes: row.notes,
      createdAt: row.created_at,
    }
  }
}

