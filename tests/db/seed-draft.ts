import type { PGlite } from '@electric-sql/pglite'
import { id } from './replay'

/** One row in every table under a draft; ids are base + n. Users: host, coach (owns a team, no participant row), player (participant only), commish. */
export async function seedDraft(db: PGlite, base: number, draft: { isPublic: boolean; deleted?: boolean }) {
  const n = (k: number) => id(base + k)
  // Triggers and foreign keys off: the visibility rule does not depend on them.
  await db.exec(`SET session_replication_role = replica;
    INSERT INTO drafts (id, name, host_id, format, status, room_code, is_public, deleted_at, deleted_by, settings)
      VALUES ('${n(0)}', 'D', 'host', 'snake', 'completed', 'r${base}', ${draft.isPublic}, ${draft.deleted ? "now(), 'host'" : 'NULL, NULL'}, '{}');
    INSERT INTO teams (id, draft_id, name, owner_id, draft_order, budget_remaining) VALUES
      ('${n(1)}', '${n(0)}', 'A', 'coach', 1, 10), ('${n(2)}', '${n(0)}', 'B', 'other', 2, 10);
    INSERT INTO participants (draft_id, user_id, display_name) VALUES ('${n(0)}', 'player', 'P');
    INSERT INTO picks (id, draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round) VALUES ('${n(3)}', '${n(0)}', '${n(1)}', '1', 'bulbasaur', 1, 1, 1);
    INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost) VALUES ('${n(0)}', '1', 'bulbasaur', 1);
    INSERT INTO auctions (id, draft_id, pokemon_id, pokemon_name, current_bid, status) VALUES ('${n(4)}', '${n(0)}', '1', 'bulbasaur', 1, 'completed');
    INSERT INTO spectator_events (draft_id, spectator_id, event_type) VALUES ('${n(0)}', 'x', 'join');
    INSERT INTO leagues (id, draft_id, name, league_type, total_weeks, settings) VALUES ('${n(5)}', '${n(0)}', 'L', 'single', 1, '{"commissionerId":"commish"}');
    INSERT INTO league_teams (league_id, team_id) VALUES ('${n(5)}', '${n(1)}'), ('${n(5)}', '${n(2)}');
    INSERT INTO matches (id, league_id, week_number, match_number, home_team_id, away_team_id) VALUES ('${n(6)}', '${n(5)}', 1, 1, '${n(1)}', '${n(2)}');
    INSERT INTO match_games (match_id, game_number) VALUES ('${n(6)}', 1);
    INSERT INTO match_pokemon_kos (match_id, game_number, pokemon_id, pokemon_name, team_id) VALUES ('${n(6)}', 1, '1', 'bulbasaur', '${n(1)}');
    INSERT INTO standings (league_id, team_id) VALUES ('${n(5)}', '${n(1)}') ON CONFLICT DO NOTHING;
    INSERT INTO team_pokemon_status (league_id, team_id, pick_id, pokemon_id, pokemon_name) VALUES ('${n(5)}', '${n(1)}', '${n(3)}', '1', 'bulbasaur');
    INSERT INTO draft_results (id, draft_id, total_picks, total_teams) VALUES ('${n(7)}', '${n(0)}', 1, 2);
    INSERT INTO draft_result_teams (draft_result_id, team_id, final_budget, total_cost, pick_count) VALUES ('${n(7)}', '${n(1)}', 1, 1, 1);
    INSERT INTO trades (id, league_id, team_a_id, team_b_id, proposed_by, status) VALUES ('${n(8)}', '${n(5)}', '${n(1)}', '${n(2)}', '${n(1)}', 'proposed');
    INSERT INTO trade_approvals (trade_id, approver_user_id, approved) VALUES ('${n(8)}', 'commish', true);
    INSERT INTO weekly_summaries (league_id, week_number) VALUES ('${n(5)}', 1);
    INSERT INTO weekly_highlights (league_id, week_number, type, title, description) VALUES ('${n(5)}', 1, 'top_performer', 't', 'd');
    SET session_replication_role = origin;`)
}
