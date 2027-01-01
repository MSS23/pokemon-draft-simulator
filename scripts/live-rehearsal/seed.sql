-- Production-like data for the upgrade rehearsal: the row counts production had in December 2026, with the odd
-- shapes old rows have (no owner, no user id, free text notes, no saved prices, duplicate pick_order).
BEGIN;
SET LOCAL statement_timeout = 0;
ALTER TABLE teams DISABLE TRIGGER enforce_new_team_invariants_trigger; -- it refuses teams in a started draft

CREATE TEMP TABLE d ON COMMIT DROP AS
SELECT n, gen_random_uuid() AS id,
       CASE WHEN n <= 1240 THEN 'setup' WHEN n <= 1272 THEN 'active' WHEN n <= 1284 THEN 'paused' ELSE 'completed' END AS status,
       CASE WHEN n <= 1240 THEN 1 WHEN n <= 1284 THEN 4 WHEN n IN (1351, 1352) THEN 4 ELSE 3 END AS teams,
       -- completed 1356..1378 (23 drafts) and every fourth running one are auctions
       (n > 1355 OR (n BETWEEN 1241 AND 1284 AND n % 4 = 0) OR (n <= 1240 AND n % 5 = 0)) AS auction
FROM generate_series(1, 1378) n;

INSERT INTO user_profiles (user_id, display_name, username, email, preferences, is_admin)
SELECT 'seed_user_' || g, 'Seed ' || g, 'seed' || g, 'seed' || g || '@example.test', '{"theme":"dark"}', g = 1 FROM generate_series(0, 699) g;

INSERT INTO custom_formats (id, name, description, created_by_user_id, created_by_display_name, is_public, pokemon_pricing)
SELECT md5('cf' || g)::uuid, 'Seed format ' || g, 'x', 'seed_user_' || g, 'Seed ' || g, g % 3 = 0,
       '{"pikachu": 5, "charizard": 20, "garchomp": 25, "bulbasaur": 3}'
FROM generate_series(1, 156) g;

INSERT INTO drafts (id, name, host_id, format, ruleset, budget_per_team, max_teams, status, current_turn, current_round, room_code,
                    is_public, custom_format_id, settings, turn_started_at, created_at, updated_at, deleted_at, deleted_by)
SELECT id, 'Seed draft ' || n, 'seed_user_' || n % 700, CASE WHEN auction THEN 'auction' ELSE 'snake' END, 'vgc-reg-h', 200, 8, status,
       CASE WHEN status IN ('active', 'paused') THEN 9 ELSE 1 END, CASE WHEN status IN ('active', 'paused') THEN 3 ELSE 1 END,
       'S' || lpad(to_hex(n), 5, '0'), n % 4 = 0,
       CASE WHEN n BETWEEN 100 AND 255 THEN md5('cf' || n - 99)::uuid END,
       jsonb_build_object('maxPokemonPerTeam', 6, 'timeLimit', 60, 'formatId', CASE WHEN n % 2 = 0 THEN 'vgc-reg-h' ELSE 'vgc-reg-mc' END)
         || CASE WHEN n BETWEEN 1285 AND 1350 THEN '{"tournamentOnly": true}' ELSE '{}' END::jsonb,
       CASE WHEN status IN ('active', 'paused') THEN now() - interval '20 days' END,
       now() - (n % 200) * interval '1 day', now() - (n % 200) * interval '1 day',
       CASE WHEN n <= 20 THEN now() END, CASE WHEN n <= 20 THEN 'seed_user_' || n % 700 END
FROM d;

