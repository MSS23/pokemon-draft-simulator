-- 056_skip_makeup_price_caps_auto_draft
--
-- League draft rules (all opt-in through drafts.settings; drafts without the
-- new keys behave exactly as after 055):
--
--   * settings.timeoutAction = 'wishlist_then_skip': on timeout draft-tick
--     tries the wishlist, and otherwise calls system_timeout_skip instead of
--     auto-picking the cheapest Pokemon. The skip records an OWED pick in
--     draft_owed_picks and sets teams.timeout_penalty_pending (draft-tick then
--     uses settings.skipPenaltySeconds as that team's next limit). Any pick by
--     the team (make_draft_pick / system_make_pick) clears the flag.
--   * Make-up round: in that mode the regular snake covers turns
--     1 .. total_teams * maxPokemonPerTeam. Turn regular + k belongs to the
--     k-th draft_owed_picks row (ordered by id = the order the turns were
--     skipped). get_current_team_id reads it, so make_draft_pick,
--     system_make_pick, system_autopick_cheapest and draft_advance_turn_internal
--     all agree. A team skipped again during make-up gets one more row at the
--     back of the queue (attempt 2); a second make-up skip forfeits the slot.
--     Rows are append-only, so turn -> row never moves. When the queue is used
--     up (or no team can pick) the draft completes as before.
--   * settings.priceCaps = [{minCost, maxCost?, maxCount}]: a team may hold at
--     most maxCount Pokemon whose cost is in minCost..maxCost (no maxCost = no
--     upper bound). Enforced by make_draft_pick and system_make_pick and
--     honoured by draft_team_pick_options (so auto-pick and completion respect
--     it). draft_price_cap_error is the shared check. Auctions are untouched.
--   * participants.auto_draft + set_auto_draft(draft, enabled): owner-only flag;
--     draft-tick picks the first valid queued (wishlist) Pokemon for that team
--     as soon as its turn starts.
--   * Pause/resume keeps the turn's real clock segments. 053 back-dates
--     turn_started_at by raw wall time on resume, which is wrong once quiet
--     hours or a penalty limit apply (a 4 h turn started 22:00 with 2 h left at
--     08:00, paused and resumed at noon, came back as an 08:00 start = 4 h).
--     drafts_server_turn_clock now also records, per turn, in settings:
--       turnPausedAt      = NOW() at pause
--       turnClockSegments = [{start, end}] wall intervals the clock ran before
--                           each pause (appended on resume)
--       turnResumedAt     = NOW() at the last resume (start of the live segment)
--     src/lib/draft-clock.ts (turnElapsedSeconds) sums the quiet-hours-aware
--     elapsed time of every segment, so draft-tick and useDraftTimers agree.
--     The keys are server-owned: a client settings write cannot drop or forge
--     them; they are cleared when the turn changes. The 053 back-date and
--     pausedRemainingSeconds stay for older readers (identical without quiet hours).
--
-- Bodies of make_draft_pick, system_make_pick, draft_team_pick_options and
-- draft_advance_turn_internal are copied from 20261130220000 with only the
-- changes above. SECURITY DEFINER, search_path and grants are kept.
-- get_current_team_id becomes SECURITY DEFINER (it reads draft_owed_picks);
-- anon loses EXECUTE (no client calls it; the pick RPCs call it as owner).
--
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE with unchanged signatures,
-- explicit REVOKE/GRANT, guarded _migrations insert.

-- ---------------------------------------------------------------------------
-- Columns and the owed-pick queue
-- ---------------------------------------------------------------------------
ALTER TABLE public.teams ADD COLUMN IF NOT EXISTS timeout_penalty_pending boolean NOT NULL DEFAULT false;
ALTER TABLE public.participants ADD COLUMN IF NOT EXISTS auto_draft boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.draft_owed_picks (
  id bigserial PRIMARY KEY,
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  skipped_turn integer NOT NULL,
  attempt smallint NOT NULL DEFAULT 1 CHECK (attempt IN (1, 2)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS draft_owed_picks_draft_idx ON public.draft_owed_picks (draft_id, id);

ALTER TABLE public.draft_owed_picks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS draft_owed_picks_select ON public.draft_owed_picks;
-- Visible to whoever can see the draft (the drafts SELECT policy decides).
CREATE POLICY draft_owed_picks_select ON public.draft_owed_picks
  FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.drafts d WHERE d.id = draft_owed_picks.draft_id));
REVOKE ALL ON public.draft_owed_picks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.draft_owed_picks TO anon, authenticated;
GRANT ALL ON public.draft_owed_picks TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.draft_owed_picks_id_seq TO service_role;

-- ---------------------------------------------------------------------------
-- Price caps
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.draft_price_cap_error(p_settings jsonb, p_team_costs integer[], p_cost integer)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cap JSONB;
  v_min INTEGER;
  v_max INTEGER;
  v_limit INTEGER;
  v_have INTEGER;
BEGIN
  IF p_settings IS NULL OR jsonb_typeof(p_settings->'priceCaps') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  FOR v_cap IN SELECT * FROM jsonb_array_elements(p_settings->'priceCaps') LOOP
    IF jsonb_typeof(v_cap) <> 'object' OR jsonb_typeof(v_cap->'maxCount') <> 'number' THEN CONTINUE; END IF;
    v_min := COALESCE((v_cap->>'minCost')::NUMERIC, 0)::INTEGER;
    v_max := CASE WHEN jsonb_typeof(v_cap->'maxCost') = 'number' THEN (v_cap->>'maxCost')::NUMERIC::INTEGER END;
    v_limit := (v_cap->>'maxCount')::NUMERIC::INTEGER;
    IF p_cost < v_min OR (v_max IS NOT NULL AND p_cost > v_max) THEN CONTINUE; END IF;
    SELECT COUNT(*) INTO v_have FROM unnest(COALESCE(p_team_costs, '{}'::INTEGER[])) c
      WHERE c >= v_min AND (v_max IS NULL OR c <= v_max);
    IF v_have >= v_limit THEN
      RETURN format('Price cap reached: max %s Pokemon at %s (you have %s)', v_limit,
        CASE WHEN v_max IS NULL THEN v_min || '+ pts' WHEN v_max = v_min THEN v_min || ' pts' ELSE v_min || '-' || v_max || ' pts' END,
        v_have);
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- get_current_team_id: snake order, then the make-up queue
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_current_team_id(p_draft_id uuid, p_turn integer, p_total_teams integer)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_settings JSONB;
  v_regular INTEGER;
  v_round INTEGER;
  v_position INTEGER;
  v_team_order INTEGER;
  v_team_id UUID;
BEGIN
  IF p_turn IS NULL OR p_turn < 1 OR p_total_teams IS NULL OR p_total_teams < 1 THEN RETURN NULL; END IF;

  SELECT d.settings INTO v_settings FROM public.drafts d WHERE d.id = p_draft_id;
  IF COALESCE(v_settings->>'timeoutAction', '') = 'wishlist_then_skip' THEN
    v_regular := p_total_teams * COALESCE((v_settings->>'maxPokemonPerTeam')::INTEGER, (v_settings->>'pokemonPerTeam')::INTEGER, 6);
    IF p_turn > v_regular THEN
      SELECT o.team_id INTO v_team_id FROM public.draft_owed_picks o
      WHERE o.draft_id = p_draft_id ORDER BY o.id OFFSET (p_turn - v_regular - 1) LIMIT 1;
      RETURN v_team_id; -- NULL once the make-up queue is used up
    END IF;
  END IF;

  v_round := (p_turn - 1) / p_total_teams;
  v_position := (p_turn - 1) % p_total_teams;
  IF v_round % 2 = 1 THEN
    v_team_order := p_total_teams - v_position;
  ELSE
    v_team_order := v_position + 1;
  END IF;
  SELECT t.id INTO v_team_id FROM public.teams t WHERE t.draft_id = p_draft_id AND t.draft_order = v_team_order;
  RETURN v_team_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- draft_team_pick_options: 055 body + price caps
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
  v_team_costs INTEGER[];
  v_has_caps BOOLEAN;
BEGIN
  SELECT d.settings, d.custom_format_id INTO v_draft FROM public.drafts d WHERE d.id = p_draft_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT t.budget_remaining INTO v_budget FROM public.teams t WHERE t.id = p_team_id AND t.draft_id = p_draft_id;
  IF NOT FOUND THEN RETURN; END IF;
  v_budget := COALESCE(v_budget, 0);

  v_max_picks := COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6);
  SELECT COUNT(*) INTO v_count FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id;
  IF v_count >= v_max_picks THEN RETURN; END IF;

  v_has_caps := jsonb_typeof(v_draft.settings->'priceCaps') = 'array' AND jsonb_array_length(v_draft.settings->'priceCaps') > 0;
  IF v_has_caps THEN
    v_team_costs := ARRAY(SELECT pk.cost FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id);
  END IF;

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
    AND (NOT v_has_caps OR public.draft_price_cap_error(v_draft.settings, v_team_costs, pool.pcost) IS NULL)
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

