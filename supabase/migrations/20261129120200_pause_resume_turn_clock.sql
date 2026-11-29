-- 053: pause/resume keeps the turn clock, computed by the database (fix plan L3)
--
-- 043's drafts_server_turn_clock forces every changed, non-NULL
-- turn_started_at to NOW(). That overwrote the back-dated value the client
-- sent on resume, so a 120 s turn paused with 90 s left came back with 120 s.
-- This replaces the function so the database owns both ends:
--   active -> paused: settings.pausedRemainingSeconds = timeLimit - elapsed
--                     (clamped to 0..timeLimit), from OLD.turn_started_at and NOW().
--                     Any client-sent value is overwritten.
--   paused -> active: turn_started_at = NOW() - (timeLimit - pausedRemainingSeconds),
--                     and pausedRemainingSeconds is removed from settings.
--                     Falls back to NOW() when nothing was stored.
-- Every other write keeps 043's behaviour (non-NULL turn_started_at -> NOW()).
-- The trigger now also fires on UPDATE OF status, settings so pause (which
-- does not touch turn_started_at) is seen. Idempotent.
--
-- NOT applied anywhere yet: staging first, prod only with Manraj's OK.

CREATE OR REPLACE FUNCTION public.drafts_server_turn_clock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit numeric;
  v_remaining numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_limit := CASE WHEN jsonb_typeof(OLD.settings -> 'timeLimit') = 'number'
                    THEN (OLD.settings ->> 'timeLimit')::numeric END;

    IF OLD.status = 'active' AND NEW.status = 'paused' THEN
      -- A pause that clears turn_started_at (the auction stall in 040) resets
      -- the turn, so nothing is stored and resume starts a full clock.
      IF v_limit > 0 AND OLD.turn_started_at IS NOT NULL AND NEW.turn_started_at IS NOT NULL THEN
        v_remaining := GREATEST(0, LEAST(v_limit,
          CEIL(v_limit - EXTRACT(EPOCH FROM (NOW() - OLD.turn_started_at)))));
        NEW.settings := COALESCE(NEW.settings, '{}'::jsonb)
          || jsonb_build_object('pausedRemainingSeconds', v_remaining);
      ELSE
        NEW.settings := COALESCE(NEW.settings, '{}'::jsonb) - 'pausedRemainingSeconds';
      END IF;
    END IF;

    IF OLD.status = 'paused' AND NEW.status = 'active' THEN
      v_remaining := CASE WHEN jsonb_typeof(OLD.settings -> 'pausedRemainingSeconds') = 'number'
                          THEN (OLD.settings ->> 'pausedRemainingSeconds')::numeric END;
      IF v_limit > 0 AND v_remaining IS NOT NULL THEN
        NEW.turn_started_at := NOW()
          - make_interval(secs => (v_limit - GREATEST(0, LEAST(v_limit, v_remaining)))::double precision);
      ELSE
        NEW.turn_started_at := NOW();
      END IF;
      NEW.settings := COALESCE(NEW.settings, '{}'::jsonb) - 'pausedRemainingSeconds';
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.turn_started_at IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.turn_started_at IS DISTINCT FROM OLD.turn_started_at) THEN
    NEW.turn_started_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.drafts_server_turn_clock() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS drafts_server_turn_clock ON public.drafts;
CREATE TRIGGER drafts_server_turn_clock
  BEFORE INSERT OR UPDATE OF turn_started_at, status, settings ON public.drafts
  FOR EACH ROW EXECUTE FUNCTION public.drafts_server_turn_clock();

-- Staging check: 120 s turn, pause ~30 s in, wait, resume.
--   expected: settings.pausedRemainingSeconds = 90 while paused;
--             after resume NOW() - turn_started_at ~ 30 s and the key is gone.

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '053_pause_resume_turn_clock',
  'drafts_server_turn_clock stores pausedRemainingSeconds on pause and back-dates turn_started_at on resume, so the turn clock continues.',
  'Re-run 20261124150700_server_turn_clock.sql (restores the 043 function and the UPDATE OF turn_started_at trigger).'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '053_pause_resume_turn_clock'
);
