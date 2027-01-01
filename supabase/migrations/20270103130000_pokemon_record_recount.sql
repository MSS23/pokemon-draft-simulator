-- 072: a Pokemon's matches_played and matches_won follow the match result.
--
-- The browser added 1 per Pokemon after it saved a match, and never took anything back, so a corrected
-- winner left matches_won wrong. Nothing stored which Pokemon a match had counted (KO rows name only those
-- with a KO or a faint, and trades move picks.team_id), so the numbers could not be worked out again.
--
--   1. pokemon_match_results keeps one row per match and Pokemon on the two rosters when the match is
--      completed, with the team it played for. A trigger on matches writes it, whoever records the result.
--      Each row adds to the counters once; a new winner, a draw, a reopened, cancelled or deleted match
--      moves exactly what that row had added. Rows point at team_pokemon_status.id, which a trade and a
--      free agency drop (069) keep.
--   2. increment_pokemon_match_stats does nothing any more, so older app code counts nothing twice.
--   3. UPDATE on team_pokemon_status from the browser: only the death mark, by the league commissioner or by
--      a coach of the match whose saved KO row is a death. The counters cannot be written at all.
--
-- No existing number is changed. What a result from before this file had added cannot be proved, so every match
-- completed at that moment goes into pokemon_match_results_old and is never counted here. Known limit:
-- correcting or reopening such a result does not move the win counts.
--
-- Needs 067. Independent of 068, 069 and 070, before or after them. Idempotent. Deploy order does not matter.
-- Run with SET lock_timeout = '500ms', again if it stops.

DO $$
BEGIN
  -- No match may complete between the marking and the trigger. Readers go on; CREATE TRIGGER needs this lock anyway.
  LOCK TABLE public.matches IN SHARE ROW EXCLUSIVE MODE;
  IF to_regclass('public.pokemon_match_results_old') IS NULL THEN -- marked once, not on a second run
    CREATE TABLE public.pokemon_match_results_old (match_id uuid PRIMARY KEY REFERENCES public.matches(id) ON DELETE CASCADE);
    INSERT INTO public.pokemon_match_results_old SELECT id FROM public.matches WHERE status = 'completed';
  END IF;
END $$;
COMMENT ON TABLE public.pokemon_match_results_old IS
  'Matches completed before 072. Their share of matches_played / matches_won is not known, so the trigger on matches skips them for good.';

CREATE TABLE IF NOT EXISTS public.pokemon_match_results (
  match_id uuid NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  status_id uuid NOT NULL REFERENCES public.team_pokemon_status(id) ON DELETE CASCADE,
  team_id uuid NOT NULL,
  counted boolean NOT NULL DEFAULT false,
  won boolean NOT NULL DEFAULT false,
  PRIMARY KEY (match_id, status_id)
);
COMMENT ON TABLE public.pokemon_match_results IS
  'What each match added to matches_played / matches_won of a team_pokemon_status row, and for which team. Written by the trigger on matches only.';
CREATE INDEX IF NOT EXISTS idx_pokemon_match_results_status ON public.pokemon_match_results (status_id);
ALTER TABLE public.pokemon_match_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pokemon_match_results_old ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pokemon_match_results, public.pokemon_match_results_old FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pokemon_match_results, public.pokemon_match_results_old TO service_role;

-- 1. Counting ---------------------------------------------------------------------------------------

-- On the ledger and not in the trigger below, so a deleted match takes its share back too.
CREATE OR REPLACE FUNCTION public.pokemon_match_results_apply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_played integer := -OLD.counted::int;
  v_won integer := -OLD.won::int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_played := v_played + NEW.counted::int;
    v_won := v_won + NEW.won::int;
  END IF;
  IF v_played <> 0 OR v_won <> 0 THEN
    UPDATE team_pokemon_status
       SET matches_played = COALESCE(matches_played, 0) + v_played,
           matches_won = COALESCE(matches_won, 0) + v_won,
           updated_at = now()
     WHERE id = OLD.status_id;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.pokemon_match_results_apply() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER pokemon_match_results_apply AFTER UPDATE OR DELETE ON public.pokemon_match_results
  FOR EACH ROW EXECUTE FUNCTION public.pokemon_match_results_apply();

