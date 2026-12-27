-- 060 match reports and Discord webhooks (Batch 2).
--
-- 1. confirm_match_side: an agreed result waits for the commissioner when the
--    league sets settings.requireResultApproval, or when either side's
--    submission carries parser warnings (roster mismatch, unknown faint).
--    Status 'awaiting_approval'. Leagues without the setting and submissions
--    without warnings behave exactly as before. A commissioner's own
--    submission completes as before.
-- 2. approve_match_result(match, side): commissioner-only. Completes an
--    awaiting or disputed match from one side's submission.
-- 3. discord_settings: webhook URLs and Discord config, keyed by draft so a
--    host can connect before the league exists and the league (same draft_id,
--    same team rows) inherits it. Service role only: webhook URLs are secrets
--    and never reach the browser. The server route checks the Clerk user is
--    the draft host or the league commissioner.
--
-- Match report detail (per-game source, replay id, YouTube video, KO events)
-- rides inside each side's submission JSON in matches.notes, so no new match
-- columns are needed and existing matches keep working.

CREATE OR REPLACE FUNCTION public.confirm_match_side(p_match_id uuid, p_side text, p_submission jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_match RECORD;
  v_team_id UUID;
  v_owner TEXT;
  v_commissioner TEXT;
  v_require_approval BOOLEAN;
  v_notes JSONB;
  v_mine JSONB;
  v_other JSONB;
  v_winner UUID;
  v_home INTEGER;
  v_away INTEGER;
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
  SELECT (settings->>'commissionerId'), COALESCE(settings->>'requireResultApproval', '') = 'true'
    INTO v_commissioner, v_require_approval
    FROM leagues WHERE id = v_match.league_id;
  IF v_caller IS DISTINCT FROM v_owner AND v_caller IS DISTINCT FROM v_commissioner THEN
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

  v_notes := v_notes || jsonb_build_object('submissions',
    COALESCE(v_notes->'submissions', '{}'::jsonb) || jsonb_build_object(p_side, p_submission));
  v_mine := p_submission;
  v_other := v_notes #> ARRAY['submissions', CASE WHEN p_side = 'home' THEN 'away' ELSE 'home' END];

  IF v_other IS NULL THEN
    v_status := 'pending';
  ELSIF (v_other->'homeScore') = (v_mine->'homeScore')
    AND (v_other->'awayScore') = (v_mine->'awayScore')
    AND (v_other->>'winnerTeamId') IS NOT DISTINCT FROM (v_mine->>'winnerTeamId') THEN
    v_status := 'confirmed';
  ELSE
    v_status := 'disputed';
  END IF;

  IF v_status = 'confirmed' AND v_caller IS DISTINCT FROM v_commissioner AND (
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
$$;

-- ---------------------------------------------------------------------------
-- approve_match_result: commissioner completes a match from one submission.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_match_result(p_match_id uuid, p_side text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_match RECORD;
  v_commissioner TEXT;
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
  SELECT settings->>'commissionerId' INTO v_commissioner FROM leagues WHERE id = v_match.league_id;
  IF v_caller IS DISTINCT FROM v_commissioner THEN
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
$$;

REVOKE EXECUTE ON FUNCTION public.confirm_match_side(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_match_side(uuid, text, jsonb) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.approve_match_result(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_match_result(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Discord webhook settings (service role only).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.discord_settings (
  draft_id uuid PRIMARY KEY REFERENCES public.drafts(id) ON DELETE CASCADE,
  draft_webhook_url text CHECK (draft_webhook_url IS NULL OR draft_webhook_url LIKE 'https://discord%.com/api/webhooks/%'),
  league_webhook_url text CHECK (league_webhook_url IS NULL OR league_webhook_url LIKE 'https://discord%.com/api/webhooks/%'),
  -- { "<teamId>": "<snowflake>" }
  coach_discord_ids jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(coach_discord_ids) = 'object'),
  -- { "start": "HH:MM", "end": "HH:MM", "timeZone": "Europe/London" } or null
  quiet_hours jsonb CHECK (quiet_hours IS NULL OR jsonb_typeof(quiet_hours) = 'object'),
  -- { "<event>": false } turns an event off; absent = on
  events jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(events) = 'object'),
  -- Last pick count posted for the draft, so a pick is announced once.
  last_pick_posted integer NOT NULL DEFAULT 0,
  -- Last turn announced as on the clock (a skip changes the turn with no pick).
  last_turn_posted integer NOT NULL DEFAULT 0,
  -- Recent one-off posts ('match:<id>', 'trade:<id>', 'waiver:<id>'), so each is sent once.
  posted_keys text[] NOT NULL DEFAULT '{}',
  failure_count integer NOT NULL DEFAULT 0,
  last_status text,
  last_error text,
  last_sent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
ALTER TABLE public.discord_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.discord_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.discord_settings TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '060_match_reports_discord',
  'Result approval (requireResultApproval, parser warnings hold agreed results as awaiting_approval), approve_match_result RPC, service-role-only discord_settings (per draft) for webhook URLs.',
  'DROP TABLE public.discord_settings; DROP FUNCTION public.approve_match_result(uuid, text); re-apply confirm_match_side from 20261124150200_league_results_rpcs.sql.'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '060_match_reports_discord');