-- ---------------------------------------------------------------------------
-- draft_advance_turn_internal: 055 body, loop also covers the make-up queue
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
  v_owed INTEGER := 0;
BEGIN
  -- Callers already hold this lock; re-taking it in the same transaction is a no-op.
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  v_first_turn := COALESCE(v_draft.current_turn, 0) + 1;
  v_turn := v_first_turn;
  -- Make-up entries whose team cannot pick are passed over one turn each.
  IF COALESCE(v_draft.settings->>'timeoutAction', '') = 'wishlist_then_skip' THEN
    SELECT COUNT(*) INTO v_owed FROM public.draft_owed_picks WHERE draft_id = p_draft_id;
  END IF;

  IF v_total_teams > 0 AND EXISTS (
    SELECT 1 FROM public.teams t WHERE t.draft_id = p_draft_id AND public.draft_team_can_pick(p_draft_id, t.id)
  ) THEN
    FOR v_i IN 1 .. (2 * v_total_teams + 1 + v_owed) LOOP
      v_team_id := public.get_current_team_id(p_draft_id, v_turn, v_total_teams);
      IF v_team_id IS NOT NULL AND public.draft_team_can_pick(p_draft_id, v_team_id) THEN
        v_found := TRUE;
        EXIT;
      END IF;
      v_turn := v_turn + 1;
    END LOOP;
  END IF;

  IF NOT v_found THEN
    -- No team can pick anything more (or the order / make-up queue is used up): finish.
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
-- make_draft_pick: 055 body + price cap + clears the skip penalty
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
  v_cap_error TEXT;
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

  v_cap_error := public.draft_price_cap_error(v_draft.settings,
    ARRAY(SELECT pk.cost FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id), v_rule.source_cost);
  IF v_cap_error IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', v_cap_error, 'cost', v_rule.source_cost);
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
  UPDATE public.teams SET timeout_penalty_pending = false WHERE id = p_team_id AND timeout_penalty_pending;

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
-- system_make_pick: 055 body + price cap + clears the skip penalty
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
  v_cap_error TEXT;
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
  v_cap_error := public.draft_price_cap_error(v_draft.settings,
    ARRAY(SELECT pk.cost FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id), v_rule.source_cost);
  IF v_cap_error IS NOT NULL THEN RETURN jsonb_build_object('success', false, 'error', v_cap_error); END IF;
  IF EXISTS (SELECT 1 FROM public.picks WHERE draft_id = p_draft_id AND pokemon_id = p_pokemon_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
  END IF;

  INSERT INTO public.picks (draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round)
  VALUES (p_draft_id, p_team_id, p_pokemon_id, p_pokemon_name, v_rule.source_cost, v_rule.tier_name, v_draft.current_turn, COALESCE(v_draft.current_round, 1))
  RETURNING id INTO v_pick_id;
  IF NOT v_rule.is_tiered THEN
    UPDATE public.teams SET budget_remaining = budget_remaining - v_rule.source_cost, updated_at = NOW() WHERE id = p_team_id;
  END IF;
  UPDATE public.teams SET timeout_penalty_pending = false WHERE id = p_team_id AND timeout_penalty_pending;

  v_adv := public.draft_advance_turn_internal(p_draft_id);
  RETURN jsonb_build_object('success', true, 'pickId', v_pick_id,
    'newTurn', (v_adv->>'newTurn')::INTEGER, 'nextTurn', (v_adv->>'newTurn')::INTEGER,
    'tierName', v_rule.tier_name, 'isComplete', COALESCE((v_adv->>'isComplete')::BOOLEAN, false));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
END;
$$;

-- ---------------------------------------------------------------------------
-- system_timeout_skip: timeout without a wishlist pick in wishlist_then_skip
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_timeout_skip(p_draft_id uuid, p_expected_turn integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_total_teams INTEGER;
  v_team_id UUID;
  v_regular INTEGER;
  v_attempt SMALLINT;
  v_owed TEXT := 'none';
  v_adv JSONB;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active'); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('success', true, 'skipped', false, 'reason', 'Turn already advanced', 'currentTurn', v_draft.current_turn);
  END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  v_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);

  -- Only a team that could have picked owes a pick (a full or stuck team does not).
  IF v_team_id IS NOT NULL
     AND COALESCE(v_draft.settings->>'timeoutAction', '') = 'wishlist_then_skip'
     AND public.draft_team_can_pick(p_draft_id, v_team_id) THEN
    v_regular := v_total_teams * COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6);
    IF v_draft.current_turn > v_regular THEN
      SELECT o.attempt INTO v_attempt FROM public.draft_owed_picks o
      WHERE o.draft_id = p_draft_id ORDER BY o.id OFFSET (v_draft.current_turn - v_regular - 1) LIMIT 1;
      IF COALESCE(v_attempt, 2) < 2 THEN
        INSERT INTO public.draft_owed_picks (draft_id, team_id, skipped_turn, attempt)
        VALUES (p_draft_id, v_team_id, v_draft.current_turn, 2);
        v_owed := 'requeued';
      ELSE
        v_owed := 'forfeited';
      END IF;
    ELSE
      INSERT INTO public.draft_owed_picks (draft_id, team_id, skipped_turn, attempt)
      VALUES (p_draft_id, v_team_id, v_draft.current_turn, 1);
      v_owed := 'queued';
    END IF;
    UPDATE public.teams SET timeout_penalty_pending = true, updated_at = NOW() WHERE id = v_team_id;
  END IF;

  v_adv := public.draft_advance_turn_internal(p_draft_id);
  RETURN jsonb_build_object('success', true, 'skipped', true, 'teamId', v_team_id, 'owed', v_owed,
    'newTurn', (v_adv->>'newTurn')::INTEGER, 'newRound', (v_adv->>'newRound')::INTEGER,
    'isComplete', COALESCE((v_adv->>'isComplete')::BOOLEAN, false));
