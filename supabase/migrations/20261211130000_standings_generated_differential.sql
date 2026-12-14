-- 058: recording a league result failed on a database built from these
-- migrations: recalculate_league_standings assigned standings.point_differential,
-- which the bootstrap declares GENERATED ALWAYS AS (points_for - points_against).
-- Postgres refuses that ("can only be updated to DEFAULT"), the trigger on
-- matches raised, and no match could be completed. Same body as
-- 20261124150200 plus the knockout bracket filter from 20261211091250
-- (tournament matches count when the league itself is a knockout), minus the
-- two assignments.

CREATE OR REPLACE FUNCTION public.recalculate_league_standings(p_league_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_team RECORD;
  v_match RECORD;
  v_rank INTEGER := 0;
  v_settings JSONB;
  v_points_per_win INTEGER;
  v_points_per_draw INTEGER;
  v_res CHAR(1);
  v_streak_char CHAR(1);
  v_streak_count INTEGER;
  v_league RECORD;
  v_sibling_id UUID;
BEGIN
  IF NOT public.can_manage_league_results(p_league_id) THEN
    RAISE EXCEPTION 'Only league members can recalculate standings' USING ERRCODE = '42501';
  END IF;

  SELECT draft_id, league_type, settings INTO v_league FROM leagues WHERE id = p_league_id;
  v_settings := v_league.settings;
  v_points_per_win := COALESCE((v_settings->>'pointsPerWin')::integer, 3);
  v_points_per_draw := COALESCE((v_settings->>'pointsPerDraw')::integer, 1);

  -- Cross-conference matches are stored in one conference's league row but
  -- involve a team from the sibling conference; include the sibling's
  -- matches too. Updates below are scoped to this league's standings rows.
  v_sibling_id := NULL;
  IF v_league.league_type IN ('split_conference_a', 'split_conference_b') THEN
    SELECT id INTO v_sibling_id FROM leagues
     WHERE draft_id = v_league.draft_id
       AND id <> p_league_id
       AND league_type IN ('split_conference_a', 'split_conference_b')
     LIMIT 1;
  END IF;

  UPDATE standings SET
    wins = 0, losses = 0, draws = 0,
    points_for = 0, points_against = 0,
    rank = 0,
    current_streak = NULL,
    updated_at = NOW()
  WHERE league_id = p_league_id;

  FOR v_match IN
    SELECT * FROM matches m
    WHERE m.league_id IN (p_league_id, v_sibling_id)
      AND m.status = 'completed'
      -- playoff/knockout rows must not pollute regular-season standings
      AND (v_league.league_type = 'knockout' OR m.notes IS NULL OR m.notes NOT LIKE '%bracketMatchId%')
    ORDER BY COALESCE(m.completed_at, m.updated_at) ASC
  LOOP
    UPDATE standings SET
      points_for = points_for + COALESCE(v_match.home_score, 0),
      points_against = points_against + COALESCE(v_match.away_score, 0),
      wins = wins + CASE WHEN v_match.winner_team_id = v_match.home_team_id THEN 1 ELSE 0 END,
      losses = losses + CASE WHEN v_match.winner_team_id = v_match.away_team_id THEN 1 ELSE 0 END,
      draws = draws + CASE WHEN v_match.winner_team_id IS NULL THEN 1 ELSE 0 END,
      updated_at = NOW()
    WHERE league_id = p_league_id AND team_id = v_match.home_team_id;

    UPDATE standings SET
      points_for = points_for + COALESCE(v_match.away_score, 0),
      points_against = points_against + COALESCE(v_match.home_score, 0),
      wins = wins + CASE WHEN v_match.winner_team_id = v_match.away_team_id THEN 1 ELSE 0 END,
      losses = losses + CASE WHEN v_match.winner_team_id = v_match.home_team_id THEN 1 ELSE 0 END,
      draws = draws + CASE WHEN v_match.winner_team_id IS NULL THEN 1 ELSE 0 END,
      updated_at = NOW()
    WHERE league_id = p_league_id AND team_id = v_match.away_team_id;
  END LOOP;

  -- point_differential is GENERATED in a database built from these migrations
  -- (bootstrap) and may be a plain column in an older one. Write it only when
  -- it is plain; writing a generated column raises an error.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'standings'
       AND column_name = 'point_differential' AND is_generated = 'NEVER'
  ) THEN
    EXECUTE 'UPDATE public.standings SET point_differential = points_for - points_against WHERE league_id = $1'
      USING p_league_id;
  END IF;

  -- Streaks: walk each team's completed matches from most recent backwards
  FOR v_team IN
    SELECT team_id FROM standings WHERE league_id = p_league_id
  LOOP
    v_streak_char := NULL;
    v_streak_count := 0;
    FOR v_match IN
      SELECT winner_team_id FROM matches m
       WHERE m.league_id IN (p_league_id, v_sibling_id)
         AND m.status = 'completed'
         AND (v_league.league_type = 'knockout' OR m.notes IS NULL OR m.notes NOT LIKE '%bracketMatchId%')
         AND (m.home_team_id = v_team.team_id OR m.away_team_id = v_team.team_id)
       ORDER BY COALESCE(m.completed_at, m.updated_at) DESC
    LOOP
      v_res := CASE
        WHEN v_match.winner_team_id = v_team.team_id THEN 'W'
        WHEN v_match.winner_team_id IS NULL THEN 'D'
        ELSE 'L'
      END;
      IF v_streak_char IS NULL THEN
        v_streak_char := v_res; v_streak_count := 1;
      ELSIF v_res = v_streak_char THEN
        v_streak_count := v_streak_count + 1;
      ELSE
        EXIT;
      END IF;
    END LOOP;
    UPDATE standings
       SET current_streak = CASE WHEN v_streak_char IS NULL THEN NULL
                                 ELSE v_streak_char || v_streak_count::text END
     WHERE league_id = p_league_id AND team_id = v_team.team_id;
  END LOOP;

  v_rank := 0;
  FOR v_team IN
    SELECT id FROM standings
    WHERE league_id = p_league_id
    ORDER BY
      (wins * v_points_per_win + draws * v_points_per_draw) DESC,
      point_differential DESC,
      wins DESC
  LOOP
    v_rank := v_rank + 1;
    UPDATE standings SET rank = v_rank WHERE id = v_team.id;
  END LOOP;
END;
$$;
