-- 075: faster reads for members under the rules of 068 and 069. Nobody can read more or less than before.
--
-- can_view_draft(draft_id) runs once per row: about 0.1 ms each, so a coach's price list of 254 rows or a
-- season of KO rows paid for it hundreds of times. The policies now ask my_draft_ids() first, once per
-- statement, and call can_view_draft only for rows of other drafts. The array holds exactly the drafts for
-- which the member part of can_view_draft is true, so "in the array OR can_view_draft" equals can_view_draft.
-- Tables below a league or match gain too, because they read their parent row through its policy.
--
-- The drafts policies stay as they are: a draft row is read one at a time and gained nothing when measured.
--
-- Idempotent. Needs 068 and 069. Running 068 or 069 again puts their slower policies back; run this again after them.
-- Apply with SET lock_timeout = '500ms': each ALTER POLICY locks its table for a moment.

-- my_draft_ids() finds a commissioner's leagues by this; without it every statement would scan all leagues.
CREATE INDEX IF NOT EXISTS idx_leagues_commissioner ON public.leagues ((settings->>'commissionerId'));

-- plpgsql, not sql: its plan is cached. Keep the four lines equal to the member part of can_view_draft (068).
CREATE OR REPLACE FUNCTION public.my_draft_ids()
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller text := public.clerk_user_id();
BEGIN
  IF v_caller IS NULL THEN RETURN '{}'; END IF;
  RETURN ARRAY(
    SELECT p.draft_id FROM participants p WHERE p.user_id = v_caller
    UNION SELECT d.id FROM drafts d WHERE d.host_id = v_caller
    UNION SELECT t.draft_id FROM teams t WHERE t.owner_id = v_caller
    UNION SELECT l.draft_id FROM leagues l WHERE l.settings->>'commissionerId' = v_caller);
END;
$function$;
COMMENT ON FUNCTION public.my_draft_ids() IS
  'Drafts the caller hosts, takes part in, owns a team in or runs a league of. The SELECT policies ask it once per statement; answers for the caller only.';
-- Policies run it as the reading role, anon included.
REVOKE ALL ON FUNCTION public.my_draft_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_draft_ids() TO anon, authenticated, service_role;

-- The inner SELECT makes Postgres call the function once per statement and not once per row.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['teams', 'participants', 'picks', 'pokemon_tiers', 'auctions', 'draft_results', 'spectator_events', 'leagues', 'dropped_picks'] LOOP
    EXECUTE format(
      'ALTER POLICY %I ON public.%I USING (draft_id = ANY ((SELECT public.my_draft_ids())::uuid[]) OR public.can_view_draft(draft_id))',
      t || '_select', t);
  END LOOP;
END $$;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '075_hot_path_indexes',
  'my_draft_ids() (once per statement) in front of can_view_draft (once per row) in the SELECT policies of teams, participants, picks, pokemon_tiers, auctions, draft_results, spectator_events, leagues and dropped_picks; index on leagues.settings->>commissionerId. Access is unchanged.',
  'For each of those tables: ALTER POLICY <table>_select ON public.<table> USING (public.can_view_draft(draft_id)); then DROP FUNCTION public.my_draft_ids(); DROP INDEX public.idx_leagues_commissioner;'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '075_hot_path_indexes');
