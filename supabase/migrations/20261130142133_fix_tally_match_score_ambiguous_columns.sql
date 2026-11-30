-- tally_match_score() raised 42702 (home_team_id is ambiguous with its RETURNS TABLE OUT columns)
-- on every call. Qualify the columns; behaviour otherwise unchanged. SECURITY INVOKER, pinned search_path.
-- Applied to prod via the Supabase connector, recorded as version 20261130142133.
CREATE OR REPLACE FUNCTION public.tally_match_score(p_match_id uuid)
 RETURNS TABLE(home_team_id uuid, away_team_id uuid, home_score integer, away_score integer, ko_count integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_home UUID;
  v_away UUID;
BEGIN
  SELECT m.home_team_id, m.away_team_id INTO v_home, v_away
  FROM public.matches m WHERE m.id = p_match_id;

  RETURN QUERY
  SELECT
    v_home,
    v_away,
    COALESCE((SELECT COUNT(*)::int FROM public.match_pokemon_kos k
              WHERE k.match_id = p_match_id AND k.scorer_team_id = v_home), 0),
    COALESCE((SELECT COUNT(*)::int FROM public.match_pokemon_kos k
              WHERE k.match_id = p_match_id AND k.scorer_team_id = v_away), 0),
    COALESCE((SELECT COUNT(*)::int FROM public.match_pokemon_kos k
              WHERE k.match_id = p_match_id AND k.scorer_team_id IS NOT NULL), 0);
END;
$function$;