END;
$$;

-- ---------------------------------------------------------------------------
-- set_auto_draft: a participant turns "auto-draft from my queue" on or off
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_auto_draft(p_draft_id uuid, p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user TEXT := public.clerk_user_id();
BEGIN
  IF v_user IS NULL OR p_draft_id IS NULL OR p_enabled IS NULL THEN RETURN false; END IF;
  UPDATE public.participants SET auto_draft = p_enabled
  WHERE draft_id = p_draft_id AND user_id = v_user;
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------------------
-- drafts_server_turn_clock: 053 body + per-turn clock segments
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.drafts_server_turn_clock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit numeric;
  v_remaining numeric;
  v_clock jsonb;
  v_new_turn boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_limit := CASE WHEN jsonb_typeof(OLD.settings -> 'timeLimit') = 'number'
                    THEN (OLD.settings ->> 'timeLimit')::numeric END;

    -- Server-owned clock keys: carry OLD's over whatever the client sent.
    v_clock := jsonb_strip_nulls(jsonb_build_object(
      'turnClockSegments', OLD.settings -> 'turnClockSegments',
      'turnResumedAt', OLD.settings -> 'turnResumedAt',
      'turnPausedAt', OLD.settings -> 'turnPausedAt'));
    NEW.settings := (COALESCE(NEW.settings, '{}'::jsonb) - 'turnClockSegments' - 'turnResumedAt' - 'turnPausedAt') || v_clock;
    -- A new turn (or a restarted / cleared clock) starts with no segments.
    v_new_turn := NEW.current_turn IS DISTINCT FROM OLD.current_turn
      OR (NEW.turn_started_at IS DISTINCT FROM OLD.turn_started_at
          AND NOT (OLD.status = 'paused' AND NEW.status = 'active'));
    IF v_new_turn THEN
      NEW.settings := NEW.settings - 'turnClockSegments' - 'turnResumedAt' - 'turnPausedAt';
    END IF;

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
      IF OLD.turn_started_at IS NOT NULL AND NEW.turn_started_at IS NOT NULL AND NOT v_new_turn THEN
        NEW.settings := NEW.settings || jsonb_build_object('turnPausedAt', NOW());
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
      IF OLD.turn_started_at IS NOT NULL AND jsonb_typeof(OLD.settings -> 'turnPausedAt') = 'string' THEN
        NEW.settings := (NEW.settings - 'turnPausedAt') || jsonb_build_object(
          'turnClockSegments', COALESCE(OLD.settings -> 'turnClockSegments', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'start', COALESCE(OLD.settings -> 'turnResumedAt', to_jsonb(OLD.turn_started_at)),
            'end', OLD.settings -> 'turnPausedAt')),
          'turnResumedAt', to_jsonb(NOW()));
      ELSE
        NEW.settings := NEW.settings - 'turnClockSegments' - 'turnResumedAt' - 'turnPausedAt';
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
  BEFORE INSERT OR UPDATE OF turn_started_at, status, settings, current_turn ON public.drafts
  FOR EACH ROW EXECUTE FUNCTION public.drafts_server_turn_clock();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.draft_price_cap_error(jsonb, integer[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_price_cap_error(jsonb, integer[], integer) TO service_role;
REVOKE ALL ON FUNCTION public.get_current_team_id(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_current_team_id(uuid, integer, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.draft_team_pick_options(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_team_pick_options(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.draft_advance_turn_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_advance_turn_internal(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.system_timeout_skip(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_timeout_skip(uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public.set_auto_draft(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_auto_draft(uuid, boolean) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.make_draft_pick(uuid, uuid, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.make_draft_pick(uuid, uuid, text, text, text, integer, integer) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.system_make_pick(uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_make_pick(uuid, uuid, text, text, integer, integer) TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '056_skip_makeup_price_caps_auto_draft',
  'Opt-in league rules: settings.timeoutAction=wishlist_then_skip records owed picks (draft_owed_picks) and a skip penalty flag (teams.timeout_penalty_pending) via system_timeout_skip; owed picks are made after the regular snake (get_current_team_id), re-queued once, then forfeited. settings.priceCaps enforced by make_draft_pick, system_make_pick and draft_team_pick_options (draft_price_cap_error). participants.auto_draft + set_auto_draft. drafts_server_turn_clock records per-turn clock segments (settings.turnClockSegments / turnResumedAt / turnPausedAt) so pause/resume keeps quiet-hours and penalty time.',
  'Re-run 20261129120200_pause_resume_turn_clock.sql (053 trigger); recreate get_current_team_id (20260324114022 body, invoker), draft_team_pick_options, draft_advance_turn_internal, make_draft_pick, system_make_pick (20261130220000 bodies); DROP FUNCTION set_auto_draft(uuid, boolean), system_timeout_skip(uuid, integer), draft_price_cap_error(jsonb, integer[], integer); DROP TABLE draft_owed_picks; ALTER TABLE participants DROP COLUMN auto_draft; ALTER TABLE teams DROP COLUMN timeout_penalty_pending.'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '056_skip_makeup_price_caps_auto_draft'
);
