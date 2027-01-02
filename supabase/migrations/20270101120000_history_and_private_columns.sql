-- 069: KO history survives a free agency drop; custom pools, profile columns and the auto-draft flag
-- become private; match results compare the series; the draft host counts as commissioner everywhere.
--
--   1. A claim deletes the dropped pick, and the foreign keys deleted its KO rows and status row with it.
--      dropped_picks keeps the Pokemon under its old pick id, and the rows move to dropped_pick_id /
--      dropped_scorer_pick_id. The keys on picks stay as they are: undo, reset, removing a team and
--      deleting a draft still delete the history. waiver_claims had no delete rule on its league and team,
--      so a league with one claim could not be deleted; its claims now go with it.
--   2. custom_formats was readable by everyone. Now: public formats, the creator, and people who can view
--      a draft that uses it. A format is created under the caller's own id only.
--   3. user_profiles was readable by everyone in full. Clients now have SELECT on the public columns only;
--      get_my_profile() returns the caller's own full row.
--   4. participants.auto_draft was readable by the whole room and hints at a private queue. The opt-in
--      moves to auto_draft_opt_ins, which only its owner reads. The old column stays, always false.
--   5. confirm_match_side compared the winner and the KO totals, so a 2-0 and a 2-1 confirmed each other.
--      It now compares the games won too, when both sides sent them. Two tabs of one side also replaced
--      each other's result unseen: a submission that says what it was based on (basedOn = the
--      submittedAt of that side's result on the page, null for none) is now refused over a newer one.
--   6. Policies and functions that knew only settings.commissionerId use is_league_commissioner (066),
--      which falls back to the draft host.
--
-- Idempotent. Order: deploy the app, then apply 066, 067, 068 and this file. The app works without all
-- four. Older app code reads user_profiles with select('*'), which fails from here on, and reads
-- auto_draft from participants.

-- Every busy table this file changes, locked before the first change. Requests take these locks in any
-- order, so a wait could deadlock: each attempt gives up after 0.3 s (a deadlock is called after 1 s),
-- lets go of everything and tries again. If all attempts fail, nothing has changed: run the file again.
DO $$
BEGIN
  PERFORM set_config('lock_timeout', '300ms', true);
  FOR attempt IN 1..40 LOOP
    BEGIN
      LOCK TABLE public.drafts, public.teams, public.participants, public.custom_formats, public.user_profiles, public.leagues, public.league_teams, public.matches, public.waiver_claims, public.picks, public.match_pokemon_kos, public.team_pokemon_status IN ACCESS EXCLUSIVE MODE;
      -- Both exist only when the file runs again.
      IF to_regclass('public.auto_draft_opt_ins') IS NOT NULL THEN
        LOCK TABLE public.dropped_picks, public.auto_draft_opt_ins IN ACCESS EXCLUSIVE MODE;
      END IF;
      EXIT;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempt = 40 THEN RAISE; END IF;
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
END $$;
SET LOCAL lock_timeout = '5s';

-- 1. KO history of dropped picks --------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dropped_picks (
  id uuid PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  pokemon_id text NOT NULL,
  pokemon_name text NOT NULL,
  cost integer NOT NULL,
  dropped_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.dropped_picks IS
  'Pokemon dropped in free agency, under their old picks.id, so KO rows and match reports can still name them. Written by a trigger only.';
CREATE INDEX IF NOT EXISTS idx_dropped_picks_draft ON public.dropped_picks (draft_id);
CREATE INDEX IF NOT EXISTS idx_dropped_picks_team ON public.dropped_picks (team_id);
ALTER TABLE public.dropped_picks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dropped_picks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.dropped_picks TO anon, authenticated;
GRANT ALL ON public.dropped_picks TO service_role;
DROP POLICY IF EXISTS dropped_picks_select ON public.dropped_picks;
CREATE POLICY dropped_picks_select ON public.dropped_picks
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));

