-- 055_timeout_autopick_and_roster_completion
--
-- Prod bug: a timed-out snake turn with no wishlist pick was skipped, and
-- make_draft_pick / system_make_pick / system_advance_turn completed the draft
-- when current_turn passed total_teams * max_picks. Completion was by TURN
-- COUNT, so every skipped turn cost that team a Pokemon for good (drafts ended
-- with a team on 5/6, and a 4 x 8 draft "completed" with 5 picks).
--
-- Now:
--   * draft_team_pick_options(draft, team): undrafted pool entries this team
--     may legally pick right now. Same rules as resolve_draft_pick_rule
--     (custom pool by normalised name, pokemon_tiers is_legal rows and
--     settings.allowedPokemonIds for built-in formats, cost 0-5000, tier from
--     tierConfig) plus roster size, tier caps (tiered) and the budget reserve
--     make_draft_pick enforces (points drafts).
--   * draft_team_can_pick(draft, team): EXISTS over the options.
--   * draft_advance_turn_internal(draft): moves to the next turn whose team can
--     pick (turns of full / stuck teams are skipped automatically). If no team
--     can pick, the draft is completed and turn_started_at cleared. Any
--     2 * total_teams consecutive snake turns cover every team, so the loop is
--     bounded by 2 * total_teams + 1.
--   * make_draft_pick, system_make_pick and system_advance_turn advance through
--     that helper. All guards, error strings, return keys and grants are kept.
--     system_make_pick also gets make_draft_pick's budget-reserve check, so a
--     wishlist auto-pick can no longer strand a team.
--   * system_autopick_cheapest(draft, expected_turn, candidates): on timeout,
--     picks the cheapest legal option for the team on the clock (tie-break:
--     cost, name, id) through system_make_pick, atomically under the draft row
--     lock. Built-in formats take candidates from pokemon_tiers. Custom pools
--     are keyed by name only, and the client maps names to national dex ids
--     with the static dex index (public/data), which Postgres cannot read. So
--     for custom drafts the caller (src/lib/draft-tick.ts) passes
--     p_candidates = [{key, id, name}] built with the same index and
--     normalizePokemonName the client uses; SQL still does the selection.
--   * Custom pools: drafts.settings.customPoolKeys (raw pokemon_pricing keys
--     that resolve in the dex AND whose normalised key equals the normalised
--     pick name, deduplicated; canonicalCustomPool in
--     src/lib/custom-pool-keys.ts, written by /api/draft/create) is the
--     canonical pool for legality, the budget reserve and completion. Numeric
--     keys ("25") and aliases ("flabb") never match resolve_draft_pick_rule,
--     so they are left out; every kept key's normalised form equals its pick
--     name, which is what the drafted-entry exclusion compares. Without
--     it a CSV name the dex does not know stayed "pickable" forever, so the
--     draft could never complete. Legacy drafts (no key list) are backfilled
--     by draft-tick through system_set_custom_pool_keys; until then every
--     pricing key counts, as before.
--
-- Helpers are SECURITY DEFINER with service_role-only EXECUTE; make_draft_pick
-- (authenticated) calls them as its owner. Auction SQL is untouched: it already
-- completes via auction_team_can_acquire.
--
-- Idempotent: CREATE OR REPLACE with unchanged signatures for existing
-- functions, explicit REVOKE/GRANT, guarded _migrations insert.

