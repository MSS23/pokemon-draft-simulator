import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { CLERK_SUPABASE_JWT_TEMPLATE } from './clerk-supabase-template'
import { createRealtimeTokenRefresher } from './realtime-token-refresh'
import type { DraftSettings, LeagueSettings, SpectatorEventMetadata } from '@/types/supabase-helpers'
import { createLogger } from '@/lib/logger'

const log = createLogger('Supabase')

// Augment Window interface for Supabase instance tracking
declare global {
  interface Window {
    __supabaseInstance?: SupabaseClient<Database>
  }
}

const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim()
const supabaseAnonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim()

// Validate configuration - warn but don't throw at module scope
// (throwing crashes Next.js static page generation during build)
const supabaseConfigured = !!(supabaseUrl && supabaseAnonKey)
if (!supabaseConfigured) {
  const missingVars = []
  if (!supabaseUrl) missingVars.push('NEXT_PUBLIC_SUPABASE_URL')
  if (!supabaseAnonKey) missingVars.push('NEXT_PUBLIC_SUPABASE_ANON_KEY')

  // Only throw at runtime, not during build-time static generation
  if (typeof window !== 'undefined') {
    log.warn(`Missing required environment variables: ${missingVars.join(', ')}. Set these in your deployment environment.`)
  }
}

