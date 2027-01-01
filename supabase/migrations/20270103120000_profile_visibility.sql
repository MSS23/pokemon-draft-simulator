-- 071: the profile visibility people chose in Settings is enforced (user_profiles.preferences.privacy.profileVisibility).
--
--   public       anyone. Also when nothing was ever chosen: the app always said a profile is public.
--   league_only  the owner, and signed-in people who play in or host a draft (so also a league) with them.
--   private      the owner only. Also for a saved value this file cannot read: somebody made a choice, and
--                hiding a profile by mistake can be undone, showing one cannot.
--
-- Hidden means the whole user_profiles row (name, username, avatar, bio, nationality, favourite Pokemon,
-- socials) and the player's rows in user_league_history. Rooms, standings, team lists, rosters and results
-- read participants, teams, standings and picks, so the name somebody plays under stays there.
--
--   * No recursion and no lookup per row: my_draft_mates() is SECURITY DEFINER, takes no argument, and the
--     policy runs it at most once per statement, only when a league_only row is met.
--   * Spectators do not count: anyone may watch a public draft. Every row used here (host, team owner, seated
--     participant) is written by the server only, so nobody can add a stranger to their own draft to read them.
--   * A player without a profile row is absent from user_league_history for others too; otherwise
--     "history but no profile" would give away a hidden profile.
--   * get_profile_visibility() also tells the app that this file is applied.
--
-- Idempotent. Independent of 068, 069 and 070. No data changes. Run with SET lock_timeout = '500ms', again if
-- it stops. Deploy the app first: an older app shows its own error or "no public profile yet" for a hidden profile.

