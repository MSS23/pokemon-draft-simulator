-- Batch 3 (B): commissioner power-rules.
--
-- The rules themselves live in drafts.settings (teraCaptains, formePricing,
-- complexBans, teraCaptainDeclarations, quietHours) and are written only by
-- server routes with the service role (src/app/api/draft/[id]/rules and
-- .../tera-captains, src/app/api/draft/create). This migration adds:
--
-- 1. merge_draft_settings(draft, patch, deep): one UPDATE that merges patch
--    keys into drafts.settings, so a rules save never overwrites a key another
--    writer changed meanwhile (teamSheets, the server turn clock). deep = true
--    merges object values one level down (one team's Tera Captain declaration
--    into teraCaptainDeclarations). A null value turns that rule off. Service
--    role only. The routes fall back to read-merge-write until this is applied.
--
-- 2. Forme exclusivity on picks, only for drafts whose settings say
--    formePricing.mode = 'separate' and exclusive is not false, using the
--    server-computed formePricing.groups (draft id -> species slug):
--    - a pick whose species already has a drafted forme is rejected with a
--      sentence the draft room shows as is;
--    - after a pick, the other formes of that species get is_legal = false in
--      pokemon_tiers, so make_draft_pick, auto-pick and the "can anyone still
--      pick" check all skip them without changes;
--    - deleting a pick (undo, reset) makes them legal again when no forme of
--      that species is still drafted.
--    Drafts without the key are untouched: the trigger returns at once.
--
-- Idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS, guarded ledger row.

CREATE OR REPLACE FUNCTION public.merge_draft_settings(p_draft_id uuid, p_patch jsonb, p_deep boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_settings jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'Settings patch must be an object' USING ERRCODE = '22023';
  END IF;

  UPDATE public.drafts d
  SET settings = CASE WHEN p_deep THEN
        COALESCE(d.settings, '{}'::jsonb) || (
          SELECT COALESCE(jsonb_object_agg(e.key,
                   CASE WHEN jsonb_typeof(e.value) = 'object'
                             AND jsonb_typeof(COALESCE(d.settings, '{}'::jsonb) -> e.key) = 'object'
                        THEN (d.settings -> e.key) || e.value
                        ELSE e.value END), '{}'::jsonb)
          FROM jsonb_each(p_patch) e)
      ELSE COALESCE(d.settings, '{}'::jsonb) || p_patch END
  WHERE d.id = p_draft_id
  RETURNING d.settings INTO v_settings;

  RETURN v_settings;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.merge_draft_settings(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_draft_settings(uuid, jsonb, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.picks_forme_exclusivity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.picks%ROWTYPE;
  v_pricing jsonb;
  v_groups jsonb;
  v_species text;
  v_taken text;
BEGIN
  v_row := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT d.settings -> 'formePricing' INTO v_pricing FROM public.drafts d WHERE d.id = v_row.draft_id;
  IF v_pricing IS NULL
     OR v_pricing ->> 'mode' IS DISTINCT FROM 'separate'
     OR v_pricing -> 'exclusive' = 'false'::jsonb THEN
    RETURN NULL;
  END IF;
  v_groups := v_pricing -> 'groups';
  IF jsonb_typeof(v_groups) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  v_species := v_groups ->> v_row.pokemon_id;
  IF v_species IS NULL THEN RETURN NULL; END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT p.pokemon_name INTO v_taken
    FROM public.picks p
    WHERE p.draft_id = v_row.draft_id
      AND p.id <> v_row.id
      AND v_groups ->> p.pokemon_id = v_species
    LIMIT 1;
    IF v_taken IS NOT NULL THEN
      RAISE EXCEPTION '% is already drafted, and this draft allows one forme per species.', v_taken
        USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.pokemon_tiers pt
    SET is_legal = false
    WHERE pt.draft_id = v_row.draft_id
      AND pt.pokemon_id <> v_row.pokemon_id
      AND v_groups ->> pt.pokemon_id = v_species;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.picks p
    WHERE p.draft_id = v_row.draft_id AND p.id <> v_row.id AND v_groups ->> p.pokemon_id = v_species
  ) THEN
    UPDATE public.pokemon_tiers pt
    SET is_legal = true
    WHERE pt.draft_id = v_row.draft_id
      AND v_groups ->> pt.pokemon_id = v_species;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.picks_forme_exclusivity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS picks_forme_exclusivity ON public.picks;
CREATE TRIGGER picks_forme_exclusivity
  AFTER INSERT OR DELETE ON public.picks
  FOR EACH ROW EXECUTE FUNCTION public.picks_forme_exclusivity();

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '062_league_power_rules',
  'merge_draft_settings RPC (service role) for power-rule writes, and the picks_forme_exclusivity trigger: one forme per species in drafts with settings.formePricing separate + exclusive.',
  'DROP TRIGGER picks_forme_exclusivity ON public.picks; DROP FUNCTION public.picks_forme_exclusivity(); DROP FUNCTION public.merge_draft_settings(uuid, jsonb, boolean);'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '062_league_power_rules');
