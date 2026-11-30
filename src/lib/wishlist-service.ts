import { supabase } from '@/lib/supabase'
import { WishlistItem, Pokemon } from '@/types'
import type { WishlistItemRow } from '@/types/supabase-helpers'
import { createLogger } from '@/lib/logger'

const log = createLogger('WishlistService')

const mapRow = (row: WishlistItemRow): WishlistItem => ({
  id: row.id,
  draftId: row.draft_id,
  participantId: row.participant_id,
  pokemonId: row.pokemon_id,
  pokemonName: row.pokemon_name,
  priority: row.priority,
  isAvailable: row.is_available,
  cost: row.cost,
  createdAt: row.created_at,
  updatedAt: row.updated_at
})

export class WishlistService {
  /**
   * Helper method to resolve draft ID from room code if needed
   */
  private static async resolveDraftId(draftId: string): Promise<string> {
    if (!supabase) {
      throw new Error('Supabase not configured')
    }

    // If it looks like a UUID (contains hyphens), return as-is
    if (draftId.includes('-')) {
      return draftId
    }

    // Otherwise, look up the UUID by room code
    const { data: draftData, error: draftError } = await supabase
      .from('drafts')
      .select('id')
      .eq('room_code', draftId)
      .single()

    if (draftError) {
      throw new Error(`Draft lookup error: ${draftError.message}`)
    }

    if (!draftData) {
      throw new Error('Draft not found')
    }

    return draftData.id
  }