CREATE OR REPLACE FUNCTION public.profile_visibility(p_preferences jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_preferences->'privacy'->>'profileVisibility' IN ('public', 'league_only', 'private')
      THEN p_preferences->'privacy'->>'profileVisibility'
    WHEN p_preferences IS NULL THEN 'public'
    WHEN jsonb_typeof(p_preferences) = 'object' AND NOT p_preferences ? 'privacy' THEN 'public'
    WHEN jsonb_typeof(p_preferences->'privacy') = 'object' AND NOT p_preferences->'privacy' ? 'profileVisibility' THEN 'public'
    ELSE 'private'
  END;
$function$;
COMMENT ON FUNCTION public.profile_visibility(jsonb) IS
  'public, league_only or private from user_profiles.preferences. Nothing chosen = public; an unreadable choice = private.';
-- The policies run it as the reading role. It reads no table.
REVOKE ALL ON FUNCTION public.profile_visibility(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.profile_visibility(jsonb) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_draft_mates()
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH me AS (SELECT public.clerk_user_id() AS id),
  seats AS (
    SELECT d.id FROM drafts d, me WHERE d.host_id = me.id
    UNION SELECT t.draft_id FROM teams t, me WHERE t.owner_id = me.id
    UNION SELECT p.draft_id FROM participants p, me WHERE p.user_id = me.id AND p.team_id IS NOT NULL
  ),
  mine AS (SELECT d.id, d.host_id FROM drafts d JOIN seats s ON s.id = d.id WHERE d.deleted_at IS NULL)
  SELECT m.host_id FROM mine m WHERE m.host_id IS NOT NULL
  UNION SELECT t.owner_id FROM teams t JOIN mine m ON m.id = t.draft_id WHERE t.owner_id IS NOT NULL
  UNION SELECT p.user_id FROM participants p JOIN mine m ON m.id = p.draft_id WHERE p.team_id IS NOT NULL AND p.user_id IS NOT NULL;
$function$;
COMMENT ON FUNCTION public.my_draft_mates() IS
  'User ids of everyone who plays in or hosts a draft that the caller plays in or hosts. Spectators and deleted drafts do not count.';
REVOKE ALL ON FUNCTION public.my_draft_mates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_draft_mates() TO authenticated, service_role;

DROP POLICY IF EXISTS user_profiles_select ON public.user_profiles;
CREATE POLICY user_profiles_select ON public.user_profiles
  FOR SELECT TO anon, authenticated USING (public.profile_visibility(preferences) = 'public');
DROP POLICY IF EXISTS user_profiles_select_member ON public.user_profiles;
CREATE POLICY user_profiles_select_member ON public.user_profiles
  FOR SELECT TO authenticated USING (
    user_id = (SELECT public.clerk_user_id())
    OR (public.profile_visibility(preferences) = 'league_only' AND user_id IN (SELECT public.my_draft_mates()))
  );

-- Same columns as before (20260324114032); only the WHERE is new. security_invoker must be named again: REPLACE resets it.
CREATE OR REPLACE VIEW public.user_league_history WITH (security_invoker = on) AS
SELECT
  -- League metadata
  l.id as league_id,
  l.name as league_name,
  l.status as league_status,
  l.start_date,
  l.end_date,
  l.total_weeks,
  l.current_week,
  l.draft_id,

  -- Team info
  t.id as team_id,
  t.name as team_name,
  t.owner_id as user_id,

  -- League team info
  lt.id as league_team_id,
  lt.seed,
  lt.final_placement,

  -- Standings data (wins, losses, rank)
  s.id as standings_id,
  COALESCE(s.wins, 0) as wins,
  COALESCE(s.losses, 0) as losses,
  COALESCE(s.draws, 0) as draws,
  COALESCE(s.points_for, 0) as points_for,
  COALESCE(s.points_against, 0) as points_against,
  COALESCE(s.rank, 0) as current_rank,
  s.current_streak,

  -- Team count in league
  (SELECT COUNT(*) FROM league_teams WHERE league_id = l.id) as total_teams,

  -- Pick count for this team
  (SELECT COUNT(*) FROM picks WHERE team_id = t.id) as total_picks

FROM leagues l
JOIN league_teams lt ON lt.league_id = l.id
JOIN teams t ON t.id = lt.team_id
LEFT JOIN standings s ON s.league_id = l.id AND s.team_id = t.id
-- The profile row is read under its own policies, so this line follows the same setting.
WHERE t.owner_id = (SELECT public.clerk_user_id())
   OR EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.user_id = t.owner_id);

CREATE OR REPLACE FUNCTION public.get_profile_visibility()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce((SELECT public.profile_visibility(preferences) FROM user_profiles WHERE user_id = public.clerk_user_id()), 'public');
$function$;
COMMENT ON FUNCTION public.get_profile_visibility() IS 'Who can see the caller''s own profile: public, league_only or private.';
REVOKE ALL ON FUNCTION public.get_profile_visibility() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile_visibility() TO authenticated, service_role;

-- One statement on the saved row, so no other preference is overwritten with a page's old copy.
CREATE OR REPLACE FUNCTION public.set_profile_visibility(p_visibility text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_visibility IS NULL OR p_visibility NOT IN ('public', 'league_only', 'private') THEN
    RAISE EXCEPTION 'Unknown profile visibility.' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE user_profiles SET
    preferences = (CASE WHEN jsonb_typeof(preferences) = 'object' THEN preferences ELSE '{}'::jsonb END)
      || jsonb_build_object('privacy',
        (CASE WHEN jsonb_typeof(preferences->'privacy') = 'object' THEN preferences->'privacy' ELSE '{}'::jsonb END)
        || jsonb_build_object('profileVisibility', p_visibility)),
    updated_at = now()
  WHERE user_id = public.clerk_user_id();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found.' USING ERRCODE = 'no_data_found';
  END IF;
END;
$function$;
COMMENT ON FUNCTION public.set_profile_visibility(text) IS 'Sets who can see the caller''s own profile; every other saved preference stays.';
REVOKE ALL ON FUNCTION public.set_profile_visibility(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_profile_visibility(text) TO authenticated, service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '071_profile_visibility',
  'The saved profile visibility (public, league_only, private) decides who can SELECT a user_profiles row and the player''s rows in user_league_history; my_draft_mates() for league_only; get_profile_visibility() and set_profile_visibility(text) for the settings page.',
  'DROP POLICY user_profiles_select_member ON public.user_profiles; DROP POLICY user_profiles_select ON public.user_profiles; CREATE POLICY user_profiles_select ON public.user_profiles FOR SELECT USING (true); re-create user_league_history from 20260324114032 with CREATE OR REPLACE VIEW ... WITH (security_invoker = on); DROP FUNCTION public.set_profile_visibility(text), public.get_profile_visibility(), public.my_draft_mates(), public.profile_visibility(jsonb). This shows every hidden profile to everyone again.'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '071_profile_visibility');