CREATE OR REPLACE FUNCTION public.matches_record_pokemon()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_done boolean := NEW.status = 'completed';
BEGIN
  IF EXISTS (SELECT 1 FROM pokemon_match_results_old WHERE match_id = NEW.id) THEN RETURN NULL; END IF;

  -- The rosters recorded first stay: a match that is reopened later still belongs to them. Not only on the
  -- change to completed, so any later save of the match makes up for a count that failed.
  IF v_done AND NOT EXISTS (SELECT 1 FROM pokemon_match_results WHERE match_id = NEW.id) THEN
    -- League creation makes these rows; a Pokemon claimed from free agency since then has none.
    INSERT INTO team_pokemon_status (pick_id, pokemon_id, pokemon_name, team_id, league_id, status, total_kos, matches_played, matches_won)
    SELECT p.id, p.pokemon_id, p.pokemon_name, p.team_id, lt.league_id, 'alive', 0, 0, 0
      FROM picks p
      JOIN league_teams lt ON lt.team_id = p.team_id
      JOIN leagues l ON l.id = lt.league_id
     WHERE p.team_id IN (NEW.home_team_id, NEW.away_team_id)
       AND (lt.league_id = NEW.league_id
            OR (l.league_type <> 'knockout' AND NOT public.is_league_team(NEW.league_id, p.team_id)))
     ORDER BY p.id, lt.league_id
    ON CONFLICT (pick_id, league_id) DO NOTHING;

    INSERT INTO pokemon_match_results (match_id, status_id, team_id)
    SELECT NEW.id, s.id, p.team_id
      FROM picks p
      JOIN team_pokemon_status s ON s.pick_id = p.id
      JOIN leagues l ON l.id = s.league_id
     WHERE p.team_id IN (NEW.home_team_id, NEW.away_team_id)
       -- A cross-conference match is stored under one league; the other team has its rows in its own.
       AND (s.league_id = NEW.league_id
            OR (l.league_type <> 'knockout' AND NOT public.is_league_team(NEW.league_id, p.team_id)));
  END IF;

  -- In one order, so two matches of the same team cannot deadlock.
  PERFORM 1 FROM team_pokemon_status s
    WHERE s.id IN (SELECT status_id FROM pokemon_match_results WHERE match_id = NEW.id)
    ORDER BY s.id FOR NO KEY UPDATE;
  UPDATE pokemon_match_results
     SET counted = v_done, won = v_done AND COALESCE(team_id = NEW.winner_team_id, false)
   WHERE match_id = NEW.id;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- The result matters more than these numbers. Everything above is undone together, and the next
  -- save of this match counts it.
  RAISE WARNING 'Pokemon records of match % not counted: % (%)', NEW.id, SQLERRM, SQLSTATE;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.matches_record_pokemon() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER matches_record_pokemon AFTER UPDATE ON public.matches
  FOR EACH ROW WHEN (OLD.status = 'completed' OR NEW.status = 'completed')
  EXECUTE FUNCTION public.matches_record_pokemon();

-- 2. The old counter --------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.increment_pokemon_match_stats(p_pick_id uuid, p_won boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NULL;
END;
$function$;
COMMENT ON FUNCTION public.increment_pokemon_match_stats(uuid, boolean) IS
  'Does nothing since 072: the trigger on matches counts. Kept because older app code calls it after each result.';

-- 3. Client updates ---------------------------------------------------------------------------------

-- RESTRICTIVE, so it holds on top of team_pokemon_status_update_member (any coach of the league), which 069
-- creates again.
DROP POLICY IF EXISTS team_pokemon_status_update_recorder ON public.team_pokemon_status;
CREATE POLICY team_pokemon_status_update_recorder ON public.team_pokemon_status
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (
    public.is_league_commissioner(league_id, (SELECT public.clerk_user_id()))
    OR EXISTS (
      SELECT 1 FROM public.match_pokemon_kos k
        JOIN public.matches m ON m.id = k.match_id
        JOIN public.teams t ON t.id IN (m.home_team_id, m.away_team_id)
       WHERE k.pick_id = team_pokemon_status.pick_id AND k.is_death AND t.owner_id = (SELECT public.clerk_user_id()))
  )
  WITH CHECK (
    public.is_league_commissioner(league_id, (SELECT public.clerk_user_id()))
    OR (status = 'dead' AND EXISTS (
      SELECT 1 FROM public.match_pokemon_kos k
        JOIN public.matches m ON m.id = k.match_id
        JOIN public.teams t ON t.id IN (m.home_team_id, m.away_team_id)
       WHERE k.pick_id = team_pokemon_status.pick_id AND k.is_death AND t.owner_id = (SELECT public.clerk_user_id())
         AND k.match_id = team_pokemon_status.death_match_id))
  );

-- A trigger and not column grants: creating a league upserts whole rows, which needs UPDATE on every column.
CREATE OR REPLACE FUNCTION public.team_pokemon_status_client_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_open text[] := ARRAY['status', 'death_match_id', 'death_date', 'death_details', 'updated_at'];
BEGIN
  IF current_user IN ('anon', 'authenticated') AND to_jsonb(NEW) - c_open IS DISTINCT FROM to_jsonb(OLD) - c_open THEN
    RAISE EXCEPTION 'Only the death mark of a Pokemon can be changed.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.team_pokemon_status_client_columns() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER team_pokemon_status_client_columns BEFORE UPDATE ON public.team_pokemon_status
  FOR EACH ROW EXECUTE FUNCTION public.team_pokemon_status_client_columns();

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '072_pokemon_record_recount',
  'pokemon_match_results records what each match added to matches_played / matches_won; a trigger on matches keeps both in step with the result for every way of recording, except matches completed before it (pokemon_match_results_old), and increment_pokemon_match_stats does nothing; clients update only the death mark on team_pokemon_status, as commissioner or as a coach of the match with the death.',
  'DROP TRIGGER matches_record_pokemon ON public.matches; DROP FUNCTION public.matches_record_pokemon(); DROP TABLE public.pokemon_match_results, public.pokemon_match_results_old; DROP FUNCTION public.pokemon_match_results_apply(); restore increment_pokemon_match_stats from 20261130220200; DROP POLICY team_pokemon_status_update_recorder ON public.team_pokemon_status; DROP TRIGGER team_pokemon_status_client_columns ON public.team_pokemon_status; DROP FUNCTION public.team_pokemon_status_client_columns();'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '072_pokemon_record_recount');
