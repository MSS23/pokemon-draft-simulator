-- 074: one "it is your pick" push per turn, whoever reports the turn (client, tick route, cron).
-- Independent of 068 to 073. Until it is applied the app offers no push alerts. Run with SET lock_timeout = '500ms'.

-- Server only. A row means: this turn was announced. It holds no personal data and goes with its draft.
CREATE TABLE IF NOT EXISTS public.draft_push_turns (
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  turn integer NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(), -- a caller that sent nothing gives back its own claim only
  PRIMARY KEY (draft_id, turn)
);
ALTER TABLE public.draft_push_turns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.draft_push_turns FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.draft_push_turns TO service_role;

-- Claims the turn and returns the claim's id; NULL = already claimed, or no longer the current turn of a running draft.
-- The draft row is locked while the claim is made (a few milliseconds; the sending happens later, without a lock), so a
-- late claim cannot land after an undo and block the turn when it comes back.
CREATE OR REPLACE FUNCTION public.claim_push_turn(p_draft_id uuid, p_turn integer)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM 1 FROM drafts
    WHERE id = p_draft_id AND current_turn = p_turn AND status = 'active' AND deleted_at IS NULL
    FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO draft_push_turns (draft_id, turn) VALUES (p_draft_id, p_turn)
    ON CONFLICT (draft_id, turn) DO NOTHING
    RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_push_turn(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_turn(uuid, integer) TO service_role;

-- After an undo or a reset the same turn number is a new turn. Not keyed on turn_started_at: a resume changes that.
CREATE OR REPLACE FUNCTION public.drafts_clear_push_turns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  DELETE FROM draft_push_turns WHERE draft_id = NEW.id AND (NEW.status = 'setup' OR turn >= NEW.current_turn);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.drafts_clear_push_turns() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS drafts_clear_push_turns ON public.drafts;
CREATE TRIGGER drafts_clear_push_turns
  AFTER UPDATE OF status, current_turn ON public.drafts
  FOR EACH ROW WHEN (NEW.current_turn < OLD.current_turn OR (NEW.status = 'setup' AND OLD.status IS DISTINCT FROM 'setup'))
  EXECUTE FUNCTION public.drafts_clear_push_turns();

-- Devices are saved by /api/push/subscribe (service role), which checks the address; the browser never writes them.
REVOKE INSERT, UPDATE, DELETE ON public.push_subscriptions FROM PUBLIC, anon, authenticated;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '074_push_alerts',
  'draft_push_turns (service role only) claims each turn for one push alert, through claim_push_turn (only the current turn of a running draft); a turn that moves back or a reset clears the claim; no client writes on push_subscriptions.',
  'DROP TRIGGER drafts_clear_push_turns ON public.drafts; DROP FUNCTION public.drafts_clear_push_turns(); DROP FUNCTION public.claim_push_turn(uuid, integer); DROP TABLE public.draft_push_turns; GRANT INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '074_push_alerts');
