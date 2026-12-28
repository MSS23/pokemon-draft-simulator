-- Batch 4 (F3): two-sided match rescheduling.
--
-- Until now only the commissioner (matches UPDATE RLS, migration 050) could
-- move a match; a coach's "Reschedule" silently changed no row. This RPC lets
-- a coach propose up to 3 times, the other coach accept one of them, and the
-- commissioner set the time directly. Proposals live in matches.notes under
-- "reschedule" (confirm_match_side merges its "submissions" key and keeps the
-- rest), so no new table or column. Rules are mirrored in
-- src/lib/match-reschedule.ts (tests: tests/match-reschedule.test.ts).
--
-- proposed -> accepted (other coach) | superseded (a new proposal) | set_by_commissioner

CREATE OR REPLACE FUNCTION public.reschedule_match(
  p_match_id uuid,
  p_action text,
  p_times timestamptz[] DEFAULT NULL,
  p_proposal_id text DEFAULT NULL,
  p_time timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_match RECORD;
  v_home_owner TEXT;
  v_away_owner TEXT;
  v_commissioner TEXT;
  v_team UUID;
  v_notes JSONB;
  v_proposals JSONB;
  v_open JSONB;
  v_open_idx INTEGER;
  v_other_owner TEXT;
  v_times JSONB;
  v_distinct INTEGER;
  v_scheduled TIMESTAMPTZ;
  v_now_iso TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Sign in to reschedule.' USING ERRCODE = '28000';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('propose', 'accept', 'set') THEN
    RAISE EXCEPTION 'Unknown reschedule action.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_match FROM matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Match not found' USING ERRCODE = 'P0002'; END IF;
  IF v_match.status NOT IN ('scheduled', 'in_progress') THEN
    RAISE EXCEPTION 'Only an unplayed match can be rescheduled.' USING ERRCODE = '22023';
  END IF;

  SELECT owner_id INTO v_home_owner FROM teams WHERE id = v_match.home_team_id;
  SELECT owner_id INTO v_away_owner FROM teams WHERE id = v_match.away_team_id;
  -- Same fallback as LeagueService.getCommissionerId: settings.commissionerId, else the draft host.
  SELECT COALESCE(l.settings->>'commissionerId', d.host_id) INTO v_commissioner
    FROM leagues l LEFT JOIN drafts d ON d.id = l.draft_id
    WHERE l.id = v_match.league_id;

  BEGIN
    v_notes := COALESCE(v_match.notes::jsonb, '{}'::jsonb);
    IF jsonb_typeof(v_notes) <> 'object' THEN
      v_notes := jsonb_build_object('note', v_match.notes);
    END IF;
  EXCEPTION WHEN others THEN
    v_notes := jsonb_build_object('note', v_match.notes);
  END;

  v_proposals := v_notes #> '{reschedule,proposals}';
  IF v_proposals IS NULL OR jsonb_typeof(v_proposals) <> 'array' THEN
    v_proposals := '[]'::jsonb;
  END IF;

  SELECT e, (ord - 1)::INTEGER INTO v_open, v_open_idx
    FROM jsonb_array_elements(v_proposals) WITH ORDINALITY AS t(e, ord)
    WHERE e->>'status' = 'proposed'
    ORDER BY ord DESC
    LIMIT 1;

  v_scheduled := v_match.scheduled_date;

  IF p_action = 'propose' THEN
    v_team := CASE
      WHEN v_caller = v_home_owner THEN v_match.home_team_id
      WHEN v_caller = v_away_owner THEN v_match.away_team_id
    END;
    IF v_team IS NULL THEN
      RAISE EXCEPTION 'Only the two coaches can propose times.' USING ERRCODE = '42501';
    END IF;
    SELECT count(DISTINCT t) INTO v_distinct FROM unnest(p_times) AS t WHERE t IS NOT NULL;
    IF p_times IS NULL OR v_distinct < 1 OR v_distinct > 3 OR v_distinct <> cardinality(p_times) THEN
      RAISE EXCEPTION 'Propose 1 to 3 times.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(p_times) AS t WHERE t <= NOW()) THEN
      RAISE EXCEPTION 'Proposed times must be in the future.' USING ERRCODE = '22023';
    END IF;
    SELECT jsonb_agg(to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ORDER BY t)
      INTO v_times FROM unnest(p_times) AS t;

    -- A new proposal replaces the open one.
    SELECT COALESCE(jsonb_agg(CASE WHEN e->>'status' = 'proposed'
        THEN e || jsonb_build_object('status', 'superseded', 'resolvedAt', v_now_iso) ELSE e END ORDER BY ord), '[]'::jsonb)
      INTO v_proposals FROM jsonb_array_elements(v_proposals) WITH ORDINALITY AS t(e, ord);
    v_proposals := v_proposals || jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid()::text,
      'byTeamId', v_team,
      'byUserId', v_caller,
      'times', v_times,
      'status', 'proposed',
      'acceptedTime', NULL,
      'createdAt', v_now_iso,
      'resolvedAt', NULL
    ));
    -- Keep the 10 most recent proposals.
    SELECT COALESCE(jsonb_agg(e ORDER BY ord), '[]'::jsonb) INTO v_proposals
      FROM (SELECT e, ord FROM jsonb_array_elements(v_proposals) WITH ORDINALITY AS t(e, ord) ORDER BY ord DESC LIMIT 10) kept;

  ELSIF p_action = 'accept' THEN
    IF v_open IS NULL OR v_open->>'id' IS DISTINCT FROM p_proposal_id THEN
      RAISE EXCEPTION 'That proposal is no longer open.' USING ERRCODE = '22023';
    END IF;
    IF v_open->>'byUserId' = v_caller THEN
      RAISE EXCEPTION 'You cannot accept your own proposal.' USING ERRCODE = '42501';
    END IF;
    v_other_owner := CASE WHEN v_open->>'byTeamId' = v_match.home_team_id::text THEN v_away_owner ELSE v_home_owner END;
    IF v_caller IS DISTINCT FROM v_other_owner THEN
      RAISE EXCEPTION 'Only the other coach can accept.' USING ERRCODE = '42501';
    END IF;
    IF p_time IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_open->'times') AS x WHERE x::timestamptz = p_time
    ) THEN
      RAISE EXCEPTION 'Pick one of the proposed times.' USING ERRCODE = '22023';
    END IF;
    v_proposals := jsonb_set(v_proposals, ARRAY[v_open_idx::text], v_open || jsonb_build_object(
      'status', 'accepted',
      'acceptedTime', to_char(p_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'resolvedAt', v_now_iso
    ));
    v_scheduled := p_time;

  ELSE -- set
    IF v_caller IS DISTINCT FROM v_commissioner THEN
      RAISE EXCEPTION 'Only the commissioner can set the time directly.' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(jsonb_agg(CASE WHEN e->>'status' = 'proposed'
        THEN e || jsonb_build_object('status', 'set_by_commissioner', 'resolvedAt', v_now_iso) ELSE e END ORDER BY ord), '[]'::jsonb)
      INTO v_proposals FROM jsonb_array_elements(v_proposals) WITH ORDINALITY AS t(e, ord);
    v_scheduled := p_time;
  END IF;

  v_notes := v_notes || jsonb_build_object('reschedule', jsonb_build_object('proposals', v_proposals));
  UPDATE matches SET notes = v_notes::text, scheduled_date = v_scheduled, updated_at = NOW()
    WHERE id = p_match_id;

  RETURN jsonb_build_object('reschedule', v_notes->'reschedule', 'scheduledDate', v_scheduled);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reschedule_match(uuid, text, timestamptz[], text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reschedule_match(uuid, text, timestamptz[], text, timestamptz) TO authenticated, service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '065_match_reschedule_proposals',
  'reschedule_match RPC: coach proposes up to 3 times, the other coach accepts one, commissioner sets directly; proposals in matches.notes.reschedule.',
  'DROP FUNCTION public.reschedule_match(uuid, text, timestamptz[], text, timestamptz);'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '065_match_reschedule_proposals');