CREATE TEMP TABLE t ON COMMIT DROP AS SELECT d.*, s AS seat, gen_random_uuid() AS team_id FROM d, generate_series(1, teams) s;
INSERT INTO teams (id, draft_id, name, owner_id, budget_remaining, draft_order)
SELECT team_id, id, 'Seed team ' || seat, CASE WHEN n % 50 = 7 AND seat > 1 THEN NULL ELSE 'seed_user_' || (n + (seat - 1) * 131) % 700 END, 200, seat FROM t;
INSERT INTO participants (draft_id, user_id, display_name, team_id, is_host, last_seen, auto_draft)
SELECT id, CASE WHEN n % 50 = 7 AND seat > 1 THEN NULL ELSE 'seed_user_' || (n + (seat - 1) * 131) % 700 END, 'Seed ' || seat, team_id, seat = 1,
       now() - interval '9 days', n % 90 = 0 FROM t;

-- Six picks a team when completed, two when running. Old drafts share a pick_order now and then.
INSERT INTO picks (draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round)
SELECT id, team_id, ((seat - 1) * 6 + r)::text, 'Seedmon ' || (seat - 1) * 6 + r, 5 + r,
       CASE WHEN n % 40 = 0 AND r = 6 THEN 1 ELSE (r - 1) * teams + seat END, r
FROM t, generate_series(1, 6) r WHERE status = 'completed' OR (status <> 'setup' AND r <= 2);
UPDATE teams SET budget_remaining = 200 - s.cost FROM (SELECT team_id, sum(cost) AS cost FROM picks GROUP BY 1) s WHERE s.team_id = teams.id;

-- Saved prices: newer drafts only (every third).
INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost, is_legal)
SELECT id, p::text, 'Seedmon ' || p, 5 + p % 20, true FROM d, generate_series(1, 200) p WHERE n > 1240 AND n % 3 = 0;

-- 343 completed auctions; the running auctions have a live lot, two of them in a paused draft.
INSERT INTO auctions (draft_id, pokemon_id, pokemon_name, starting_bid, current_bid, current_bidder, auction_end, status, nominated_by)
SELECT p.draft_id, p.pokemon_id, p.pokemon_name, 1, p.cost, p.team_id::text, now() - interval '30 days', 'completed', p.team_id
FROM picks p JOIN d ON d.id = p.draft_id WHERE d.auction AND d.status = 'completed' ORDER BY d.n, p.pick_order LIMIT 343;
INSERT INTO auctions (draft_id, pokemon_id, pokemon_name, starting_bid, current_bid, current_bidder, auction_end, status, nominated_by)
SELECT id, '900', 'Seedmon 900', 1, 1, team_id::text, now() + CASE WHEN n % 8 = 0 THEN interval '1 hour' ELSE interval '-19 days' END, 'active', team_id
FROM t WHERE auction AND status IN ('active', 'paused') AND seat = 1;
INSERT INTO bid_history (auction_id, draft_id, team_id, team_name, bid_amount)
SELECT a.id, a.draft_id, a.nominated_by, 'Seed', b FROM auctions a, generate_series(1, 3) b;

-- 72 leagues: 66 knockouts, 4 single, one split season.
INSERT INTO leagues (id, draft_id, name, league_type, status, current_week, total_weeks, settings)
SELECT md5('lg' || n)::uuid, id, 'Seed league ' || n, CASE WHEN n <= 1350 THEN 'knockout' ELSE 'single' END, CASE WHEN n % 3 = 0 THEN 'completed' ELSE 'active' END, 1, 5,
       CASE WHEN n % 2 = 0 THEN jsonb_build_object('commissionerId', 'seed_user_' || n % 700) ELSE '{}' END FROM d WHERE n BETWEEN 1285 AND 1354
UNION ALL SELECT md5('lga')::uuid, id, 'Split A', 'split_conference_a', 'active', 1, 5, '{}' FROM d WHERE n = 1355
UNION ALL SELECT md5('lgb')::uuid, id, 'Split B', 'split_conference_b', 'active', 1, 5, '{}' FROM d WHERE n = 1355;
INSERT INTO league_teams (league_id, team_id, seed) SELECT l.id, t.team_id, t.seat FROM leagues l JOIN t ON t.id = l.draft_id
  WHERE l.league_type NOT LIKE 'split%' OR (l.league_type = 'split_conference_a') = (t.seat = 1);
