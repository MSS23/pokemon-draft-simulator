-- Supabase advisor fixes (30 Nov 2026). Applied to prod via the Supabase connector (apply_migration),
-- recorded as version 20261130142115 advisor_view_invoker_search_path.
-- 1) match_score_tally ran as its owner (SECURITY DEFINER view, advisor ERROR 0010).
--    Its only source table, match_pokemon_kos, has RLS with SELECT USING (true) for all roles,
--    so invoker semantics return exactly the same rows to anon and authenticated readers.
ALTER VIEW public.match_score_tally SET (security_invoker = true);

-- 2) Pin search_path on tally_match_score (advisor WARN 0011). It only references public tables.
ALTER FUNCTION public.tally_match_score(uuid) SET search_path = public, pg_temp;