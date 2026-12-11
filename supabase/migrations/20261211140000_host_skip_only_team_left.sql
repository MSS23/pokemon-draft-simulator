-- 059: host Skip no longer hands the turn straight back to the only team left.
--
-- In a snake draft where one team can still pick and every other team is full
-- or out of budget, host_skip_turn -> system_advance_turn moved current_turn to
-- that same team's next slot, every time. The draft never ended and
-- current_turn grew without limit (101 in a 2-team, 12-turn draft).
-- The skip is now refused in that case and the host is told to end the draft.
-- When no team at all can pick, the skip still completes the draft as before.
-- wishlist_then_skip drafts are unchanged: their skips are bounded by the
-- make-up queue. Auctions are unchanged (draft_team_can_pick is a snake rule).
--
-- Body = the live definition (migration 057) plus the one new check.

CREATE OR REPLACE FUNCTION public.host_skip_turn(p_draft_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draft  public.drafts%ROWTYPE;
  v_result jsonb;
  v_total_teams integer;
  v_team_id uuid;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draft not found';
  END IF;
  IF v_draft.host_id IS DISTINCT FROM public.clerk_user_id() THEN
    RAISE EXCEPTION 'Only the host can skip a turn' USING ERRCODE = '42501';
  END IF;
  IF v_draft.status <> 'active' THEN
    RAISE EXCEPTION 'The draft is not active';
  END IF;

  IF COALESCE(v_draft.settings->>'timeoutAction', '') <> 'wishlist_then_skip'
     AND v_draft.format IS DISTINCT FROM 'auction' THEN
    SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
    v_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);
    IF v_team_id IS NOT NULL
       AND public.draft_team_can_pick(p_draft_id, v_team_id)
       AND NOT EXISTS (
         SELECT 1 FROM public.teams t
         WHERE t.draft_id = p_draft_id AND t.id <> v_team_id
           AND public.draft_team_can_pick(p_draft_id, t.id)
       ) THEN
      RAISE EXCEPTION 'No other team can pick. End the draft to finish it.';
    END IF;
  END IF;

  IF v_draft.settings->>'timeoutAction' = 'wishlist_then_skip' THEN
    v_result := public.system_timeout_skip(p_draft_id, v_draft.current_turn);
  ELSE
    v_result := public.system_advance_turn(p_draft_id, v_draft.current_turn);
  END IF;

  -- A timer change the host queued for "next turn" starts now.
  UPDATE public.drafts
     SET settings = (settings - 'pendingTimerChange')
                    || jsonb_build_object('timeLimit', settings->'pendingTimerChange')
   WHERE id = p_draft_id AND settings ? 'pendingTimerChange';

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.host_skip_turn(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.host_skip_turn(uuid) TO authenticated;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '059_host_skip_only_team_left',
       'host_skip_turn refuses to skip the only team that can still pick (the turn came straight back and current_turn grew without end).',
       'Re-run the host_skip_turn definition from 20261211120000_host_skip_and_rollback_cleanup.sql.'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '059_host_skip_only_team_left');