  /**
   * Add a Pokemon to a participant's wishlist
   */
  static async addToWishlist(
    draftId: string,
    participantId: string,
    pokemon: Pokemon
  ): Promise<WishlistItem | null> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return null
    }

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      // One read gives both the de-dupe check and the next priority. Entry ids
      // are form-aware (Mega Charizard Y = PokeAPI id > 10000, Charizard = 6),
      // so a species and its forms can all be queued, each only once.
      const { data: existingItems } = await supabase
        .from('wishlist_items')
        .select('id, draft_id, participant_id, pokemon_id, pokemon_name, priority, is_available, cost, created_at, updated_at')
        .eq('draft_id', actualDraftId)
        .eq('participant_id', participantId)
        .order('priority', { ascending: false })

      const existing = (existingItems ?? []) as WishlistItemRow[]
      const duplicate = existing.find(row => row.pokemon_id === pokemon.id)
      if (duplicate) return mapRow(duplicate)

      const nextPriority = existing.length > 0 ? (existing[0].priority ?? 0) + 1 : 1

      const newItem = {
        draft_id: actualDraftId,
        participant_id: participantId,
        pokemon_id: pokemon.id,
        pokemon_name: pokemon.name,
        priority: nextPriority,
        is_available: true,
        cost: pokemon.cost
      }

      const { data, error } = await supabase
        .from('wishlist_items')
        .insert(newItem)
        .select()
        .single()

      if (error) {
        log.error('Error adding to wishlist:', error)
        return null
      }

      return mapRow(data)
    } catch (error) {
      log.error('Error adding to wishlist:', error)
      return null
    }
  }

  /**
   * Remove a Pokemon from a participant's wishlist
   */
  static async removeFromWishlist(
    draftId: string,
    participantId: string,
    pokemonId: string
  ): Promise<boolean> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return false
    }

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      const { error } = await supabase
        .from('wishlist_items')
        .delete()
        .eq('draft_id', actualDraftId)
        .eq('participant_id', participantId)
        .eq('pokemon_id', pokemonId)

      if (error) {
        log.error('Error removing from wishlist:', error)
        return false
      }

      // No gap-closing renumber: only relative order matters, and an upsert of
      // the remaining rows could re-insert a row a concurrent delete removed.
      return true
    } catch (error) {
      log.error('Error removing from wishlist:', error)
      return false
    }
  }

  /**
   * Remove several entries in one delete (e.g. "Clear drafted"), so parallel
   * single deletes cannot race each other.
   */
  static async removeManyFromWishlist(
    draftId: string,
    participantId: string,
    pokemonIds: string[]
  ): Promise<boolean> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return false
    }
    if (pokemonIds.length === 0) return true

    try {
      const actualDraftId = await this.resolveDraftId(draftId)
      const { error } = await supabase
        .from('wishlist_items')
        .delete()
        .eq('draft_id', actualDraftId)
        .eq('participant_id', participantId)
        .in('pokemon_id', pokemonIds)

      if (error) {
        log.error('Error removing wishlist items:', error)
        return false
      }
      return true
    } catch (error) {
      log.error('Error removing wishlist items:', error)
      return false
    }
  }

  /**
   * Reorder a participant's wishlist items
   */
  static async updateWishlistOrder(
    draftId: string,
    participantId: string,
    reorderedItems: WishlistItem[]
  ): Promise<boolean> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return false
    }

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      // Update each item with its new priority (upsert requires all non-optional fields)
      // Optimistic rows (id "optimistic-…") are not in the table yet; their
      // priority is set when the insert lands. Gaps are fine: only order matters.
      const updates = reorderedItems.map((item, index) => ({
        id: item.id,
        draft_id: actualDraftId,
        participant_id: participantId,
        pokemon_id: item.pokemonId,
        pokemon_name: item.pokemonName,
        cost: item.cost,
        priority: index + 1,
        updated_at: new Date().toISOString()
      })).filter(row => !row.id.startsWith('optimistic-'))

      if (updates.length === 0) return true

      const { error } = await supabase
        .from('wishlist_items')
        .upsert(updates, { onConflict: 'id' })

      if (error) {
        log.error('Error updating wishlist order:', error)
        return false
      }

      return true
    } catch (error) {
      log.error('Error updating wishlist order:', error)
      return false
    }
  }

  /**
   * Get a participant's wishlist
   */
  static async getWishlist(
    draftId: string,
    participantId: string
  ): Promise<WishlistItem[]> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return []
    }

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      const { data, error } = await supabase
        .from('wishlist_items')
        .select('id, draft_id, participant_id, pokemon_id, pokemon_name, priority, is_available, cost, created_at, updated_at')
        .eq('draft_id', actualDraftId)
        .eq('participant_id', participantId)
        .order('priority', { ascending: true })

      if (error) {
        log.error('Error getting wishlist:', error)
        return []
      }

      return data.map((item: WishlistItemRow) => ({
        id: item.id,
        draftId: item.draft_id,
        participantId: item.participant_id,
        pokemonId: item.pokemon_id,
        pokemonName: item.pokemon_name,
        priority: item.priority,
        isAvailable: item.is_available,
        cost: item.cost,
        createdAt: item.created_at,
        updatedAt: item.updated_at
      }))
    } catch (error) {
      log.error('Error getting wishlist:', error)
      return []
    }
  }

  /**
   * Mark Pokemon as unavailable when they are drafted
   */
  static async markPokemonDrafted(
    draftId: string,
    pokemonId: string
  ): Promise<boolean> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return false
    }

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      const updateData = {
        is_available: false,
        updated_at: new Date().toISOString()
      }

      const { error } = await supabase
        .from('wishlist_items')
        .update(updateData)
        .eq('draft_id', actualDraftId)
        .eq('pokemon_id', pokemonId)

      if (error) {
        log.error('Error marking Pokemon as drafted:', error)
        return false
      }

      return true
    } catch (error) {
      log.error('Error marking Pokemon as drafted:', error)
      return false
    }
  }

  /**
   * Get the next available Pokemon for auto-pick
   */
  static async getNextAutoPickPokemon(
    draftId: string,
    participantId: string
  ): Promise<WishlistItem | null> {
    if (!supabase) {
      log.warn('Supabase not configured')
      return null
    }

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      const { data, error } = await supabase
        .from('wishlist_items')
        .select('id, draft_id, participant_id, pokemon_id, pokemon_name, priority, is_available, cost, created_at, updated_at')
        .eq('draft_id', actualDraftId)
        .eq('participant_id', participantId)
        .eq('is_available', true)
        .order('priority', { ascending: true })
        .limit(1)
        .single()

      if (error && error.code !== 'PGRST116') { // PGRST116 = no rows returned
        log.error('Error getting next auto-pick Pokemon:', error)
        return null
      }

      if (!data) return null

      return {
        id: data.id,
        draftId: data.draft_id,
        participantId: data.participant_id,
        pokemonId: data.pokemon_id,
        pokemonName: data.pokemon_name,
        priority: data.priority,
        isAvailable: data.is_available,
        cost: data.cost,
        createdAt: data.created_at,
        updatedAt: data.updated_at
      }
    } catch (error) {
      log.error('Error getting next auto-pick Pokemon:', error)
      return null
    }
  }

  /**
   * Subscribe to wishlist changes for real-time updates
   */
  static subscribeToWishlistChanges(
    draftId: string,
    callback: (items: WishlistItem[]) => void
  ) {
    if (!supabase) {
      log.warn('Supabase not configured')
      return null
    }

    return supabase
      // private: true — gated by realtime.messages RLS (migration 029):
      // only participants of this draft can subscribe.
      .channel(`wishlist_${draftId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'wishlist_items',
          filter: `draft_id=eq.${draftId}`
        },
        () => {
          // Refetch all wishlist items for this draft
          this.getAllWishlistItems(draftId).then(callback).catch((error) => {
            log.error('Error in wishlist subscription callback:', error)
          })
        }
      )
      .subscribe()
  }

  /**
   * Get all wishlist items for a draft (for real-time updates)
   */
  private static async getAllWishlistItems(draftId: string): Promise<WishlistItem[]> {
    if (!supabase) return []

    try {
      // Resolve draft ID from room code if needed
      const actualDraftId = await this.resolveDraftId(draftId)

      const { data, error } = await supabase
        .from('wishlist_items')
        .select('id, draft_id, participant_id, pokemon_id, pokemon_name, priority, is_available, cost, created_at, updated_at')
        .eq('draft_id', actualDraftId)
        .order('priority', { ascending: true })

      if (error) {
        log.error('Error getting all wishlist items:', error)
        return []
      }

      return (data || []).map((item: WishlistItemRow) => ({
        id: item.id,
        draftId: item.draft_id,
        participantId: item.participant_id,
        pokemonId: item.pokemon_id,
        pokemonName: item.pokemon_name,
        priority: item.priority,
        isAvailable: item.is_available,
        cost: item.cost,
        createdAt: item.created_at,
        updatedAt: item.updated_at
      }))
    } catch (error) {
      log.error('Error getting all wishlist items:', error)
      return []
    }
  }
}
