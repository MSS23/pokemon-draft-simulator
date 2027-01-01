-- 070: limits on what an account can write straight to the database, past the app and its rate limits.
-- Independent of 068 and 069: runs before or after them. Run with SET lock_timeout = '500ms', again if it stops.

-- The app writes neither table from the browser (custom pools are saved by /api/draft/create, service role).
REVOKE INSERT, UPDATE, DELETE ON public.spectator_events, public.custom_formats FROM PUBLIC, anon, authenticated;

-- Well above what the app allows (50 to 64 characters), so only a hand-made request meets them.
ALTER TABLE public.teams DROP CONSTRAINT IF EXISTS teams_text_limits;
ALTER TABLE public.teams ADD CONSTRAINT teams_text_limits CHECK (
  length(name) <= 200 AND coalesce(length(logo_url), 0) <= 2048 AND coalesce(length(coach_display_name), 0) <= 200
  AND coalesce(length(discord_handle), 0) <= 200 AND coalesce(length(division_name), 0) <= 200);
ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS user_profiles_text_limits;
ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_text_limits CHECK (
  length(display_name) <= 200 AND coalesce(length(username), 0) <= 200 AND coalesce(length(email), 0) <= 320
  AND coalesce(length(bio), 0) <= 4000 AND coalesce(length(avatar_url), 0) <= 2048
  AND coalesce(length(twitter_profile), 0) <= 500 AND coalesce(length(twitch_channel), 0) <= 500
  AND coalesce(length(favorite_pokemon), 0) <= 200
  AND coalesce(length(preferences::text), 0) <= 20000 AND coalesce(length(stats::text), 0) <= 20000);

-- A league holds teams of its own draft only: a commissioner could add a stranger's team, which then
-- showed the league in that coach's history. Triggers, because 069 replaces the policies.
CREATE OR REPLACE FUNCTION public.league_row_same_draft()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row jsonb := to_jsonb(NEW);
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[v_row->>'team_id', v_row->>'home_team_id', v_row->>'away_team_id']) AS given(id)
      JOIN teams t ON t.id = given.id::uuid
      JOIN leagues l ON l.id = NEW.league_id
     WHERE t.draft_id IS DISTINCT FROM l.draft_id
  ) THEN
    RAISE EXCEPTION 'That team is not in this league''s draft.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.league_row_same_draft() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS league_teams_same_draft ON public.league_teams;
CREATE TRIGGER league_teams_same_draft BEFORE INSERT OR UPDATE OF league_id, team_id ON public.league_teams
  FOR EACH ROW EXECUTE FUNCTION public.league_row_same_draft();
DROP TRIGGER IF EXISTS matches_same_draft ON public.matches;
CREATE TRIGGER matches_same_draft BEFORE INSERT OR UPDATE OF league_id, home_team_id, away_team_id ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.league_row_same_draft();

-- A match is won by one of its two teams.
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_winner_played;
ALTER TABLE public.matches ADD CONSTRAINT matches_winner_played CHECK (winner_team_id IS NULL OR winner_team_id IN (home_team_id, away_team_id));

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '070_client_write_limits',
  'No client writes on spectator_events and custom_formats; length limits on teams and user_profiles text and JSON; league_teams and matches accept only teams of the league''s own draft; a match is won by one of its two teams.',
  'GRANT INSERT, UPDATE, DELETE ON public.spectator_events, public.custom_formats TO anon, authenticated; ALTER TABLE public.teams DROP CONSTRAINT teams_text_limits; ALTER TABLE public.user_profiles DROP CONSTRAINT user_profiles_text_limits; ALTER TABLE public.matches DROP CONSTRAINT matches_winner_played; DROP TRIGGER league_teams_same_draft ON public.league_teams; DROP TRIGGER matches_same_draft ON public.matches; DROP FUNCTION public.league_row_same_draft();'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '070_client_write_limits');