// Database types
export type Database = {
  public: {
    Tables: {
      private_game_notes: {
        Row: { user_id: string; notebook_key: string; version: number; book: object }
        Insert: { user_id: string; notebook_key: string; version: number; book: object }
        Update: { version: number; book: object }
        Relationships: []
      }
      /** Service role only (migration 060). Webhook URLs never reach the browser. */
      discord_settings: {
        Row: {
          draft_id: string
          draft_webhook_url: string | null
          league_webhook_url: string | null
          coach_discord_ids: Record<string, string>
          quiet_hours: { start: string; end: string; timeZone: string } | null
          events: Record<string, boolean>
          last_pick_posted: number
          last_turn_posted: number
          posted_keys: string[]
          failure_count: number
          last_status: string | null
          last_error: string | null
          last_sent_at: string | null
          updated_at: string
        }
        Insert: {
          draft_id: string
          draft_webhook_url?: string | null
          league_webhook_url?: string | null
          coach_discord_ids?: Record<string, string>
          quiet_hours?: { start: string; end: string; timeZone: string } | null
          events?: Record<string, boolean>
          last_pick_posted?: number
          last_turn_posted?: number
          posted_keys?: string[]
          failure_count?: number
          last_status?: string | null
          last_error?: string | null
          last_sent_at?: string | null
          updated_at?: string
        }
        Update: {
          draft_webhook_url?: string | null
          league_webhook_url?: string | null
          coach_discord_ids?: Record<string, string>
          quiet_hours?: { start: string; end: string; timeZone: string } | null
          events?: Record<string, boolean>
          last_pick_posted?: number
          last_turn_posted?: number
          posted_keys?: string[]
          failure_count?: number
          last_status?: string | null
          last_error?: string | null
          last_sent_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      draft_passwords: {
        Row: {
          draft_id: string
          password: string
          created_at: string
        }
        Insert: {
          draft_id: string
          password: string
          created_at?: string
        }
        Update: {
          draft_id?: string
          password?: string
          created_at?: string
        }
        Relationships: []
      }
      drafts: {
        Row: {
          id: string
          created_at: string
          updated_at: string
          name: string
          host_id: string
          format: 'snake' | 'auction'
          ruleset: string
          budget_per_team: number
          max_teams: number
          status: 'setup' | 'active' | 'completed' | 'paused'
          current_turn: number | null
          current_round: number
          turn_started_at: string | null
          settings: DraftSettings | null
          room_code: string | null
          is_public: boolean
          spectator_count: number
          description: string | null
          tags: string[] | null
          has_password: boolean
          custom_format_id: string | null
          deleted_at: string | null
          deleted_by: string | null
        }
        Insert: {
          id?: string
          created_at?: string
          updated_at?: string
          name: string
          host_id: string
          format: 'snake' | 'auction'
          ruleset?: string
          budget_per_team?: number
          max_teams?: number
          status?: 'setup' | 'active' | 'completed' | 'paused'
          current_turn?: number | null
          current_round?: number
          turn_started_at?: string | null
          settings?: DraftSettings | null
          room_code?: string | null
          is_public?: boolean
          spectator_count?: number
          description?: string | null
          tags?: string[] | null
          has_password?: boolean
          custom_format_id?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
        }
        Update: {
          id?: string
          created_at?: string
          updated_at?: string
          name?: string
          host_id?: string
          format?: 'snake' | 'auction'
          ruleset?: string
          budget_per_team?: number
          max_teams?: number
          status?: 'setup' | 'active' | 'completed' | 'paused'
          current_turn?: number | null
          current_round?: number
          turn_started_at?: string | null
          settings?: DraftSettings | null
          room_code?: string | null
          is_public?: boolean
          spectator_count?: number
          description?: string | null
          tags?: string[] | null
          has_password?: boolean
          custom_format_id?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
        }
        Relationships: []
      }
      teams: {
        Row: {
          id: string
          created_at: string
          draft_id: string
          name: string
          owner_id: string | null
          budget_remaining: number
          draft_order: number
          undos_remaining: number
          logo_url: string | null
          abbreviation: string | null
          coach_display_name: string | null
          discord_handle: string | null
          division_name: string | null
        }
        Insert: {
          id?: string
          created_at?: string
          draft_id: string
          name: string
          owner_id?: string | null
          budget_remaining?: number
          draft_order: number
          undos_remaining?: number
          logo_url?: string | null
          abbreviation?: string | null
          coach_display_name?: string | null
          discord_handle?: string | null
          division_name?: string | null
        }
        Update: {
          id?: string
          created_at?: string
          draft_id?: string
          name?: string
          owner_id?: string | null
          budget_remaining?: number
          draft_order?: number
          undos_remaining?: number
          logo_url?: string | null
          abbreviation?: string | null
          coach_display_name?: string | null
          discord_handle?: string | null
          division_name?: string | null
        }
        Relationships: []
      }
      picks: {
        Row: {
          id: string
          created_at: string
          draft_id: string
          team_id: string
          pokemon_id: string
          pokemon_name: string
          cost: number
          tier_name: string | null
          pick_order: number
          round: number
        }
        Insert: {
          id?: string
          created_at?: string
          draft_id: string
          team_id: string
          pokemon_id: string
          pokemon_name: string
          cost: number
          tier_name?: string | null
          pick_order: number
          round: number
        }
        Update: {
          id?: string
          created_at?: string
          draft_id?: string
          team_id?: string
          pokemon_id?: string
          pokemon_name?: string
          cost?: number
          tier_name?: string | null
          pick_order?: number
          round?: number
        }
        Relationships: []
      }
      participants: {
        Row: {
          id: string
          created_at: string
          draft_id: string
          user_id: string | null
          display_name: string
          team_id: string | null
          is_host: boolean
          is_admin: boolean
          last_seen: string
        }
        Insert: {
          id?: string
          created_at?: string
          draft_id: string
          user_id?: string | null
          display_name: string
          team_id?: string | null
          is_host?: boolean
          is_admin?: boolean
          last_seen?: string
        }
        Update: {
          id?: string
          created_at?: string
          draft_id?: string
          user_id?: string | null
          display_name?: string
          team_id?: string | null
          is_host?: boolean
          is_admin?: boolean
          last_seen?: string
        }
        Relationships: []
      }
      pokemon_tiers: {
        Row: {
          id: string
          created_at: string
          draft_id: string
          pokemon_id: string
          pokemon_name: string
          cost: number
          is_legal: boolean
        }
        Insert: {
          id?: string
          created_at?: string
          draft_id: string
          pokemon_id: string
          pokemon_name: string
          cost: number
          is_legal?: boolean
        }
        Update: {
          id?: string
          created_at?: string
          draft_id?: string
          pokemon_id?: string
          pokemon_name?: string
          cost?: number
          is_legal?: boolean
        }
        Relationships: []
      }
      auctions: {
        Row: {
          id: string
          created_at: string
          draft_id: string
          pokemon_id: string
          pokemon_name: string
          nominated_by: string
          current_bid: number
          starting_bid: number | null
          current_bidder: string | null
          auction_end: string
          status: 'active' | 'completed' | 'cancelled'
        }
        Insert: {
          id?: string
          created_at?: string
          draft_id: string
          pokemon_id: string
          pokemon_name: string
          nominated_by: string
          current_bid?: number
          starting_bid?: number | null
          current_bidder?: string | null
          auction_end: string
          status?: 'active' | 'completed' | 'cancelled'
        }
        Update: {
          id?: string
          created_at?: string
          draft_id?: string
          pokemon_id?: string
          pokemon_name?: string
          nominated_by?: string
          current_bid?: number
          starting_bid?: number | null
          current_bidder?: string | null
          auction_end?: string
          status?: 'active' | 'completed' | 'cancelled'
        }
        Relationships: []
      }
      bid_history: {
        Row: {
          id: string
          created_at: string
          auction_id: string
          draft_id: string
          team_id: string
          team_name: string
          bid_amount: number
        }
        Insert: {
          id?: string
          created_at?: string
          auction_id: string
          draft_id: string
          team_id: string
          team_name: string
          bid_amount: number
        }
        Update: {
          id?: string
          created_at?: string
          auction_id?: string
          draft_id?: string
          team_id?: string
          team_name?: string
          bid_amount?: number
        }
        Relationships: []
      }
      wishlist_items: {
        Row: {
          id: string
          created_at: string
          updated_at: string
          draft_id: string
          participant_id: string
          pokemon_id: string
          pokemon_name: string
          priority: number
          is_available: boolean
          cost: number
        }
        Insert: {
          id?: string
          created_at?: string
          updated_at?: string
          draft_id: string
          participant_id: string
          pokemon_id: string
          pokemon_name: string
          priority: number
          is_available?: boolean
          cost: number
        }
        Update: {
          id?: string
          created_at?: string
          updated_at?: string
          draft_id?: string
          participant_id?: string
          pokemon_id?: string
          pokemon_name?: string
          priority?: number
          is_available?: boolean
          cost?: number
        }
        Relationships: []
      }
      spectator_events: {
        Row: {
          id: string
          draft_id: string
          event_type: string
          spectator_id: string | null
          metadata: SpectatorEventMetadata
          created_at: string
        }
        Insert: {
          id?: string
          draft_id: string
          event_type: string
          spectator_id?: string | null
          metadata?: SpectatorEventMetadata
          created_at?: string
        }
        Update: {
          id?: string
          draft_id?: string
          event_type?: string
          spectator_id?: string | null
          metadata?: SpectatorEventMetadata
          created_at?: string
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          id: string
          draft_id: string
          sender_id: string
          sender_name: string
          message: string
          message_type: string | null
          reactions: Record<string, unknown> | null
          mentions: string[] | null
          is_pinned: boolean | null
          created_at: string | null
          updated_at: string | null
        }
        Insert: {
          id?: string
          draft_id: string
          sender_id: string
          sender_name: string
          message: string
          message_type?: string | null
          reactions?: Record<string, unknown> | null
          mentions?: string[] | null
          is_pinned?: boolean | null
          created_at?: string | null
          updated_at?: string | null
        }
        Update: {
          id?: string
          draft_id?: string
          sender_id?: string
          sender_name?: string
          message?: string
          message_type?: string | null
          reactions?: Record<string, unknown> | null
          mentions?: string[] | null
          is_pinned?: boolean | null
          created_at?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      custom_formats: {
        Row: {
          id: string
          created_at: string
          updated_at: string
          name: string
          description: string | null
          pokemon_pricing: Record<string, number>
          total_pokemon: number
          min_cost: number
          max_cost: number
          avg_cost: number
          created_by_user_id: string | null
          created_by_display_name: string
          is_public: boolean
          times_used: number
          last_used_at: string | null
          deleted_at: string | null
        }
        Insert: {
          id?: string
          created_at?: string
          updated_at?: string
          name: string
          description?: string | null
          pokemon_pricing: Record<string, number>
          total_pokemon?: number
          min_cost?: number
          max_cost?: number
          avg_cost?: number
          created_by_user_id?: string | null
          created_by_display_name: string
          is_public?: boolean
          times_used?: number
          last_used_at?: string | null
          deleted_at?: string | null
        }
        Update: {
          id?: string
          created_at?: string
          updated_at?: string
          name?: string
          description?: string | null
          pokemon_pricing?: Record<string, number>
          total_pokemon?: number
          min_cost?: number
          max_cost?: number
          avg_cost?: number
          created_by_user_id?: string | null
          created_by_display_name?: string
          is_public?: boolean
          times_used?: number
          last_used_at?: string | null
          deleted_at?: string | null
        }
        Relationships: []
      }
      user_profiles: {
        Row: {
          id: string
          user_id: string
          is_admin: boolean | null
          created_at: string
          updated_at: string
          email: string | null
          display_name: string | null
          avatar_url: string | null
          username: string | null
          bio: string | null
          twitter_profile: string | null
          twitch_channel: string | null
          is_verified: boolean
          total_drafts_created: number
          total_drafts_participated: number
          favorite_pokemon: string | null
          nationality: string | null
          stats: Record<string, unknown> | null
          preferences: Record<string, unknown> | null
        }
        Insert: {
          id?: string
          user_id: string
          created_at?: string
          updated_at?: string
          email?: string | null
          display_name?: string | null
          avatar_url?: string | null
          username?: string | null
          bio?: string | null
          twitter_profile?: string | null
          twitch_channel?: string | null
          is_verified?: boolean
          total_drafts_created?: number
          total_drafts_participated?: number
          favorite_pokemon?: string | null
          nationality?: string | null
          stats?: Record<string, unknown> | null
          preferences?: Record<string, unknown> | null
        }
        Update: {
          id?: string
          user_id?: string
          created_at?: string
          updated_at?: string
          email?: string | null
          display_name?: string | null
          avatar_url?: string | null
          username?: string | null
          bio?: string | null
          twitter_profile?: string | null
          twitch_channel?: string | null
          is_verified?: boolean
          total_drafts_created?: number
          total_drafts_participated?: number
          favorite_pokemon?: string | null
          nationality?: string | null
          stats?: Record<string, unknown> | null
          preferences?: Record<string, unknown> | null
        }
        Relationships: []
      }
      waiver_claims: {
        Row: {
          id: string
          league_id: string
          team_id: string
          claimed_pokemon_id: string
          claimed_pokemon_name: string
          dropped_pick_id: string | null
          status: 'pending' | 'approved' | 'completed' | 'rejected' | 'cancelled'
          waiver_priority: number | null
          claimed_at: string
          processed_at: string | null
          notes: string | null
          created_at: string
        }
        Insert: {
          id?: string
          league_id: string
          team_id: string
          claimed_pokemon_id: string
          claimed_pokemon_name: string
          dropped_pick_id?: string | null
          status?: 'pending' | 'approved' | 'completed' | 'rejected' | 'cancelled'
          waiver_priority?: number | null
          claimed_at?: string
          processed_at?: string | null
          notes?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          league_id?: string
          team_id?: string
          claimed_pokemon_id?: string
          claimed_pokemon_name?: string
          dropped_pick_id?: string | null
          status?: 'pending' | 'approved' | 'completed' | 'rejected' | 'cancelled'
          waiver_priority?: number | null
          claimed_at?: string
          processed_at?: string | null
          notes?: string | null
          created_at?: string
        }
        Relationships: []
      }
      draft_actions: {
        Row: {
          id: string
          draft_id: string
          team_id: string | null
          action_type: 'pick' | 'bid' | 'auction_win' | 'undo'
          action_data: Record<string, unknown>
          performed_by: string
          can_undo: boolean
          created_at: string
        }
        Insert: {
          id?: string
          draft_id: string
          team_id?: string | null
          action_type: 'pick' | 'bid' | 'auction_win' | 'undo'
          action_data: Record<string, unknown>
          performed_by: string
          can_undo?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          draft_id?: string
          team_id?: string | null
          action_type?: 'pick' | 'bid' | 'auction_win' | 'undo'
          action_data?: Record<string, unknown>
          performed_by?: string
          can_undo?: boolean
          created_at?: string
        }
        Relationships: []
      }
      draft_result_teams: {
        Row: {
          id: string
          draft_result_id: string
          team_id: string
          final_budget: number
          total_cost: number
          pick_count: number
          average_cost: number | null
          team_stats: Record<string, unknown> | null
          created_at: string
        }
        Insert: {
          id?: string
          draft_result_id: string
          team_id: string
          final_budget: number
          total_cost: number
          pick_count: number
          average_cost?: number | null
          team_stats?: Record<string, unknown> | null
          created_at?: string
        }
        Update: {
          id?: string
          draft_result_id?: string
          team_id?: string
          final_budget?: number
          total_cost?: number
          pick_count?: number
          average_cost?: number | null
          team_stats?: Record<string, unknown> | null
          created_at?: string
        }
        Relationships: []
      }
      wishlists: {
        Row: {
          id: string
          participant_id: string
          draft_id: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          participant_id: string
          draft_id: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          participant_id?: string
          draft_id?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      leagues: {
        Row: {
          id: string
          draft_id: string
          name: string
          league_type: 'single' | 'split_conference_a' | 'split_conference_b' | 'knockout'
          battle_type: 'wifi' | 'showdown'
          season_number: number
          status: 'scheduled' | 'active' | 'completed' | 'cancelled'
          start_date: string | null
          end_date: string | null
          current_week: number
          total_weeks: number
          settings: LeagueSettings
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          draft_id: string
          name: string
          league_type?: 'single' | 'split_conference_a' | 'split_conference_b' | 'knockout'
          battle_type?: 'wifi' | 'showdown'
          season_number?: number
          status?: 'scheduled' | 'active' | 'completed' | 'cancelled'
          start_date?: string | null
          end_date?: string | null
          current_week?: number
          total_weeks: number
          settings?: LeagueSettings
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          draft_id?: string
          name?: string
          league_type?: 'single' | 'split_conference_a' | 'split_conference_b' | 'knockout'
          battle_type?: 'wifi' | 'showdown'
          season_number?: number
          status?: 'scheduled' | 'active' | 'completed' | 'cancelled'
          start_date?: string | null
          end_date?: string | null
          current_week?: number
          total_weeks?: number
          settings?: LeagueSettings
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      league_teams: {
        Row: {
          id: string
          league_id: string
          team_id: string
          seed: number | null
          final_placement: number | null
          created_at: string
        }
        Insert: {
          id?: string
          league_id: string
          team_id: string
          seed?: number | null
          final_placement?: number | null
          created_at?: string
        }
        Update: {
          id?: string
          league_id?: string
          team_id?: string
          seed?: number | null
          final_placement?: number | null
          created_at?: string
        }
        Relationships: []
      }
      matches: {
        Row: {
          id: string
          league_id: string
          week_number: number
          match_number: number
          home_team_id: string
          away_team_id: string
          scheduled_date: string | null
          status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
          home_score: number
          away_score: number
          winner_team_id: string | null
          battle_format: string
          youtube_url: string | null
          notes: string | null
          created_at: string
          updated_at: string
          completed_at: string | null
        }
        Insert: {
          id?: string
          league_id: string
          week_number: number
          match_number: number
          home_team_id: string
          away_team_id: string
          scheduled_date?: string | null
          status?: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
          home_score?: number
          away_score?: number
          winner_team_id?: string | null
          battle_format: string
          youtube_url?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          completed_at?: string | null
        }
        Update: {
          id?: string
          league_id?: string
          week_number?: number
          match_number?: number
          home_team_id?: string
          away_team_id?: string
          scheduled_date?: string | null
          status?: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
          home_score?: number
          away_score?: number
          winner_team_id?: string | null
          battle_format?: string
          youtube_url?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          completed_at?: string | null
        }
        Relationships: []
      }
      standings: {
        Row: {
          id: string
          league_id: string
          team_id: string
          wins: number
          losses: number
          draws: number
          points_for: number
          points_against: number
          point_differential: number
          rank: number | null
          current_streak: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          league_id: string
          team_id: string
          wins?: number
          losses?: number
          draws?: number
          points_for?: number
          points_against?: number
          point_differential?: number
          rank?: number | null
          current_streak?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          league_id?: string
          team_id?: string
          wins?: number
          losses?: number
          draws?: number
          points_for?: number
          points_against?: number
          point_differential?: number
          rank?: number | null
          current_streak?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      match_games: {
        Row: {
          id: string
          match_id: string
          game_number: number
          winner_team_id: string | null
          home_team_score: number
          away_team_score: number
          duration_seconds: number | null
          notes: string | null
          created_at: string
          completed_at: string | null
        }
        Insert: {
          id?: string
          match_id: string
          game_number: number
          winner_team_id?: string | null
          home_team_score?: number
          away_team_score?: number
          duration_seconds?: number | null
          notes?: string | null
          created_at?: string
          completed_at?: string | null
        }
        Update: {
          id?: string
          match_id?: string
          game_number?: number
          winner_team_id?: string | null
          home_team_score?: number
          away_team_score?: number
          duration_seconds?: number | null
          notes?: string | null
          created_at?: string
          completed_at?: string | null
        }
        Relationships: []
      }
      trades: {
        Row: {
          id: string
          league_id: string
          week_number: number
          team_a_id: string
          team_b_id: string
          team_a_gives: string[]
          team_b_gives: string[]
          status: 'proposed' | 'accepted' | 'rejected' | 'countered' | 'completed' | 'cancelled'
          proposed_by: string
          proposed_at: string
          responded_at: string | null
          responded_by: string | null
          counter_to_id: string | null
          completed_at: string | null
          notes: string | null
          commissioner_approved: boolean | null
          commissioner_id: string | null
          commissioner_notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          league_id: string
          week_number: number
          team_a_id: string
          team_b_id: string
          team_a_gives: string[]
          team_b_gives: string[]
          status?: 'proposed' | 'accepted' | 'rejected' | 'countered' | 'completed' | 'cancelled'
          proposed_by: string
          proposed_at?: string
          responded_at?: string | null
          responded_by?: string | null
          counter_to_id?: string | null
          completed_at?: string | null
          notes?: string | null
          commissioner_approved?: boolean | null
          commissioner_id?: string | null
          commissioner_notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          league_id?: string
          week_number?: number
          team_a_id?: string
          team_b_id?: string
          team_a_gives?: string[]
          team_b_gives?: string[]
          status?: 'proposed' | 'accepted' | 'rejected' | 'countered' | 'completed' | 'cancelled'
          proposed_by?: string
          proposed_at?: string
          responded_at?: string | null
          responded_by?: string | null
          counter_to_id?: string | null
          completed_at?: string | null
          notes?: string | null
          commissioner_approved?: boolean | null
          commissioner_id?: string | null
          commissioner_notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      trade_approvals: {
        Row: {
          id: string
          trade_id: string
          approver_user_id: string
          approver_role: 'commissioner' | 'admin' | 'owner'
          approved: boolean
          comments: string | null
          created_at: string
        }
        Insert: {
          id?: string
          trade_id: string
          approver_user_id: string
          approver_role?: 'commissioner' | 'admin' | 'owner'
          approved: boolean
          comments?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          trade_id?: string
          approver_user_id?: string
          approver_role?: 'commissioner' | 'admin' | 'owner'
          approved?: boolean
          comments?: string | null
          created_at?: string
        }
        Relationships: []
      }
      dropped_picks: {
        Row: {
          id: string
          draft_id: string
          team_id: string
          pokemon_id: string
          pokemon_name: string
          cost: number
          dropped_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      auto_draft_opt_ins: {
        Row: {
          participant_id: string
          draft_id: string
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      match_pokemon_kos: {
        Row: {
          id: string
          match_id: string
          game_number: number
          pick_id: string | null
          pokemon_id: string
          ko_count: number
          is_death: boolean
          ko_details: Record<string, unknown> | null
          scorer_pick_id: string | null
          scorer_team_id: string | null
          turn_number: number | null
          dropped_pick_id?: string | null
          dropped_scorer_pick_id?: string | null
          recorded_by: string | null
          team_id?: string | null
          pokemon_name?: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          match_id: string
          game_number: number
          pick_id: string | null
          pokemon_id: string
          ko_count?: number
          is_death?: boolean
          ko_details?: Record<string, unknown> | null
          scorer_pick_id?: string | null
          scorer_team_id?: string | null
          turn_number?: number | null
          dropped_pick_id?: string | null
          dropped_scorer_pick_id?: string | null
          recorded_by?: string | null
          team_id?: string | null
          pokemon_name?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          match_id?: string
          game_number?: number
          pick_id?: string
          pokemon_id?: string
          ko_count?: number
          is_death?: boolean
          ko_details?: Record<string, unknown> | null
          scorer_pick_id?: string | null
          scorer_team_id?: string | null
          turn_number?: number | null
          dropped_pick_id?: string | null
          dropped_scorer_pick_id?: string | null
          recorded_by?: string | null
          team_id?: string | null
          pokemon_name?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'match_pokemon_kos_pick_id_fkey'
            columns: ['pick_id']
            isOneToOne: false
            referencedRelation: 'picks'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'match_pokemon_kos_scorer_pick_id_fkey'
            columns: ['scorer_pick_id']
            isOneToOne: false
            referencedRelation: 'picks'
            referencedColumns: ['id']
          },
        ]
      }
      team_pokemon_status: {
        Row: {
          id: string
          pick_id: string | null
          pokemon_id: string
          pokemon_name: string
          team_id: string
          league_id: string
          status: 'alive' | 'fainted' | 'dead'
          total_kos: number
          matches_played: number
          matches_won: number
          death_match_id: string | null
          death_date: string | null
          death_details: Record<string, unknown> | null
          dropped_pick_id?: string | null
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          pick_id: string | null
          pokemon_id: string
          pokemon_name: string
          team_id: string
          league_id: string
          status?: 'alive' | 'fainted' | 'dead'
          total_kos?: number
          matches_played?: number
          matches_won?: number
          death_match_id?: string | null
          death_date?: string | null
          death_details?: Record<string, unknown> | null
          dropped_pick_id?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          pick_id?: string
          pokemon_id?: string
          pokemon_name?: string
          team_id?: string
          league_id?: string
          status?: 'alive' | 'fainted' | 'dead'
          total_kos?: number
          matches_played?: number
          matches_won?: number
          death_match_id?: string | null
          death_date?: string | null
          death_details?: Record<string, unknown> | null
          dropped_pick_id?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          id: string
          user_id: string
          endpoint: string
          p256dh: string
          auth: string
          platform: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          endpoint: string
          p256dh: string
          auth: string
          platform?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          endpoint?: string
          p256dh?: string
          auth?: string
          platform?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      weekly_summaries: {
        Row: {
          id: string
          league_id: string
          week_number: number
          headline: string | null
          summary_text: string | null
          top_performer_team_id: string | null
          top_performer_reason: string | null
          most_kos_pokemon_id: string | null
          most_kos_pick_id: string | null
          most_kos_count: number
          biggest_upset_match_id: string | null
          biggest_upset_description: string | null
          total_matches: number
          total_kos: number
          total_deaths: number
          total_trades: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          league_id: string
          week_number: number
          headline?: string | null
          summary_text?: string | null
          top_performer_team_id?: string | null
          top_performer_reason?: string | null
          most_kos_pokemon_id?: string | null
          most_kos_pick_id?: string | null
          most_kos_count?: number
          biggest_upset_match_id?: string | null
          biggest_upset_description?: string | null
          total_matches?: number
          total_kos?: number
          total_deaths?: number
          total_trades?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          league_id?: string
          week_number?: number
          headline?: string | null
          summary_text?: string | null
          top_performer_team_id?: string | null
          top_performer_reason?: string | null
          most_kos_pokemon_id?: string | null
          most_kos_pick_id?: string | null
          most_kos_count?: number
          biggest_upset_match_id?: string | null
          biggest_upset_description?: string | null
          total_matches?: number
          total_kos?: number
          total_deaths?: number
          total_trades?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      weekly_highlights: {
        Row: {
          id: string
          league_id: string
          week_number: number
          type: string
          title: string
          description: string
          icon: string | null
          team_id: string | null
          match_id: string | null
          pick_id: string | null
          trade_id: string | null
          display_order: number
          is_pinned: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          league_id: string
          week_number: number
          type: string
          title: string
          description: string
          icon?: string | null
          team_id?: string | null
          match_id?: string | null
          pick_id?: string | null
          trade_id?: string | null
          display_order?: number
          is_pinned?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          league_id?: string
          week_number?: number
          type?: string
          title?: string
          description?: string
          icon?: string | null
          team_id?: string | null
          match_id?: string | null
          pick_id?: string | null
          trade_id?: string | null
          display_order?: number
          is_pinned?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      draft_results: {
        Row: {
          id: string
          draft_id: string
          total_picks: number
          total_teams: number
          duration_seconds: number | null
          winner_team_id: string | null
          stats: Record<string, unknown> | null
          created_at: string
        }
        Insert: {
          id?: string
          draft_id: string
          total_picks?: number
          total_teams?: number
          duration_seconds?: number | null
          winner_team_id?: string | null
          stats?: Record<string, unknown> | null
          created_at?: string
        }
        Update: {
          id?: string
          draft_id?: string
          total_picks?: number
          total_teams?: number
          duration_seconds?: number | null
          winner_team_id?: string | null
          stats?: Record<string, unknown> | null
          created_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      active_public_drafts: {
        Row: {
          id: string
          name: string
          description: string | null
          format: string
          status: string
          max_teams: number
          current_round: number
          spectator_count: number
          tags: string[] | null
          created_at: string
          updated_at: string
          teams_joined: number
          total_picks: number
          last_activity: string
        }
        Relationships: []
      }
      trade_history: {
        Row: {
          id: string
          league_id: string
          week_number: number
          team_a_id: string
          team_b_id: string
          team_a_gives: string[]
          team_b_gives: string[]
          status: string
          proposed_by: string
          proposed_at: string
          responded_at: string | null
          completed_at: string | null
          notes: string | null
          commissioner_approved: boolean | null
          commissioner_id: string | null
          commissioner_notes: string | null
          created_at: string
          updated_at: string
          team_a_name: string
          team_b_name: string
          proposed_by_name: string
          league_name: string
        }
        Relationships: []
      }
      draft_history: {
        Row: {
          id: string
          name: string
          host_id: string
          format: string
          ruleset: string
          status: string
          room_code: string | null
          completed_at: string | null
          created_at: string
          total_teams: number
          total_picks: number
        }
        Relationships: []
      }
      user_draft_summary: {
        Row: {
          draft_id: string
          draft_name: string
          status: 'setup' | 'active' | 'completed' | 'paused'
          format: 'snake' | 'auction'
          ruleset: string
          room_code: string | null
          host_id: string
          created_at: string
          updated_at: string
          max_teams: number
          pokemon_per_team: number
          current_turn: number | null
          spectator_count: number
          user_team_id: string
          user_team_name: string
          user_id: string | null
          budget_remaining: number
          draft_order: number
          is_host: boolean
          picks_made: number
          progress_percent: number
        }
        Relationships: []
      }
      user_league_history: {
        Row: {
          league_id: string
          league_name: string
          league_status: 'scheduled' | 'active' | 'completed' | 'cancelled'
          start_date: string | null
          end_date: string | null
          total_weeks: number
          current_week: number
          draft_id: string
          team_id: string
          team_name: string
          user_id: string | null
          league_team_id: string
          seed: number | null
          final_placement: number | null
          wins: number
          losses: number
          draws: number
          points_for: number
          points_against: number
          current_rank: number
          current_streak: string | null
          total_teams: number
          total_picks: number
        }
        Relationships: []
      }
    }
    Functions: {
      get_my_profile: {
        Args: Record<string, never>
        Returns: Database['public']['Tables']['user_profiles']['Row'][]
      }
      get_profile_visibility: {
        Args: Record<string, never>
        Returns: 'public' | 'league_only' | 'private'
      }
      set_profile_visibility: {
        Args: { p_visibility: 'public' | 'league_only' | 'private' }
        Returns: undefined
      }
      discord_claim_post_key: {
        Args: { p_draft_id: string; p_key: string; p_keep?: number }
        Returns: boolean
      }
      reset_draft: {
        Args: { p_draft_id: string }
        Returns: { success: boolean; error?: string }
      }
      start_draft: {
        Args: { p_draft_id: string; p_shuffle?: boolean }
        Returns: { started: boolean; reason?: string }
      }
      shuffle_draft_order: {
        Args: { p_draft_id: string }
        Returns: { success: boolean; error?: string; order?: Array<{ teamId: string; draftOrder: number }> }
      }
      remove_team: {
        Args: { p_draft_id: string; p_team_id: string }
        Returns: undefined
      }
      extend_auction: {
        Args: { p_draft_id: string; p_auction_id: string; p_seconds: number }
        Returns: { success: boolean; auctionEnd?: string; error?: string }
      }
      confirm_match_side: {
        Args: { p_match_id: string; p_side: 'home' | 'away'; p_submission: Record<string, unknown> }
        Returns: { notes: Record<string, unknown>; status: 'pending' | 'confirmed' | 'disputed' }
      }
      reschedule_match: {
        Args: { p_match_id: string; p_action: 'propose' | 'accept' | 'set'; p_times?: string[] | null; p_proposal_id?: string | null; p_time?: string | null }
        Returns: { reschedule: { proposals: unknown[] }; scheduledDate: string | null }
      }
      force_advance_week: {
        Args: { p_league_id: string }
        Returns: { currentWeek: number; status: string }
      }
      delete_user_data: {
        Args: { p_user_id: string }
        Returns: Record<string, number>
      }
      update_team_budget: {
        Args: { team_id: string; cost_to_subtract: number }
        Returns: undefined
      }
      advance_draft_turn: {
        Args: { draft_id: string }
        Returns: undefined
      }
      place_bid: {
        Args: { auction_id: string; bidder_team_id: string; bid_amount: number }
        Returns: undefined
      }
      nominate_auction: {
        Args: {
          p_draft_id: string
          p_pokemon_id: string
          p_pokemon_name: string
          p_starting_bid: number
          p_duration_seconds: number
        }
        Returns: {
          success: boolean
          error?: string
          auctionId?: string
          auctionEnd?: string
        }
      }
      promote_to_admin: {
        Args: { p_draft_id: string; p_user_id: string }
        Returns: undefined
      }
      demote_from_admin: {
        Args: { p_draft_id: string; p_user_id: string }
        Returns: undefined
      }
      execute_trade: {
        Args: { trade_uuid: string }
        Returns: undefined
      }
      increment_pokemon_match_stats: {
        Args: { p_pick_id: string; p_won: boolean }
        Returns: undefined
      }
      undo_last_pick: {
        Args: { p_draft_id: string; p_team_id: string }
        Returns: Record<string, unknown>
      }
      record_draft_action: {
        Args: { p_draft_id: string; p_action_type: string; p_action_data: Record<string, unknown> }
        Returns: undefined
      }
      generate_week_summary: {
        Args: { p_league_id: string; p_week_number: number }
        Returns: undefined
      }
      make_draft_pick: {
        Args: {
          p_draft_id: string
          p_team_id: string
          p_user_id: string
          p_pokemon_id: string
          p_pokemon_name: string
          p_cost: number
          p_expected_turn: number
        }
        Returns: {
          success: boolean
          error?: string
          pickId?: string
          newBudget?: number
          nextTurn?: number
          isComplete?: boolean
        }
      }
      join_draft_atomic: {
        Args: {
          p_draft_id: string
          p_user_id: string
          p_display_name: string
          p_team_name: string | null
          p_as_spectator: boolean
        }
        Returns: {
          success: boolean
          error?: string
          teamId?: string | null
          asSpectator?: boolean
          rejoined?: boolean
        }
      }
      recalculate_league_standings: {
        Args: { p_league_id: string }
        Returns: undefined
      }
      get_current_team_id: {
        Args: { p_draft_id: string; p_turn: number; p_total_teams: number }
        Returns: string
      }
      resolve_auction: {
        Args: { p_draft_id: string; p_auction_id: string }
        Returns: {
          resolved: boolean
          reason?: string
          pickId?: string
          winner?: string | null
          isComplete?: boolean
          newTurn?: number
          newRound?: number
        }
      }
      system_make_pick: {
        Args: {
          p_draft_id: string
          p_team_id: string
          p_pokemon_id: string
          p_pokemon_name: string
          p_cost: number
          p_expected_turn: number
        }
        Returns: {
          success: boolean
          error?: string
          pickId?: string
          newTurn?: number
          isComplete?: boolean
        }
      }
      system_skip_nomination: {
        Args: { p_draft_id: string; p_expected_turn: number }
        Returns: {
          skipped: boolean
          reason?: string
          team?: string | null
          newTurn?: number
        }
      }
      system_advance_turn: {
        Args: { p_draft_id: string; p_expected_turn: number }
        Returns: {
          success: boolean
          error?: string
          skipped?: boolean
          reason?: string
          newTurn?: number
          currentTurn?: number
          isComplete?: boolean
        }
      }
      system_set_custom_pool_keys: {
        Args: { p_draft_id: string; p_keys: string[] }
        Returns: boolean
      }
      system_autopick_cheapest: {
        Args: {
          p_draft_id: string
          p_expected_turn: number
          /** Custom pools only: [{ key, id, name }] resolved via the dex index. */
          p_candidates?: Array<{ key: string; id: string; name: string }> | null
        }
        Returns: {
          success: boolean
          error?: string
          picked?: boolean
          reason?: string
          teamId?: string
          pokemonId?: string
          pokemonName?: string
          cost?: number
          pickId?: string
          newTurn?: number
          nextTurn?: number
          isComplete?: boolean
        }
      }
      whoami: {
        Args: Record<string, never>
        Returns: string | null
      }
      respond_to_trade: {
        Args: { p_trade_id: string; p_response: 'accepted' | 'rejected' | 'countered' }
        Returns: undefined
      }
      counter_trade: {
        Args: { p_trade_id: string; p_gives: string[]; p_wants: string[]; p_week_number: number; p_notes?: string | null }
        Returns: Record<string, unknown>
      }
      cancel_trade: {
        Args: { p_trade_id: string }
        Returns: undefined
      }
      approve_trade: {
        Args: { p_trade_id: string; p_approved: boolean; p_notes?: string | null }
        Returns: undefined
      }
      system_settle_due_trades: {
        Args: Record<string, never>
        Returns: string[]
      }
      league_moves_ready: {
        Args: Record<string, never>
        Returns: boolean
      }
      system_waiver_leagues: {
        Args: { p_after?: string; p_limit?: number }
        Returns: { league_id: string; draft_id: string; oldest_claim: string; settings: Record<string, unknown> | null; draft_settings: Record<string, unknown> | null }[]
      }
      waiver_priority_order: {
        Args: { p_league_id: string }
        Returns: { team_id: string; priority: number }[]
      }
      run_waiver_claims: {
        Args: { p_league_id: string; p_cutoff?: string }
        Returns: string[]
      }
      process_waiver_claim: {
        Args: {
          p_league_id: string
          p_team_id: string
          p_pokemon_id: string
          p_pokemon_name: string
          p_pokemon_cost: number
          p_drop_pick_id: string | null
        }
        Returns: string
      }
      initialize_league_standings: {
        Args: { p_league_id: string }
        Returns: undefined
      }
      submit_team_sheet: {
        Args: { p_draft_id: string; p_team_id: string; p_sheet: Record<string, unknown> }
        Returns: undefined
      }
      submit_match_side: {
        Args: { p_match_id: string; p_side: 'home' | 'away'; p_submission: Record<string, unknown> }
        Returns: Record<string, unknown> | null
      }
      tally_match_score: {
        Args: { p_match_id: string }
        Returns: {
          home_team_id: string
          away_team_id: string
          home_score: number
          away_score: number
          ko_count: number
        }[]
      }
    }
    Enums: Record<string, never>
  }
}

// Create singleton Supabase client with proper instance tracking
let supabaseInstance: SupabaseClient<Database> | null = null

// Track if we've already created an instance in this session
if (typeof window !== 'undefined') {
  if (window.__supabaseInstance) {
    supabaseInstance = window.__supabaseInstance
  }
}

/**
 * Bridge Clerk → Supabase: when a user is signed into Clerk, every Supabase
 * request carries the normal Clerk session token. Supabase must have Clerk
 * enabled as a third-party auth provider so PostgREST can validate it.
 *
 * The callback is non-throwing — if Clerk isn't loaded (SSR, anon visitor,
 * or no active session) we return null and Supabase falls back to the anon key.
 */
let clerkNeverLoaded = false

let bridgeWarned = false

async function getClerkSupabaseToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null
  type ClerkLike = {
    loaded?: boolean
    session?: {
      getToken: (opts?: { template?: string }) => Promise<string | null>
    }
  }
  const w = window as unknown as { Clerk?: ClerkLike }
  // Clerk JS boots after first paint. Without this wait the page's first
  // PostgREST calls go out with the anon key, a private draft returns no rows
  // and the UI latches "Draft room not found" even though the user is signed in.
  // ponytail: 50ms poll up to 5s, then give up for the session (anon/guest mode).
  for (let i = 0; i < 100 && !w.Clerk?.loaded && !clerkNeverLoaded; i++) {
    await new Promise((r) => setTimeout(r, 50))
  }
  if (!w.Clerk?.loaded) clerkNeverLoaded = true
  const clerk = w.Clerk
  if (!clerk?.session) return null
  try {
    // The plain session token has no `role` claim, so PostgREST would run every
    // request as `anon`. The template adds `role: authenticated`; Clerk caches
    // template tokens like session tokens, so this is not an extra round-trip
    // per PostgREST call.
    return await clerk.session.getToken({ template: CLERK_SUPABASE_JWT_TEMPLATE })
  } catch (error) {
    // A signed-in user whose token mint failed is silently running as anon.
    // Tell them once per page load; a null token (no session) is not an error.
    if (!bridgeWarned) {
      bridgeWarned = true
      log.error('Clerk to Supabase token mint failed; requests fall back to anon', error)
      void import('sonner').then(({ toast }) => toast.error('Session sync failed, please refresh')).catch(() => {})
    }
    return null
  }
}

export const supabase = (() => {
  if (!supabaseConfigured) {
    // Return a placeholder during build — pages that use supabase
    // are dynamic and won't be statically generated
    return null as unknown as SupabaseClient<Database>
  }
  if (!supabaseInstance) {
    supabaseInstance = createClient<Database>(supabaseUrl, supabaseAnonKey, {
      // Auth is owned by Clerk; disable Supabase's session persistence to
      // prevent the two systems from fighting over localStorage/cookies.
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'sb-pokemon-draft-auth-token',
      },
      global: {
        headers: {
          'X-Client-Info': 'pokemon-draft-app',
        },
      },
      // Supabase JS v2: invoked on every request to attach the bearer token.
      // Returning null means "use the anon key" (existing behaviour for
      // signed-out visitors and guest mode).
      accessToken: getClerkSupabaseToken,
    } as Parameters<typeof createClient<Database>>[2])

    // Store instance reference in window to prevent duplication
    if (typeof window !== 'undefined') {
      window.__supabaseInstance = supabaseInstance
    }
  }
  return supabaseInstance
})()

/**
 * Call before subscribing to a private Realtime channel.
 *
 * supabase-js calls `realtime.setAuth(token)` once at client creation. A token
 * passed that way is "manual": realtime-js stops refreshing it, so after the
 * short-lived Clerk JWT expires every rejoin goes out with a dead token (401 /
 * CHANNEL_ERROR, badge stuck Offline). `setAuth()` with no argument switches
 * back to the accessToken callback, which re-mints the Clerk template token now
 * and on every heartbeat. It also starts the timer that sends the next token
 * before this one expires.
 *
 * `signedIn && !token` means the Clerk session exists but the mint failed: the
 * private channel would join as anon and be refused, so callers should retry
 * instead of subscribing.
 */
export async function prepareRealtimeAuth(): Promise<{ token: string | null; signedIn: boolean }> {
  const token = await getClerkSupabaseToken()
  const signedIn = typeof window !== 'undefined' &&
    !!(window as unknown as { Clerk?: { session?: unknown } }).Clerk?.session
  if (supabaseInstance) await supabaseInstance.realtime.setAuth()
  // The heartbeat alone refreshes too late (see realtime-token-refresh.ts).
  armRealtimeRefresh(token)
  return { token, signedIn }
}

const armRealtimeRefresh = createRealtimeTokenRefresher({
  getToken: getClerkSupabaseToken,
  setAuth: async () => { await supabaseInstance?.realtime.setAuth() },
  hasChannels: () => (supabaseInstance?.realtime.getChannels().length ?? 0) > 0,
})

// Helper to check if Supabase is configured
export const isSupabaseConfigured = supabaseConfigured
export const isSupabaseAvailable = () => supabaseConfigured
