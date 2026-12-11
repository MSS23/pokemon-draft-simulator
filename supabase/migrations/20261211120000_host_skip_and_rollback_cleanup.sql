-- 057: host Skip goes through the server engine; undo and reset clear skip state.
--
-- 1. host_skip_turn(draft): the host's Skip button used to write
--    current_turn + 1 straight to drafts. In a wishlist_then_skip draft that
--    recorded no owed pick (the team ended one Pokemon short) and, on the last
--    turn, left the room live with nobody on the clock. It now runs the same
--    code as a timeout: system_timeout_skip in wishlist_then_skip drafts,
--    system_advance_turn otherwise.
-- 2. drafts_clear_skip_state: when a draft is reset to setup, or its turn moves
--    back (undo), owed picks from the rolled-back turns and the pending
--    timeout penalty are removed. reset_draft and undo_last_pick predate the
--    skip tables and left them behind.
-- 3. picks_requeue_wishlist: a deleted pick (undo, reset) makes that Pokemon
--    available again in every queue of the draft.

CREATE OR REPLACE FUNCTION public.host_skip_turn(p_draft_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draft  public.drafts%ROWTYPE;
  v_result jsonb;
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

CREATE OR REPLACE FUNCTION public.drafts_clear_skip_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'setup' AND OLD.status IS DISTINCT FROM 'setup' THEN
    DELETE FROM public.draft_owed_picks WHERE draft_id = NEW.id;
    UPDATE public.teams SET timeout_penalty_pending = false
     WHERE draft_id = NEW.id AND timeout_penalty_pending;
  ELSIF NEW.current_turn < OLD.current_turn THEN
    DELETE FROM public.draft_owed_picks
     WHERE draft_id = NEW.id AND skipped_turn >= NEW.current_turn;
    UPDATE public.teams SET timeout_penalty_pending = false
     WHERE draft_id = NEW.id AND timeout_penalty_pending;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS drafts_clear_skip_state ON public.drafts;
CREATE TRIGGER drafts_clear_skip_state
  AFTER UPDATE OF status, current_turn ON public.drafts
  FOR EACH ROW EXECUTE FUNCTION public.drafts_clear_skip_state();

CREATE OR REPLACE FUNCTION public.picks_requeue_wishlist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.wishlist_items SET is_available = true
   WHERE draft_id = OLD.draft_id AND pokemon_id = OLD.pokemon_id AND NOT is_available;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS picks_requeue_wishlist ON public.picks;
CREATE TRIGGER picks_requeue_wishlist
  AFTER DELETE ON public.picks
  FOR EACH ROW EXECUTE FUNCTION public.picks_requeue_wishlist();

REVOKE ALL ON FUNCTION public.drafts_clear_skip_state() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.picks_requeue_wishlist() FROM PUBLIC, anon, authenticated;