-- Same delete rules as the keys on picks.
ALTER TABLE public.match_pokemon_kos
  ADD COLUMN IF NOT EXISTS dropped_pick_id uuid REFERENCES public.dropped_picks(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS dropped_scorer_pick_id uuid REFERENCES public.dropped_picks(id) ON DELETE SET NULL;
ALTER TABLE public.team_pokemon_status
  ADD COLUMN IF NOT EXISTS dropped_pick_id uuid REFERENCES public.dropped_picks(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_match_kos_dropped_pick ON public.match_pokemon_kos (dropped_pick_id) WHERE dropped_pick_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_match_kos_dropped_scorer ON public.match_pokemon_kos (dropped_scorer_pick_id) WHERE dropped_scorer_pick_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pokemon_status_dropped_pick ON public.team_pokemon_status (dropped_pick_id) WHERE dropped_pick_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_waiver_claims_dropped_pick ON public.waiver_claims (dropped_pick_id) WHERE dropped_pick_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.picks_keep_dropped_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- A claim is saved as completed, naming the pick, just before the pick is deleted. Nothing else
  -- deletes a pick that a completed claim names, because the delete clears that column.
  IF NOT EXISTS (SELECT 1 FROM waiver_claims WHERE dropped_pick_id = OLD.id AND status = 'completed') THEN
    RETURN OLD;
  END IF;
  INSERT INTO dropped_picks (id, draft_id, team_id, pokemon_id, pokemon_name, cost)
  VALUES (OLD.id, OLD.draft_id, OLD.team_id, OLD.pokemon_id, OLD.pokemon_name, OLD.cost)
  ON CONFLICT (id) DO NOTHING;
  UPDATE match_pokemon_kos SET dropped_pick_id = OLD.id, pick_id = NULL WHERE pick_id = OLD.id;
  UPDATE match_pokemon_kos SET dropped_scorer_pick_id = OLD.id, scorer_pick_id = NULL WHERE scorer_pick_id = OLD.id;
  UPDATE team_pokemon_status SET dropped_pick_id = OLD.id, pick_id = NULL WHERE pick_id = OLD.id;
  RETURN OLD;
END;
$function$;
REVOKE ALL ON FUNCTION public.picks_keep_dropped_history() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS picks_keep_dropped_history ON public.picks;
CREATE TRIGGER picks_keep_dropped_history BEFORE DELETE ON public.picks
  FOR EACH ROW EXECUTE FUNCTION public.picks_keep_dropped_history();

-- A reset deletes every pick of the draft; the dropped ones go with them.
CREATE OR REPLACE FUNCTION public.drafts_clear_dropped_picks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  DELETE FROM dropped_picks WHERE draft_id = NEW.id;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.drafts_clear_dropped_picks() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS drafts_clear_dropped_picks ON public.drafts;
CREATE TRIGGER drafts_clear_dropped_picks AFTER UPDATE OF status ON public.drafts
  FOR EACH ROW WHEN (NEW.status = 'setup' AND OLD.status IS DISTINCT FROM 'setup')
  EXECUTE FUNCTION public.drafts_clear_dropped_picks();

ALTER TABLE public.waiver_claims
  DROP CONSTRAINT IF EXISTS waiver_claims_league_id_fkey,
  DROP CONSTRAINT IF EXISTS waiver_claims_team_id_fkey,
  ADD CONSTRAINT waiver_claims_league_id_fkey FOREIGN KEY (league_id) REFERENCES public.leagues(id) ON DELETE CASCADE,
  ADD CONSTRAINT waiver_claims_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE CASCADE;

-- 2. Custom formats ---------------------------------------------------------------------------------

-- SECURITY DEFINER: the policies on drafts hide deleted drafts, whose members keep reading the rest.
CREATE OR REPLACE FUNCTION public.can_view_custom_format(p_format_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN EXISTS (SELECT 1 FROM drafts d WHERE d.custom_format_id = p_format_id AND public.can_view_draft(d.id));
END;
$function$;
COMMENT ON FUNCTION public.can_view_custom_format(uuid) IS
  'True when the caller can view a draft that uses this custom format. Used by custom_formats_select.';
REVOKE ALL ON FUNCTION public.can_view_custom_format(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_custom_format(uuid) TO anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_drafts_custom_format ON public.drafts (custom_format_id);
DROP POLICY IF EXISTS custom_formats_select ON public.custom_formats;
CREATE POLICY custom_formats_select ON public.custom_formats
  FOR SELECT TO anon, authenticated USING (
    (is_public AND deleted_at IS NULL)
    OR created_by_user_id = (SELECT public.clerk_user_id())
    OR public.can_view_custom_format(id)
  );
DROP POLICY IF EXISTS custom_formats_insert ON public.custom_formats;
CREATE POLICY custom_formats_insert ON public.custom_formats
  FOR INSERT TO authenticated WITH CHECK (created_by_user_id = (SELECT public.clerk_user_id()));

-- 3. Profiles ---------------------------------------------------------------------------------------

-- Private from here on: is_admin, is_verified, email, preferences, stats, draft totals and the dates.
-- bio and the social names stay public, because people write them to be shown on their profile.
REVOKE SELECT ON public.user_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, username, display_name, avatar_url, bio, nationality, favorite_pokemon, twitter_profile, twitch_channel)
  ON public.user_profiles TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_profile()
 RETURNS SETOF public.user_profiles
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT * FROM user_profiles WHERE user_id = public.clerk_user_id();
$function$;
COMMENT ON FUNCTION public.get_my_profile() IS
  'The caller''s own user_profiles row with its private columns, which clients cannot select from the table.';
REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated, service_role;

-- 4. Auto-draft opt-in ------------------------------------------------------------------------------

-- A table and not a column grant: Realtime would still send the room an event for each change of the row.
CREATE TABLE IF NOT EXISTS public.auto_draft_opt_ins (
  participant_id uuid PRIMARY KEY REFERENCES public.participants(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.auto_draft_opt_ins IS
  'Participants who pick from their queue at once (a row = on). Private to its owner: with an early pick it reveals a queue. Not in the Realtime publication.';
CREATE INDEX IF NOT EXISTS idx_auto_draft_opt_ins_draft ON public.auto_draft_opt_ins (draft_id);
ALTER TABLE public.auto_draft_opt_ins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auto_draft_opt_ins FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.auto_draft_opt_ins TO authenticated;
GRANT ALL ON public.auto_draft_opt_ins TO service_role;
DROP POLICY IF EXISTS auto_draft_opt_ins_select_own ON public.auto_draft_opt_ins;
CREATE POLICY auto_draft_opt_ins_select_own ON public.auto_draft_opt_ins
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.participants p
     WHERE p.id = auto_draft_opt_ins.participant_id AND p.user_id = (SELECT public.clerk_user_id())
  ));

CREATE OR REPLACE FUNCTION public.set_auto_draft(p_draft_id uuid, p_enabled boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user TEXT := public.clerk_user_id();
BEGIN
  IF v_user IS NULL OR p_draft_id IS NULL OR p_enabled IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM participants WHERE draft_id = p_draft_id AND user_id = v_user) THEN
    RETURN false;
  END IF;
  IF p_enabled THEN
    INSERT INTO auto_draft_opt_ins (participant_id, draft_id)
    SELECT id, draft_id FROM participants WHERE draft_id = p_draft_id AND user_id = v_user
    ON CONFLICT (participant_id) DO NOTHING;
  ELSE
    DELETE FROM auto_draft_opt_ins o USING participants p
     WHERE p.id = o.participant_id AND p.draft_id = p_draft_id AND p.user_id = v_user;
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.set_auto_draft(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_auto_draft(uuid, boolean) TO authenticated, service_role;

INSERT INTO public.auto_draft_opt_ins (participant_id, draft_id)
SELECT id, draft_id FROM public.participants WHERE auto_draft AND draft_id IS NOT NULL
ON CONFLICT (participant_id) DO NOTHING;
UPDATE public.participants SET auto_draft = false WHERE auto_draft;
COMMENT ON COLUMN public.participants.auto_draft IS
  'Unused since 069 and always false: the whole room can read it. See auto_draft_opt_ins.';

-- 5. Match results compare the series ---------------------------------------------------------------

-- Same reading as sentSeries() in src/lib/scouting.ts.
CREATE OR REPLACE FUNCTION public.submitted_series(p_submission jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    (SELECT jsonb_build_array(
              count(*) FILTER (WHERE g->>'winner' = 'home'),
              count(*) FILTER (WHERE g->>'winner' = 'away'))
       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_submission #> '{report,games}') = 'array'
                                      THEN p_submission #> '{report,games}' ELSE '[]'::jsonb END) g
     HAVING count(*) > 0),
    CASE WHEN jsonb_typeof(p_submission->'series') = 'array' THEN p_submission->'series' END
  );
$function$;
COMMENT ON FUNCTION public.submitted_series(jsonb) IS
  'Games won [home, away] in one side''s submission, or NULL when it sent none.';
REVOKE ALL ON FUNCTION public.submitted_series(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submitted_series(jsonb) TO service_role;

-- 060 with the series comparison, and the commissioner test of 066.
CREATE OR REPLACE FUNCTION public.confirm_match_side(p_match_id uuid, p_side text, p_submission jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_match RECORD;
  v_team_id UUID;
  v_owner TEXT;
  v_is_commissioner BOOLEAN;
  v_require_approval BOOLEAN;
  v_notes JSONB;
  v_mine JSONB;
  v_other JSONB;
  v_winner UUID;
  v_home INTEGER;
  v_away INTEGER;
  v_my_series JSONB;
  v_other_series JSONB;
  v_status TEXT;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_side NOT IN ('home', 'away') THEN
    RAISE EXCEPTION 'Invalid side %', p_side;
  END IF;
  IF p_submission IS NULL OR jsonb_typeof(p_submission) <> 'object' THEN
    RAISE EXCEPTION 'Submission must be an object';
  END IF;

  SELECT * INTO v_match FROM matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Match not found'; END IF;
  IF v_match.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Match result has already been confirmed';
  END IF;

  v_team_id := CASE WHEN p_side = 'home' THEN v_match.home_team_id ELSE v_match.away_team_id END;
  SELECT owner_id INTO v_owner FROM teams WHERE id = v_team_id;
  SELECT COALESCE(settings->>'requireResultApproval', '') = 'true' INTO v_require_approval
    FROM leagues WHERE id = v_match.league_id;
  v_is_commissioner := public.is_league_commissioner(v_match.league_id, v_caller);
  IF v_caller IS DISTINCT FROM v_owner AND NOT v_is_commissioner THEN
    RAISE EXCEPTION 'Only the % team owner or the commissioner can submit for that side', p_side
      USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_home := (p_submission->>'homeScore')::INTEGER;
    v_away := (p_submission->>'awayScore')::INTEGER;
    v_winner := NULLIF(p_submission->>'winnerTeamId', '')::UUID;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Invalid submission';
  END;
  IF v_winner IS NULL AND EXISTS (SELECT 1 FROM leagues WHERE id = v_match.league_id AND league_type = 'knockout') THEN
    RAISE EXCEPTION 'A knockout match needs a winner.';
  END IF;
  IF v_home IS NULL OR v_away IS NULL OR v_home < 0 OR v_away < 0 THEN
    RAISE EXCEPTION 'Scores must be non-negative integers';
  END IF;
  IF v_winner IS NOT NULL AND v_winner NOT IN (v_match.home_team_id, v_match.away_team_id) THEN
    RAISE EXCEPTION 'Winner must be one of the two teams';
  END IF;

  BEGIN
    v_notes := COALESCE(v_match.notes::jsonb, '{}'::jsonb);
    IF jsonb_typeof(v_notes) <> 'object' THEN
      v_notes := jsonb_build_object('note', v_match.notes);
    END IF;
  EXCEPTION WHEN others THEN
    v_notes := jsonb_build_object('note', v_match.notes);
  END;

  -- Without the key (older clients, the live scorer, tournaments) the last one sent counts, as before.
  -- 'unknown' stands for a saved result without a time, as on the report page.
  v_mine := NULLIF(v_notes #> ARRAY['submissions', p_side], 'null'::jsonb);
  IF p_submission ? 'basedOn'
    AND (CASE WHEN v_mine IS NOT NULL THEN COALESCE(v_mine->>'submittedAt', 'unknown') END) IS DISTINCT FROM p_submission->>'basedOn' THEN
    RAISE EXCEPTION 'A newer result was sent for this side' USING ERRCODE = 'PT409';
  END IF;

  v_notes := v_notes || jsonb_build_object('submissions',
    COALESCE(v_notes->'submissions', '{}'::jsonb) || jsonb_build_object(p_side, p_submission));
  v_mine := p_submission;
  v_other := v_notes #> ARRAY['submissions', CASE WHEN p_side = 'home' THEN 'away' ELSE 'home' END];

  v_my_series := public.submitted_series(v_mine);
  v_other_series := public.submitted_series(v_other);

  IF v_other IS NULL THEN
    v_status := 'pending';
  ELSIF (v_other->'homeScore') = (v_mine->'homeScore')
    AND (v_other->'awayScore') = (v_mine->'awayScore')
    AND (v_other->>'winnerTeamId') IS NOT DISTINCT FROM (v_mine->>'winnerTeamId')
    AND (v_my_series IS NULL OR v_other_series IS NULL OR v_my_series = v_other_series) THEN
    v_status := 'confirmed';
  ELSE
    v_status := 'disputed';
  END IF;

  IF v_status = 'confirmed' AND NOT v_is_commissioner AND (
    v_require_approval
    OR (jsonb_typeof(v_mine->'warnings') = 'array' AND jsonb_array_length(v_mine->'warnings') > 0)
    OR (jsonb_typeof(v_other->'warnings') = 'array' AND jsonb_array_length(v_other->'warnings') > 0)
  ) THEN
    v_status := 'awaiting_approval';
  END IF;
  v_notes := v_notes || jsonb_build_object('confirmationStatus', v_status);

  IF v_status = 'confirmed' THEN
    UPDATE matches SET
      notes = v_notes::text,
      home_score = v_home,
      away_score = v_away,
      winner_team_id = v_winner,
      status = 'completed',
      completed_at = NOW(),
      updated_at = NOW()
    WHERE id = p_match_id;
  ELSE
    UPDATE matches SET notes = v_notes::text, updated_at = NOW() WHERE id = p_match_id;
  END IF;

  RETURN jsonb_build_object('notes', v_notes, 'status', v_status);
END;
$function$;
REVOKE ALL ON FUNCTION public.confirm_match_side(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_match_side(uuid, text, jsonb) TO authenticated, service_role;

-- 6. One commissioner test --------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.approve_match_result(p_match_id uuid, p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_match RECORD;
  v_notes JSONB;
  v_sub JSONB;
  v_winner UUID;
  v_home INTEGER;
  v_away INTEGER;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_side NOT IN ('home', 'away') THEN
    RAISE EXCEPTION 'Invalid side %', p_side;
  END IF;

  SELECT * INTO v_match FROM matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Match not found'; END IF;
  IF v_match.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Match result has already been confirmed';
  END IF;
  IF NOT public.is_league_commissioner(v_match.league_id, v_caller) THEN
    RAISE EXCEPTION 'Only the commissioner can approve results' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_notes := v_match.notes::jsonb;
  EXCEPTION WHEN others THEN
    v_notes := NULL;
  END;
  v_sub := v_notes #> ARRAY['submissions', p_side];
  IF v_sub IS NULL OR jsonb_typeof(v_sub) <> 'object' THEN
    RAISE EXCEPTION 'That side has not submitted a result';
  END IF;

  v_home := (v_sub->>'homeScore')::INTEGER;
  v_away := (v_sub->>'awayScore')::INTEGER;
  v_winner := NULLIF(v_sub->>'winnerTeamId', '')::UUID;
  IF v_winner IS NULL AND EXISTS (SELECT 1 FROM leagues WHERE id = v_match.league_id AND league_type = 'knockout') THEN
    RAISE EXCEPTION 'A knockout match needs a winner.';
  END IF;
  IF v_home IS NULL OR v_away IS NULL OR v_home < 0 OR v_away < 0 THEN
    RAISE EXCEPTION 'Scores must be non-negative integers';
  END IF;
  IF v_winner IS NOT NULL AND v_winner NOT IN (v_match.home_team_id, v_match.away_team_id) THEN
    RAISE EXCEPTION 'Winner must be one of the two teams';
  END IF;

  v_notes := v_notes || jsonb_build_object('confirmationStatus', 'confirmed', 'approvedSide', p_side, 'approvedAt', NOW());
  UPDATE matches SET
    notes = v_notes::text,
    home_score = v_home,
    away_score = v_away,
    winner_team_id = v_winner,
    status = 'completed',
    completed_at = NOW(),
    updated_at = NOW()
  WHERE id = p_match_id;

  RETURN jsonb_build_object('notes', v_notes, 'status', 'confirmed');
END;
$function$;
REVOKE ALL ON FUNCTION public.approve_match_result(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_match_result(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_match_side(p_match_id uuid, p_side text, p_submission jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller TEXT;
  v_match RECORD;
  v_team_id UUID;
  v_owner TEXT;
  v_notes JSONB;
BEGIN
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_side NOT IN ('home', 'away') THEN
    RAISE EXCEPTION 'Invalid side %', p_side;
  END IF;

  SELECT * INTO v_match FROM matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match not found';
  END IF;
  IF v_match.status = 'completed' THEN
    RAISE EXCEPTION 'Match result has already been confirmed';
  END IF;

  v_team_id := CASE WHEN p_side = 'home' THEN v_match.home_team_id ELSE v_match.away_team_id END;
  SELECT owner_id INTO v_owner FROM teams WHERE id = v_team_id;

  IF v_caller IS DISTINCT FROM v_owner AND NOT public.is_league_commissioner(v_match.league_id, v_caller) THEN
    RAISE EXCEPTION 'Only the % team owner or the commissioner can submit for that side', p_side
      USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_notes := COALESCE(v_match.notes::jsonb, '{}'::jsonb);
    IF jsonb_typeof(v_notes) <> 'object' THEN
      v_notes := jsonb_build_object('note', v_match.notes);
    END IF;
  EXCEPTION WHEN others THEN
    v_notes := jsonb_build_object('note', v_match.notes);
  END;

  v_notes := v_notes || jsonb_build_object('submissions',
    COALESCE(v_notes->'submissions', '{}'::jsonb) || jsonb_build_object(p_side, p_submission));

  UPDATE matches
     SET notes = v_notes::text,
         updated_at = NOW()
   WHERE id = p_match_id;

  RETURN v_notes;
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_match_side(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_match_side(uuid, text, jsonb) TO authenticated, service_role;

DROP POLICY IF EXISTS match_pokemon_kos_update_participant ON public.match_pokemon_kos;
CREATE POLICY match_pokemon_kos_update_participant ON public.match_pokemon_kos
  FOR UPDATE TO authenticated USING (EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.id = match_pokemon_kos.match_id
       AND (public.is_league_commissioner(m.league_id, public.clerk_user_id())
            OR EXISTS (SELECT 1 FROM public.teams t
                        WHERE t.id IN (m.home_team_id, m.away_team_id) AND t.owner_id = public.clerk_user_id()))
  ));
DROP POLICY IF EXISTS match_pokemon_kos_delete_participant ON public.match_pokemon_kos;
CREATE POLICY match_pokemon_kos_delete_participant ON public.match_pokemon_kos
  FOR DELETE TO authenticated USING (EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.id = match_pokemon_kos.match_id
       AND (public.is_league_commissioner(m.league_id, public.clerk_user_id())
            OR EXISTS (SELECT 1 FROM public.teams t
                        WHERE t.id IN (m.home_team_id, m.away_team_id) AND t.owner_id = public.clerk_user_id()))
  ));
DROP POLICY IF EXISTS team_pokemon_status_update_member ON public.team_pokemon_status;
CREATE POLICY team_pokemon_status_update_member ON public.team_pokemon_status
  FOR UPDATE TO authenticated USING (
    public.is_league_commissioner(league_id, public.clerk_user_id())
    OR EXISTS (SELECT 1 FROM public.league_teams lt JOIN public.teams t ON t.id = lt.team_id
                WHERE lt.league_id = team_pokemon_status.league_id AND t.owner_id = public.clerk_user_id())
  );
DROP POLICY IF EXISTS league_teams_update_commish ON public.league_teams;
CREATE POLICY league_teams_update_commish ON public.league_teams
  FOR UPDATE TO authenticated
  USING (public.is_league_commissioner(league_id, public.clerk_user_id()))
  WITH CHECK (public.is_league_commissioner(league_id, public.clerk_user_id()));
DROP POLICY IF EXISTS matches_delete_commish_only ON public.matches;
CREATE POLICY matches_delete_commish_only ON public.matches
  FOR DELETE TO authenticated USING (public.is_league_commissioner(league_id, public.clerk_user_id()));

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '069_history_and_private_columns',
  'dropped_picks plus dropped_pick_id / dropped_scorer_pick_id keep KO rows and status rows of Pokemon dropped in free agency; waiver_claims go with their league or team; custom_formats readable by creator, draft viewers or when public, created under the own id only; SELECT on the public user_profiles columns only, get_my_profile() for the own row; auto_draft_opt_ins replaces participants.auto_draft; confirm_match_side compares the series and refuses to replace a newer result of the same side; is_league_commissioner in confirm_match_side, approve_match_result, submit_match_side and the update / delete policies on match_pokemon_kos, team_pokemon_status, league_teams and matches.',
  'GRANT SELECT ON public.user_profiles TO anon, authenticated; recreate custom_formats_select USING (true) and custom_formats_insert WITH CHECK (clerk_user_id() IS NOT NULL); UPDATE participants SET auto_draft = true WHERE id IN (SELECT participant_id FROM auto_draft_opt_ins), then restore set_auto_draft from 20261201120000 and DROP TABLE auto_draft_opt_ins; restore confirm_match_side and approve_match_result from 20261227120000, submit_match_side from its earlier migration and the five policies from 20260823120000 and later; DROP TRIGGER picks_keep_dropped_history ON picks and drafts_clear_dropped_picks ON drafts; recreate waiver_claims_league_id_fkey and waiver_claims_team_id_fkey without ON DELETE CASCADE; recreate dropped_picks_select USING (true), or the rollback of 068 cannot drop can_view_draft. Keep dropped_picks and its columns: dropping them deletes the kept KO history.'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '069_history_and_private_columns');
