-- 057_definer_caller_checks
--
-- Caller checks for SECURITY DEFINER functions that authenticated users could
-- call for any league:
--
--   increment_pokemon_match_stats(pick, won)
--     Any signed-in user could bump matches_played / matches_won on any pick.
--     Caller: MatchRecorderModal -> MatchKOService.updatePokemonMatchStats
--     (signed-in league member, client RPC). Now every team_pokemon_status row
--     for the pick must belong to a league the caller can manage
--     (can_manage_league_results: commissioner, draft host or a team owner in
--     the draft). Service role and no-JWT internal callers still pass.
--     authenticated keeps EXECUTE because the UI path needs it.
--
--   initialize_league_standings(league)
--     Any signed-in user could seed standings rows for any league.
--     Callers: LeagueService.createLeagueFromDraft (draft host, client RPC) and
--     the update_standings_for_match trigger (runs with the match updater's
--     JWT, and already calls recalculate_league_standings, which has the same
--     can_manage_league_results check). authenticated keeps EXECUTE.
--
--   whoami()
--     Only caller is /api/health/bridge, which runs signed in (it returns 401
--     before the RPC otherwise and requires role=authenticated in the token).
--     anon and PUBLIC lose EXECUTE; authenticated + service_role keep it.
--
--   generate_week_summary is unchanged: it already starts with
--   IF NOT public.can_manage_league_results(p_league_id) THEN RAISE ... 42501.
--
-- can_manage_league_results is SECURITY DEFINER with service_role-only
-- EXECUTE; the definer functions below run as their owner and may call it.
--
-- Idempotent: CREATE OR REPLACE with unchanged signatures and return types,
-- explicit REVOKE/GRANT, guarded _migrations insert.

CREATE OR REPLACE FUNCTION public.increment_pokemon_match_stats(p_pick_id uuid, p_won boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM team_pokemon_status tps
    WHERE tps.pick_id = p_pick_id
      AND NOT public.can_manage_league_results(tps.league_id)
  ) THEN
    RAISE EXCEPTION 'Only league members can record match stats for this Pokemon'
      USING ERRCODE = '42501';
  END IF;

  UPDATE team_pokemon_status
     SET matches_played = COALESCE(matches_played, 0) + 1,
         matches_won = COALESCE(matches_won, 0) + CASE WHEN p_won THEN 1 ELSE 0 END,
         updated_at = NOW()
   WHERE pick_id = p_pick_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.initialize_league_standings(p_league_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT public.can_manage_league_results(p_league_id) THEN
    RAISE EXCEPTION 'Only league members can initialize standings'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO standings (league_id, team_id, wins, losses, draws, points_for, points_against)
  SELECT lt.league_id, lt.team_id, 0, 0, 0, 0, 0
  FROM league_teams lt
  WHERE lt.league_id = p_league_id
    AND NOT EXISTS (
      SELECT 1 FROM standings s
      WHERE s.league_id = lt.league_id AND s.team_id = lt.team_id
    );
END;
$function$;

COMMENT ON FUNCTION public.increment_pokemon_match_stats(uuid, boolean) IS
  'Adds one match played (and one win when p_won) to every team_pokemon_status row for the pick. '
  'Caller must pass can_manage_league_results for each row''s league, or be service_role / no-JWT internal (42501 otherwise). 057.';
COMMENT ON FUNCTION public.initialize_league_standings(uuid) IS
  'Inserts zeroed standings rows for league teams that have none. '
  'Caller must pass can_manage_league_results(p_league_id), or be service_role / no-JWT internal (42501 otherwise). 057.';
COMMENT ON FUNCTION public.whoami() IS
  'Returns clerk_user_id() for the calling JWT. Health-probe only: /api/health/bridge (signed in) '
  'verifies the Clerk -> Supabase JWT bridge. No anon EXECUTE since 057.';

REVOKE EXECUTE ON FUNCTION public.increment_pokemon_match_stats(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_pokemon_match_stats(uuid, boolean) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.initialize_league_standings(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.initialize_league_standings(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.whoami() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whoami() TO authenticated, service_role;

-- Ledger is optional: a missing _migrations table must not roll back the security changes above.
DO $ledger$
BEGIN
  IF to_regclass('public._migrations') IS NOT NULL THEN
    INSERT INTO public._migrations (name, description, rollback_sql)
    SELECT
      '057_definer_caller_checks',
      'increment_pokemon_match_stats and initialize_league_standings require can_manage_league_results (service_role / no-JWT pass); whoami() loses anon and PUBLIC EXECUTE.',
      'Recreate increment_pokemon_match_stats and initialize_league_standings without the can_manage_league_results check; GRANT EXECUTE ON FUNCTION public.whoami() TO anon.'
    WHERE NOT EXISTS (
      SELECT 1 FROM public._migrations WHERE name = '057_definer_caller_checks'
    );
  END IF;
END
$ledger$;