-- ---------------------------------------------------------------------------
-- Legal options for one team right now
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.draft_team_pick_options(p_draft_id uuid, p_team_id uuid)
RETURNS TABLE (pokemon_id text, pokemon_name text, cost integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_draft RECORD;
  v_budget INTEGER;
  v_max_picks INTEGER;
  v_count INTEGER;
  v_is_tiered BOOLEAN;
  v_reserve INTEGER := 0;
  v_allowed JSONB;
  v_tiers JSONB;
BEGIN
  SELECT d.settings, d.custom_format_id INTO v_draft FROM public.drafts d WHERE d.id = p_draft_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT t.budget_remaining INTO v_budget FROM public.teams t WHERE t.id = p_team_id AND t.draft_id = p_draft_id;
  IF NOT FOUND THEN RETURN; END IF;
  v_budget := COALESCE(v_budget, 0);

  v_max_picks := COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6);
  SELECT COUNT(*) INTO v_count FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id;
  IF v_count >= v_max_picks THEN RETURN; END IF;

  v_is_tiered := COALESCE(v_draft.settings->>'scoringSystem', '') = 'tiered';
  -- Same reserve rule as make_draft_pick.
  IF NOT v_is_tiered AND v_max_picks - v_count > 1 THEN
    v_reserve := CASE
      WHEN EXISTS (SELECT 1 FROM public.pokemon_tiers pt WHERE pt.draft_id = p_draft_id AND pt.is_legal AND pt.cost <= 0)
        OR EXISTS (SELECT 1 FROM public.custom_formats f, LATERAL jsonb_each_text(f.pokemon_pricing::JSONB) e
                   WHERE f.id = v_draft.custom_format_id AND e.value ~ '^-?[0-9]+$' AND e.value::INTEGER <= 0
                     AND (COALESCE(jsonb_typeof(v_draft.settings->'customPoolKeys'), '') <> 'array' OR (v_draft.settings->'customPoolKeys') ? e.key))
      THEN 0 ELSE v_max_picks - v_count - 1 END;
  END IF;

  IF v_draft.custom_format_id IS NULL
     AND jsonb_typeof(v_draft.settings->'allowedPokemonIds') = 'array'
     AND jsonb_array_length(v_draft.settings->'allowedPokemonIds') > 0 THEN
    v_allowed := v_draft.settings->'allowedPokemonIds';
  END IF;
  v_tiers := v_draft.settings #> '{tierConfig,tiers}';
  IF v_tiers IS NULL OR jsonb_typeof(v_tiers) <> 'array' THEN v_tiers := '[]'::JSONB; END IF;

  RETURN QUERY
  WITH drafted_keys AS (
    SELECT DISTINCT regexp_replace(lower(replace(replace(pk.pokemon_name, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') AS k
    FROM public.picks pk
    WHERE pk.draft_id = p_draft_id AND v_draft.custom_format_id IS NOT NULL
  ),
  pool AS (
    SELECT pt.pokemon_id::TEXT AS pid, pt.pokemon_name::TEXT AS pname, pt.cost::INTEGER AS pcost
    FROM public.pokemon_tiers pt
    WHERE v_draft.custom_format_id IS NULL
      AND pt.draft_id = p_draft_id
      AND COALESCE(pt.is_legal, FALSE)
      AND pt.cost IS NOT NULL
      AND (v_allowed IS NULL OR v_allowed ? pt.pokemon_id)
      AND NOT EXISTS (SELECT 1 FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.pokemon_id = pt.pokemon_id)
    UNION ALL
    -- Custom pools have no ids in SQL (pid NULL); drafted = normalised name match.
    SELECT NULL::TEXT, e.key, e.value::INTEGER
    FROM public.custom_formats f, LATERAL jsonb_each_text(f.pokemon_pricing::JSONB) e
    WHERE v_draft.custom_format_id IS NOT NULL
      AND f.id = v_draft.custom_format_id
      AND e.value ~ '^-?[0-9]{1,6}$'
      -- Only keys the dex resolves (the draft page and auto-pick drop the rest).
      AND (COALESCE(jsonb_typeof(v_draft.settings->'customPoolKeys'), '') <> 'array' OR (v_draft.settings->'customPoolKeys') ? e.key)
      AND regexp_replace(lower(replace(replace(e.key, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g')
          NOT IN (SELECT dk.k FROM drafted_keys dk WHERE dk.k IS NOT NULL)
  )
  SELECT pool.pid, pool.pname, pool.pcost
  FROM pool
  LEFT JOIN LATERAL (
    SELECT tier
    FROM jsonb_array_elements(v_tiers) tier
    WHERE pool.pcost >= COALESCE((tier->>'minCost')::INTEGER, 0)
    ORDER BY COALESCE((tier->>'minCost')::INTEGER, 0) DESC
    LIMIT 1
  ) tt ON v_is_tiered
  WHERE pool.pcost BETWEEN 0 AND 5000
    AND CASE
      WHEN v_is_tiered THEN
        tt.tier IS NOT NULL
        AND (
          NOT (tt.tier ? 'slotsPerTeam')
          OR (SELECT COUNT(*) FROM public.picks pk
              WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id
                AND upper(pk.tier_name) = upper(trim(tt.tier->>'name'))) < (tt.tier->>'slotsPerTeam')::INTEGER
        )
      ELSE v_budget >= pool.pcost AND v_budget - pool.pcost >= v_reserve
    END;
END;
$$;

CREATE OR REPLACE FUNCTION public.draft_team_can_pick(p_draft_id uuid, p_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.draft_team_pick_options(p_draft_id, p_team_id));
$$;

-- ---------------------------------------------------------------------------
-- Advance to the next team that can pick, or complete the draft
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.draft_advance_turn_internal(p_draft_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_total_teams INTEGER;
  v_first_turn INTEGER;
  v_turn INTEGER;
  v_team_id UUID;
  v_found BOOLEAN := FALSE;
  v_i INTEGER;
BEGIN
  -- Callers already hold this lock; re-taking it in the same transaction is a no-op.
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  v_first_turn := COALESCE(v_draft.current_turn, 0) + 1;
  v_turn := v_first_turn;

  IF v_total_teams > 0 AND EXISTS (
    SELECT 1 FROM public.teams t WHERE t.draft_id = p_draft_id AND public.draft_team_can_pick(p_draft_id, t.id)
  ) THEN
    FOR v_i IN 1 .. (2 * v_total_teams + 1) LOOP
      v_team_id := public.get_current_team_id(p_draft_id, v_turn, v_total_teams);
      IF v_team_id IS NOT NULL AND public.draft_team_can_pick(p_draft_id, v_team_id) THEN
        v_found := TRUE;
        EXIT;
      END IF;
      v_turn := v_turn + 1;
    END LOOP;
  END IF;

  IF NOT v_found THEN
    -- No team can pick anything more (or the order has gaps): finish.
    v_turn := v_first_turn;
    UPDATE public.drafts
    SET status = 'completed', current_turn = v_turn,
        current_round = ((v_turn - 1) / GREATEST(v_total_teams, 1)) + 1,
        turn_started_at = NULL, updated_at = NOW()
    WHERE id = p_draft_id;
    RETURN jsonb_build_object('success', true, 'newTurn', v_turn,
      'newRound', ((v_turn - 1) / GREATEST(v_total_teams, 1)) + 1,
      'isComplete', true, 'turnsSkipped', 0);
  END IF;

  UPDATE public.drafts
  SET current_turn = v_turn,
      current_round = ((v_turn - 1) / v_total_teams) + 1,
      turn_started_at = NOW(), updated_at = NOW()
  WHERE id = p_draft_id;
  RETURN jsonb_build_object('success', true, 'newTurn', v_turn,
    'newRound', ((v_turn - 1) / v_total_teams) + 1,
    'isComplete', false, 'turnsSkipped', v_turn - v_first_turn);
END;
$$;

-- ---------------------------------------------------------------------------
-- make_draft_pick: live body, completion replaced by draft_advance_turn_internal
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.make_draft_pick(
  p_draft_id uuid, p_team_id uuid, p_user_id text, p_pokemon_id text,
  p_pokemon_name text, p_cost integer, p_expected_turn integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_team RECORD;
  v_rule RECORD;
  v_jwt_user TEXT;
  v_current_team_id UUID;
  v_pick_id UUID;
  v_total_teams INTEGER;
  v_max_picks INTEGER;
  v_current_picks INTEGER;
  v_tier_picks INTEGER;
  v_next_turn INTEGER;
  v_next_round INTEGER;
  v_is_complete BOOLEAN;
  v_new_budget INTEGER;
  v_reserve INTEGER;
  v_adv JSONB;
BEGIN
  v_jwt_user := public.clerk_user_id();
  IF v_jwt_user IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Authentication required'); END IF;
  IF v_jwt_user <> p_user_id THEN RETURN jsonb_build_object('success', false, 'error', 'Authentication mismatch'); END IF;

  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active', 'status', v_draft.status); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not your turn - turn has changed', 'currentTurn', v_draft.current_turn);
  END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  IF v_total_teams = 0 THEN RETURN jsonb_build_object('success', false, 'error', 'No teams in draft'); END IF;
  v_current_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);
  IF v_current_team_id IS DISTINCT FROM p_team_id THEN RETURN jsonb_build_object('success', false, 'error', 'Not your turn'); END IF;

  SELECT * INTO v_team FROM public.teams WHERE id = p_team_id AND draft_id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Team not found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.participants WHERE draft_id = p_draft_id AND team_id = p_team_id AND user_id = p_user_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You are not a member of this team');
  END IF;

  SELECT * INTO v_rule FROM public.resolve_draft_pick_rule(p_draft_id, p_pokemon_id, p_pokemon_name, p_cost);
  IF NOT FOUND OR v_rule.source_cost IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon is not in this draft pool'); END IF;
  IF v_rule.is_tiered AND v_rule.tier_name IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon does not match a configured tier'); END IF;
  IF NOT v_rule.is_tiered AND v_team.budget_remaining < v_rule.source_cost THEN
    RETURN jsonb_build_object('success', false, 'error', 'Insufficient budget', 'budgetRemaining', v_team.budget_remaining, 'cost', v_rule.source_cost);
  END IF;

  v_max_picks := COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6);
  SELECT COUNT(*) INTO v_current_picks FROM public.picks WHERE team_id = p_team_id AND draft_id = p_draft_id;
  IF v_current_picks >= v_max_picks THEN RETURN jsonb_build_object('success', false, 'error', 'Maximum picks reached', 'maxPicks', v_max_picks); END IF;

  IF NOT v_rule.is_tiered AND v_max_picks - v_current_picks > 1 THEN
    v_reserve := CASE
      WHEN EXISTS (SELECT 1 FROM public.pokemon_tiers WHERE draft_id = p_draft_id AND is_legal AND cost <= 0)
        OR EXISTS (SELECT 1 FROM public.custom_formats f, LATERAL jsonb_each_text(f.pokemon_pricing::JSONB) e
                   WHERE f.id = v_draft.custom_format_id AND e.value ~ '^-?[0-9]+$' AND e.value::INTEGER <= 0
                     AND (COALESCE(jsonb_typeof(v_draft.settings->'customPoolKeys'), '') <> 'array' OR (v_draft.settings->'customPoolKeys') ? e.key))
      THEN 0 ELSE v_max_picks - v_current_picks - 1 END;
    IF v_team.budget_remaining - v_rule.source_cost < v_reserve THEN
      RETURN jsonb_build_object('success', false, 'error', format('Budget reserve: keep at least %s points for your remaining slots', v_reserve),
        'budgetRemaining', v_team.budget_remaining, 'cost', v_rule.source_cost);
    END IF;
  END IF;

  IF v_rule.is_tiered AND v_rule.tier_cap IS NOT NULL THEN
    SELECT COUNT(*) INTO v_tier_picks FROM public.picks WHERE draft_id = p_draft_id AND team_id = p_team_id AND upper(tier_name) = v_rule.tier_name;
    IF v_tier_picks >= v_rule.tier_cap THEN
      RETURN jsonb_build_object('success', false, 'error', format('Tier cap reached: %s is full (%s/%s)', v_rule.tier_name, v_tier_picks, v_rule.tier_cap),
        'tierName', v_rule.tier_name, 'tierCap', v_rule.tier_cap);
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.picks WHERE draft_id = p_draft_id AND pokemon_id = p_pokemon_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
  END IF;

  INSERT INTO public.picks (draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round)
  VALUES (p_draft_id, p_team_id, p_pokemon_id, p_pokemon_name, v_rule.source_cost, v_rule.tier_name, v_draft.current_turn, COALESCE(v_draft.current_round, 1))
  RETURNING id INTO v_pick_id;

  v_new_budget := v_team.budget_remaining;
  IF NOT v_rule.is_tiered THEN
    v_new_budget := v_team.budget_remaining - v_rule.source_cost;
    UPDATE public.teams SET budget_remaining = v_new_budget, updated_at = NOW() WHERE id = p_team_id;
  END IF;

  v_adv := public.draft_advance_turn_internal(p_draft_id);
  v_next_turn := (v_adv->>'newTurn')::INTEGER;
  v_next_round := (v_adv->>'newRound')::INTEGER;
  v_is_complete := COALESCE((v_adv->>'isComplete')::BOOLEAN, false);

  RETURN jsonb_build_object('success', true, 'pickId', v_pick_id, 'budgetRemaining', v_new_budget, 'newBudget', v_new_budget,
    'newTurn', v_next_turn, 'nextTurn', v_next_turn, 'newRound', v_next_round, 'tierName', v_rule.tier_name, 'isComplete', v_is_complete);
EXCEPTION
  WHEN unique_violation THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
  WHEN check_violation THEN RETURN jsonb_build_object('success', false, 'error', 'Budget constraint violated');
END;
$$;

-- ---------------------------------------------------------------------------
-- system_make_pick: + budget reserve, completion via draft_advance_turn_internal
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_make_pick(
  p_draft_id uuid, p_team_id uuid, p_pokemon_id text, p_pokemon_name text,
  p_cost integer, p_expected_turn integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_team RECORD;
  v_rule RECORD;
  v_current_team_id UUID;
  v_pick_id UUID;
  v_total_teams INTEGER;
  v_max_picks INTEGER;
  v_current_picks INTEGER;
  v_tier_picks INTEGER;
  v_reserve INTEGER;
  v_adv JSONB;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active'); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN RETURN jsonb_build_object('success', false, 'error', 'Turn has changed'); END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  v_current_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);
  IF v_current_team_id IS DISTINCT FROM p_team_id THEN RETURN jsonb_build_object('success', false, 'error', 'Not this team''s turn'); END IF;
  SELECT * INTO v_team FROM public.teams WHERE id = p_team_id FOR UPDATE;
  SELECT * INTO v_rule FROM public.resolve_draft_pick_rule(p_draft_id, p_pokemon_id, p_pokemon_name, p_cost);
  IF NOT FOUND OR v_rule.source_cost IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon is not in this draft pool'); END IF;
  IF v_rule.is_tiered AND v_rule.tier_name IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon does not match a configured tier'); END IF;
  IF NOT v_rule.is_tiered AND v_team.budget_remaining < v_rule.source_cost THEN RETURN jsonb_build_object('success', false, 'error', 'Insufficient budget'); END IF;

  v_max_picks := COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6);
  SELECT COUNT(*) INTO v_current_picks FROM public.picks WHERE draft_id = p_draft_id AND team_id = p_team_id;
  IF v_current_picks >= v_max_picks THEN RETURN jsonb_build_object('success', false, 'error', 'Maximum picks reached'); END IF;

  -- Same reserve as make_draft_pick, so an auto-pick cannot strand the team.
  IF NOT v_rule.is_tiered AND v_max_picks - v_current_picks > 1 THEN
    v_reserve := CASE
      WHEN EXISTS (SELECT 1 FROM public.pokemon_tiers WHERE draft_id = p_draft_id AND is_legal AND cost <= 0)
        OR EXISTS (SELECT 1 FROM public.custom_formats f, LATERAL jsonb_each_text(f.pokemon_pricing::JSONB) e
                   WHERE f.id = v_draft.custom_format_id AND e.value ~ '^-?[0-9]+$' AND e.value::INTEGER <= 0
                     AND (COALESCE(jsonb_typeof(v_draft.settings->'customPoolKeys'), '') <> 'array' OR (v_draft.settings->'customPoolKeys') ? e.key))
      THEN 0 ELSE v_max_picks - v_current_picks - 1 END;
    IF v_team.budget_remaining - v_rule.source_cost < v_reserve THEN
      RETURN jsonb_build_object('success', false, 'error', format('Budget reserve: keep at least %s points for your remaining slots', v_reserve));
    END IF;
  END IF;

  IF v_rule.is_tiered AND v_rule.tier_cap IS NOT NULL THEN
    SELECT COUNT(*) INTO v_tier_picks FROM public.picks WHERE draft_id = p_draft_id AND team_id = p_team_id AND upper(tier_name) = v_rule.tier_name;
    IF v_tier_picks >= v_rule.tier_cap THEN RETURN jsonb_build_object('success', false, 'error', 'Tier cap reached', 'tierName', v_rule.tier_name); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.picks WHERE draft_id = p_draft_id AND pokemon_id = p_pokemon_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
  END IF;

  INSERT INTO public.picks (draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round)
  VALUES (p_draft_id, p_team_id, p_pokemon_id, p_pokemon_name, v_rule.source_cost, v_rule.tier_name, v_draft.current_turn, COALESCE(v_draft.current_round, 1))
  RETURNING id INTO v_pick_id;
  IF NOT v_rule.is_tiered THEN
    UPDATE public.teams SET budget_remaining = budget_remaining - v_rule.source_cost, updated_at = NOW() WHERE id = p_team_id;
  END IF;

  v_adv := public.draft_advance_turn_internal(p_draft_id);
  RETURN jsonb_build_object('success', true, 'pickId', v_pick_id,
    'newTurn', (v_adv->>'newTurn')::INTEGER, 'nextTurn', (v_adv->>'newTurn')::INTEGER,
    'tierName', v_rule.tier_name, 'isComplete', COALESCE((v_adv->>'isComplete')::BOOLEAN, false));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
END;
$$;

-- ---------------------------------------------------------------------------
-- system_advance_turn: skip via draft_advance_turn_internal
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_advance_turn(p_draft_id uuid, p_expected_turn integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_adv JSONB;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active'); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('success', true, 'skipped', false, 'reason', 'Turn already advanced', 'currentTurn', v_draft.current_turn);
  END IF;

  v_adv := public.draft_advance_turn_internal(p_draft_id);
  RETURN jsonb_build_object('success', true, 'skipped', true,
    'newTurn', (v_adv->>'newTurn')::INTEGER, 'newRound', (v_adv->>'newRound')::INTEGER,
    'isComplete', COALESCE((v_adv->>'isComplete')::BOOLEAN, false));
END;
$$;

-- ---------------------------------------------------------------------------
-- system_autopick_cheapest: timeout pick of the cheapest legal Pokemon
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_autopick_cheapest(
  p_draft_id uuid, p_expected_turn integer, p_candidates jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_total_teams INTEGER;
  v_team_id UUID;
  v_candidates JSONB := '[]'::JSONB;
  v_cand RECORD;
  v_result JSONB;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active'); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('success', false, 'error', 'Turn has changed', 'currentTurn', v_draft.current_turn);
  END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  IF v_total_teams = 0 THEN RETURN jsonb_build_object('success', false, 'error', 'No teams in draft'); END IF;
  v_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);
  IF v_team_id IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Could not determine current team'); END IF;

  IF v_draft.custom_format_id IS NOT NULL THEN
    IF p_candidates IS NULL OR jsonb_typeof(p_candidates) <> 'array' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Custom pool auto-pick needs resolved candidates');
    END IF;
    v_candidates := p_candidates;
  END IF;

  FOR v_cand IN
    WITH cand AS (
      SELECT DISTINCT ON (k) c.id, c.name,
        regexp_replace(lower(replace(replace(COALESCE(c.key, c.name), '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') AS k
      FROM jsonb_to_recordset(v_candidates) AS c(key text, id text, name text)
      WHERE c.id IS NOT NULL AND c.name IS NOT NULL
      ORDER BY k, c.id
    )
    SELECT COALESCE(cand.id, o.pokemon_id) AS pid,
           COALESCE(cand.name, o.pokemon_name) AS pname,
           o.cost AS pcost
    FROM public.draft_team_pick_options(p_draft_id, v_team_id) o
    LEFT JOIN cand
      ON cand.k = regexp_replace(lower(replace(replace(o.pokemon_name, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g')
    WHERE (v_draft.custom_format_id IS NULL OR cand.id IS NOT NULL)
      AND COALESCE(cand.id, o.pokemon_id) IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.picks pk
        WHERE pk.draft_id = p_draft_id AND pk.pokemon_id = COALESCE(cand.id, o.pokemon_id)
      )
    ORDER BY o.cost, 2, 1
  LOOP
    -- system_make_pick re-checks every rule; a refusal just tries the next one.
    v_result := public.system_make_pick(p_draft_id, v_team_id, v_cand.pid, v_cand.pname, v_cand.pcost, p_expected_turn);
    IF COALESCE((v_result->>'success')::BOOLEAN, false) THEN
      RETURN v_result || jsonb_build_object('picked', true, 'teamId', v_team_id,
        'pokemonId', v_cand.pid, 'pokemonName', v_cand.pname, 'cost', v_cand.pcost);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'picked', false, 'teamId', v_team_id, 'reason', 'No legal pick available');
END;
$$;

-- ---------------------------------------------------------------------------
-- system_set_custom_pool_keys: one-time backfill for legacy custom drafts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_set_custom_pool_keys(p_draft_id uuid, p_keys jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_keys IS NULL OR jsonb_typeof(p_keys) <> 'array' THEN RETURN false; END IF;
  -- jsonb_set in one statement: never clobbers concurrent settings writes.
  UPDATE public.drafts
  SET settings = jsonb_set(COALESCE(settings, '{}'::JSONB), '{customPoolKeys}', p_keys)
  WHERE id = p_draft_id
    AND custom_format_id IS NOT NULL
    AND COALESCE(jsonb_typeof(settings->'customPoolKeys'), '') <> 'array';
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.draft_team_pick_options(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_team_pick_options(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.draft_team_can_pick(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_team_can_pick(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.draft_advance_turn_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_advance_turn_internal(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.system_set_custom_pool_keys(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_set_custom_pool_keys(uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.system_autopick_cheapest(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_autopick_cheapest(uuid, integer, jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.make_draft_pick(uuid, uuid, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.make_draft_pick(uuid, uuid, text, text, text, integer, integer) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.system_make_pick(uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_make_pick(uuid, uuid, text, text, integer, integer) TO service_role;
REVOKE EXECUTE ON FUNCTION public.system_advance_turn(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_advance_turn(uuid, integer) TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '055_timeout_autopick_and_roster_completion',
  'Snake drafts complete only when no team can legally pick (full rosters or nothing legal), not by turn count; turns of teams that cannot pick are skipped. New service-role helpers draft_team_pick_options, draft_team_can_pick, draft_advance_turn_internal and system_autopick_cheapest (timeout pick of the cheapest legal Pokemon) and system_set_custom_pool_keys; custom pools limited to settings.customPoolKeys when present. system_make_pick gains the make_draft_pick budget reserve.',
  'Recreate make_draft_pick (20261124150600), system_make_pick (20260717120000) and system_advance_turn (prod body, turn-count completion); DROP FUNCTION system_set_custom_pool_keys(uuid, jsonb), system_autopick_cheapest(uuid, integer, jsonb), draft_advance_turn_internal(uuid), draft_team_can_pick(uuid, uuid), draft_team_pick_options(uuid, uuid).'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '055_timeout_autopick_and_roster_completion'
);