INSERT INTO standings (league_id, team_id, rank) SELECT league_id, team_id, seed FROM league_teams;
INSERT INTO matches (league_id, week_number, match_number, home_team_id, away_team_id, status, home_score, away_score, winner_team_id, notes, completed_at)
SELECT a.league_id, a.seed, a.seed, a.team_id, b.team_id, CASE WHEN a.seed = 1 THEN 'completed' ELSE 'scheduled' END, CASE WHEN a.seed = 1 THEN 6 ELSE 0 END, CASE WHEN a.seed = 1 THEN 3 ELSE 0 END,
       CASE WHEN a.seed = 1 THEN a.team_id END, CASE a.seed WHEN 1 THEN 'played on Showdown, gg' WHEN 2 THEN '{"submissions": {}}' END, CASE WHEN a.seed = 1 THEN now() - interval '5 days' END
FROM league_teams a JOIN league_teams b ON b.league_id = a.league_id AND b.seed = a.seed + 1;
INSERT INTO match_games (match_id, game_number, winner_team_id, home_team_score, away_team_score)
SELECT id, 1, winner_team_id, home_score, away_score FROM matches WHERE status = 'completed';
INSERT INTO match_pokemon_kos (match_id, game_number, pick_id, pokemon_id, pokemon_name, team_id, ko_count, is_death)
SELECT m.id, 1, p.id, p.pokemon_id, p.pokemon_name, p.team_id, p.round % 3, p.round % 2 = 0 FROM matches m JOIN picks p ON p.team_id IN (m.home_team_id, m.away_team_id) WHERE m.status = 'completed';
INSERT INTO team_pokemon_status (pick_id, league_id, team_id, pokemon_id, pokemon_name, status)
SELECT p.id, lt.league_id, p.team_id, p.pokemon_id, p.pokemon_name, 'alive' FROM league_teams lt JOIN picks p ON p.team_id = lt.team_id;

INSERT INTO trades (league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, status, proposed_by, responded_by, responded_at, completed_at, week_number)
SELECT a.league_id, a.team_id, b.team_id, ARRAY[(SELECT id::text FROM picks WHERE team_id = a.team_id LIMIT 1)], ARRAY[(SELECT id::text FROM picks WHERE team_id = b.team_id LIMIT 1)],
       s.status, a.team_id::text, b.team_id, now() - interval '20 days', CASE WHEN s.status = 'completed' THEN now() - interval '20 days' END, 1
FROM leagues l JOIN d ON d.id = l.draft_id AND d.n IN (1351, 1352) JOIN league_teams a ON a.league_id = l.id AND a.seed = 1 JOIN league_teams b ON b.league_id = l.id AND b.seed = 2,
     (VALUES ('completed'), ('proposed')) s(status);
INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name, status)
SELECT lt.league_id, lt.team_id, '150', 'Mewtwo', 'completed' FROM league_teams lt JOIN leagues l ON l.id = lt.league_id JOIN d ON d.id = l.draft_id AND d.n = 1351 WHERE lt.seed = 1;
INSERT INTO wishlist_items (draft_id, participant_id, pokemon_id, pokemon_name, priority, cost)
SELECT p.draft_id, p.id, '60', 'Seedmon 60', 1, 10 FROM participants p JOIN d ON d.id = p.draft_id WHERE d.status = 'active' AND p.user_id IS NOT NULL;
INSERT INTO spectator_events (draft_id, spectator_id, event_type) SELECT id, 'seed_user_5', 'join' FROM d WHERE n % 50 = 0;
INSERT INTO draft_results (draft_id, total_picks, total_teams) SELECT id, 18, teams FROM d WHERE status = 'completed' AND n % 10 = 0;
ALTER TABLE teams ENABLE TRIGGER enforce_new_team_invariants_trigger;
COMMIT;
ANALYZE;
