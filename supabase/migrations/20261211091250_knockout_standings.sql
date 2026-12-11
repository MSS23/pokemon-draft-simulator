-- Tournament (knockout) matches carry bracketMatchId in notes, and
-- recalculate_league_standings skipped every such match, so a tournament's
-- record stayed 0-0-0. Count them when the league itself is a knockout.
-- Round-robin leagues keep excluding their playoff bracket matches.
DO $$
DECLARE
  v_def text;
  v_old constant text := '(m.notes IS NULL OR m.notes NOT LIKE ''%bracketMatchId%'')';
  v_new constant text := '(v_league.league_type = ''knockout'' OR m.notes IS NULL OR m.notes NOT LIKE ''%bracketMatchId%'')';
  v_hits int;
BEGIN
  SELECT pg_get_functiondef('public.recalculate_league_standings(uuid)'::regprocedure) INTO v_def;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits <> 2 THEN
    RAISE EXCEPTION 'recalculate_league_standings: expected 2 bracket filters, found %', v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END $$;
