-- 067: Auction pause, auction end, write rules for match data, account deletion.
--
-- Auctions
--   * Pausing a draft freezes its live lot: drafts_freeze_live_lot (trigger, whatever changed the
--     status) stamps auctions.paused_at and, on resume, moves auction_end by the length of the pause.
--     The time is the database's own and clients cannot write auctions.
--   * place_bid and resolve_auction refuse while the draft is not active.
--   * A team counts as able to buy only while it can pay for the cheapest Pokemon left
--     (auction_min_price) and keep the 1 point per other open slot nominate_auction asks for.
--     Before, 1 point was enough, so a draft whose cheapest Pokemon cost 3 never completed.
--   * host_skip_nomination: the host passes an absent nominator.
-- Match data
--   * KO rows and statuses are inserted by the coaches of that match / team, the commissioner or the
--     host (any signed-in user could); spectator_events only under the caller's own id.
--   * match_games: coaches write while the match is open. The app saves the game rows right after
--     confirm_match_side completed the match, so for 10 minutes a coach may still add missing rows and
--     overwrite rows older than the result. Rows added after the result are final for coaches.
-- Other
--   * execute_trade returns quietly for its own people when the trade is already completed.
--   * submit_team_sheet creates settings.teamSheets when it is missing.
--   * delete_user_data also clears ids and sheets kept inside JSON columns.
--   * join_draft_atomic seats a spectator who asks for a team before the start (it returned them as a
--     spectator again).
--
-- Idempotent. Apply after 20261229120000 (066). One new column (auctions.paused_at). Works with the
-- client that is live today; deploy order does not matter, except that the "skip nomination" button
-- needs host_skip_nomination.


-- ---------------------------------------------------------------------------
-- 1. A pause freezes the live lot
-- ---------------------------------------------------------------------------

ALTER TABLE public.auctions ADD COLUMN IF NOT EXISTS paused_at timestamptz;
COMMENT ON COLUMN public.auctions.paused_at IS
  'Set while the draft is paused with this lot live (drafts_freeze_live_lot); NULL = its clock runs.';

CREATE OR REPLACE FUNCTION public.drafts_freeze_live_lot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status = 'paused' THEN
    UPDATE public.auctions SET paused_at = clock_timestamp(), updated_at = NOW()
    WHERE draft_id = NEW.id AND status = 'active' AND paused_at IS NULL;
  ELSIF OLD.status = 'paused' THEN
    UPDATE public.auctions SET
      auction_end = auction_end + (clock_timestamp() - paused_at), paused_at = NULL, updated_at = NOW()
    WHERE draft_id = NEW.id AND status = 'active' AND paused_at IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS drafts_freeze_live_lot ON public.drafts;
CREATE TRIGGER drafts_freeze_live_lot
  AFTER UPDATE ON public.drafts
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.drafts_freeze_live_lot();

-- Lots of drafts that are paused right now: frozen since the pause the turn clock recorded, else since now.
UPDATE public.auctions a SET paused_at = CASE
    WHEN jsonb_typeof(d.settings->'turnPausedAt') = 'string' THEN (d.settings->>'turnPausedAt')::timestamptz
    ELSE clock_timestamp() END
FROM public.drafts d
WHERE d.id = a.draft_id AND d.status = 'paused' AND a.status = 'active' AND a.paused_at IS NULL;

CREATE OR REPLACE FUNCTION public.place_bid(auction_id uuid, bidder_team_id uuid, bid_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_auction RECORD;
  v_team RECORD;
  v_settings JSONB;
  v_draft_status TEXT;
  v_max_picks INTEGER;
  v_pick_count INTEGER;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000'; END IF;

  -- The draft row first, as a pause does (drafts, then auctions), so the two never deadlock
  -- and no bid lands while the draft is being paused. SHARE: bids do not wait for each other here.
  SELECT d.status, d.settings INTO v_draft_status, v_settings FROM public.drafts d
  WHERE d.id = (SELECT a.draft_id FROM public.auctions a WHERE a.id = auction_id) FOR SHARE;
  SELECT * INTO v_auction FROM public.auctions WHERE id = auction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Auction not found'; END IF;
  IF v_draft_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Draft is not active'; END IF;
  IF v_auction.status <> 'active' THEN RAISE EXCEPTION 'Auction is not active'; END IF;
  IF clock_timestamp() >= v_auction.auction_end THEN RAISE EXCEPTION 'Auction has expired'; END IF;

  SELECT * INTO v_team FROM public.teams
  WHERE id = bidder_team_id AND draft_id = v_auction.draft_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF v_team.owner_id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'Only the team owner can place bids for this team' USING ERRCODE = '42501';
  END IF;

  v_max_picks := COALESCE(
    (v_settings->>'maxPokemonPerTeam')::INTEGER,
    (v_settings->>'pokemonPerTeam')::INTEGER,
    10
  );
  SELECT COUNT(*) INTO v_pick_count FROM public.picks
  WHERE draft_id = v_auction.draft_id AND team_id = bidder_team_id;
  IF v_pick_count >= v_max_picks THEN RAISE EXCEPTION 'Team roster is already full'; END IF;
  IF bid_amount <= v_auction.current_bid THEN
    RAISE EXCEPTION 'Bid must be higher than current bid of %', v_auction.current_bid;
  END IF;
  IF v_team.budget_remaining < bid_amount THEN
    RAISE EXCEPTION 'Insufficient budget: % < %', v_team.budget_remaining, bid_amount;
  END IF;
  IF COALESCE(v_settings->>'scoringSystem', '') <> 'tiered'
     AND v_team.budget_remaining - bid_amount < (v_max_picks - v_pick_count - 1) THEN
    RAISE EXCEPTION 'Budget reserve: keep at least % points for your remaining slots',
      v_max_picks - v_pick_count - 1;
  END IF;

  UPDATE public.auctions SET
    current_bid = bid_amount,
    current_bidder = bidder_team_id::TEXT,
    updated_at = NOW()
  WHERE id = auction_id;

  INSERT INTO public.bid_history (auction_id, draft_id, team_id, team_name, bid_amount)
  VALUES (auction_id, v_auction.draft_id, bidder_team_id, v_team.name, bid_amount);
END;
$function$;


CREATE OR REPLACE FUNCTION public.resolve_auction(p_draft_id uuid, p_auction_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_auction RECORD;
  v_draft RECORD;
  v_winner_team_id UUID;
  v_team RECORD;
  v_max_picks INTEGER;
  v_total_picks INTEGER;
  v_team_picks INTEGER;
  v_pick_id UUID;
  v_reserve_ok BOOLEAN;
  v_next JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_draft_id::TEXT, 1));

  -- The draft row first, as a pause does (drafts, then auctions), so the two never deadlock.
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  SELECT * INTO v_auction FROM public.auctions
  WHERE id = p_auction_id AND draft_id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('resolved', false, 'reason', 'Auction not found'); END IF;
  IF v_auction.status <> 'active' THEN RETURN jsonb_build_object('resolved', false, 'reason', 'Auction already resolved'); END IF;
  -- A paused draft keeps its lot; a finished one sells nothing more.
  IF v_draft.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('resolved', false, 'reason', 'Draft is not active'); END IF;
  IF clock_timestamp() < v_auction.auction_end THEN
    RETURN jsonb_build_object('resolved', false, 'reason', 'Auction not yet expired');
  END IF;

  v_max_picks := COALESCE(
    (v_draft.settings->>'maxPokemonPerTeam')::INTEGER,
    (v_draft.settings->>'pokemonPerTeam')::INTEGER,
    10
  );

  IF v_auction.current_bidder IS NOT NULL THEN
    v_winner_team_id := v_auction.current_bidder::UUID;
    SELECT * INTO v_team FROM public.teams
    WHERE id = v_winner_team_id AND draft_id = p_draft_id FOR UPDATE;
    IF FOUND THEN
      SELECT COUNT(*) INTO v_team_picks FROM public.picks
      WHERE draft_id = p_draft_id AND team_id = v_winner_team_id;
      v_reserve_ok := COALESCE(v_draft.settings->>'scoringSystem', '') = 'tiered'
        OR v_team.budget_remaining - v_auction.current_bid >= (v_max_picks - v_team_picks - 1);

      IF v_team.budget_remaining >= v_auction.current_bid AND v_reserve_ok AND
         v_team_picks < v_max_picks AND NOT EXISTS (
           SELECT 1 FROM public.picks WHERE draft_id = p_draft_id AND pokemon_id = v_auction.pokemon_id
         ) THEN
        SELECT COUNT(*) INTO v_total_picks FROM public.picks WHERE draft_id = p_draft_id;
        INSERT INTO public.picks (draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round)
        VALUES (
          p_draft_id, v_winner_team_id, v_auction.pokemon_id, v_auction.pokemon_name,
          v_auction.current_bid, v_total_picks + 1,
          GREATEST(COALESCE(v_draft.current_round, 1), 1)
        ) RETURNING id INTO v_pick_id;

        UPDATE public.teams SET
          budget_remaining = budget_remaining - v_auction.current_bid,
          updated_at = NOW()
        WHERE id = v_winner_team_id;
      END IF;
    END IF;
  END IF;

  UPDATE public.auctions SET status = 'completed', updated_at = NOW() WHERE id = p_auction_id;

  v_next := public.auction_advance_after_lot(p_draft_id, false);

  RETURN jsonb_build_object(
    'resolved', true, 'pickId', v_pick_id,
    'winner', CASE WHEN v_pick_id IS NULL THEN NULL ELSE v_winner_team_id END,
    'isComplete', v_next->>'status' = 'completed',
    'status', v_next->>'status',
    'newTurn', (v_next->>'newTurn')::INTEGER,
    'newRound', (v_next->>'newRound')::INTEGER
  );
END;
$function$;


CREATE OR REPLACE FUNCTION public.extend_auction(p_draft_id uuid, p_auction_id uuid, p_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_auction RECORD;
  v_end TIMESTAMPTZ;
  v_now TIMESTAMPTZ;
BEGIN
  IF public.clerk_user_id() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;
  IF p_seconds IS NULL OR p_seconds < 1 OR p_seconds > 300 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Extension must be between 1 and 300 seconds');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM drafts WHERE id = p_draft_id AND host_id = public.clerk_user_id()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the host can extend an auction');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_draft_id::TEXT, 1));

  SELECT * INTO v_auction FROM auctions
  WHERE id = p_auction_id AND draft_id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Auction not found'); END IF;
  -- While the draft is paused the lot's clock stands at the moment of the pause.
  v_now := COALESCE(v_auction.paused_at, clock_timestamp());
  IF v_auction.status <> 'active' OR v_now >= v_auction.auction_end THEN
    RETURN jsonb_build_object('success', false, 'error', 'Auction is no longer active');
  END IF;

  v_end := LEAST(GREATEST(v_auction.auction_end, v_now) + make_interval(secs => p_seconds),
                 v_now + interval '600 seconds');
  UPDATE auctions SET auction_end = v_end, updated_at = NOW() WHERE id = p_auction_id;
  RETURN jsonb_build_object('success', true, 'auctionEnd', v_end);
END;
$function$;


-- ---------------------------------------------------------------------------
-- 2. A team can buy only while it can pay for the cheapest Pokemon left
-- ---------------------------------------------------------------------------

-- The cheapest opening bid nominate_auction would still take in this draft (prices as in
-- resolve_draft_pick_rule); NULL = nothing left to nominate. A built-in draft without any saved
-- price returns 1, the old rule: its prices may still be saved, and completing cannot be undone.
CREATE OR REPLACE FUNCTION public.auction_min_price(p_draft_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_draft RECORD;
  v_allowed JSONB;
  v_lowest_tier INTEGER := 0;
  v_price INTEGER;
BEGIN
  SELECT settings, custom_format_id INTO v_draft FROM public.drafts WHERE id = p_draft_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF COALESCE(v_draft.settings->>'scoringSystem', '') = 'tiered' THEN
    -- A price under every tier belongs to none and cannot be nominated.
    SELECT MIN(COALESCE((tier->>'minCost')::INTEGER, 0)) INTO v_lowest_tier
    FROM jsonb_array_elements(COALESCE(v_draft.settings #> '{tierConfig,tiers}', '[]'::JSONB)) tier;
    IF v_lowest_tier IS NULL THEN RETURN NULL; END IF;
  END IF;

  IF v_draft.custom_format_id IS NOT NULL THEN
    SELECT MIN(price.cost) INTO v_price
    FROM public.custom_formats f
    CROSS JOIN LATERAL jsonb_each_text(f.pokemon_pricing::JSONB) entry
    JOIN public.pokemon_catalogue c
      ON regexp_replace(c.name, '[^a-z0-9]+', '', 'g') = regexp_replace(
        lower(replace(replace(entry.key, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g')
    CROSS JOIN LATERAL (SELECT CASE WHEN entry.value ~ '^[0-9]{1,6}$' THEN entry.value::INTEGER END AS cost) price
    WHERE f.id = v_draft.custom_format_id AND price.cost >= v_lowest_tier
      AND NOT EXISTS (SELECT 1 FROM public.picks p WHERE p.draft_id = p_draft_id AND p.pokemon_id = c.id);
    RETURN GREATEST(v_price, CASE WHEN v_price IS NOT NULL THEN 1 END);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.pokemon_tiers WHERE draft_id = p_draft_id) THEN RETURN 1; END IF;
  IF jsonb_typeof(v_draft.settings->'allowedPokemonIds') = 'array'
     AND jsonb_array_length(v_draft.settings->'allowedPokemonIds') > 0 THEN
    v_allowed := v_draft.settings->'allowedPokemonIds';
  END IF;
  SELECT MIN(t.cost) INTO v_price
  FROM public.pokemon_tiers t
  WHERE t.draft_id = p_draft_id AND t.is_legal AND t.cost >= v_lowest_tier
    AND (v_allowed IS NULL OR v_allowed ? t.pokemon_id)
    AND NOT EXISTS (SELECT 1 FROM public.picks p WHERE p.draft_id = p_draft_id AND p.pokemon_id = t.pokemon_id);
  RETURN GREATEST(v_price, CASE WHEN v_price IS NOT NULL THEN 1 END);
END;
$function$;

-- p_min_price is auction_min_price(draft): worked out once per lot, not once per team.
CREATE OR REPLACE FUNCTION public.auction_team_can_acquire(p_team_id uuid, p_max_picks integer, p_min_price integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.teams t
      JOIN public.drafts d ON d.id = t.draft_id
      CROSS JOIN LATERAL (
        SELECT COUNT(*) AS n FROM public.picks p WHERE p.team_id = t.id AND p.draft_id = t.draft_id
      ) have
    WHERE t.id = p_team_id
      AND have.n < p_max_picks
      AND COALESCE(t.budget_remaining, 0) >= p_min_price
      -- The reserve of nominate_auction and place_bid: 1 point for every other open slot.
      AND (COALESCE(d.settings->>'scoringSystem', '') = 'tiered'
        OR t.budget_remaining - p_min_price >= p_max_picks - have.n - 1)
  );
$function$;

CREATE OR REPLACE FUNCTION public.auction_advance_after_lot(p_draft_id uuid, p_from_skip boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_draft RECORD;
  v_total INTEGER;
  v_max INTEGER;
  v_min_price INTEGER;
  v_turn INTEGER;
  v_round INTEGER;
  v_completed INTEGER;
  v_next_team UUID;
  v_auto INTEGER := 0;
  v_before INTEGER;
  v_after INTEGER;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  SELECT COUNT(*) INTO v_total FROM public.teams WHERE draft_id = p_draft_id;
  v_max := COALESCE(
    (v_draft.settings->>'maxPokemonPerTeam')::INTEGER,
    (v_draft.settings->>'pokemonPerTeam')::INTEGER,
    10
  );
  v_turn := COALESCE(v_draft.current_turn, 1) + 1;
  v_min_price := public.auction_min_price(p_draft_id);

  -- Nobody can buy anything any more: the draft is over.
  IF v_total = 0 OR NOT EXISTS (
    SELECT 1 FROM public.teams t
    WHERE t.draft_id = p_draft_id AND public.auction_team_can_acquire(t.id, v_max, v_min_price)
  ) THEN
    v_round := ((v_turn - 1) / GREATEST(v_total, 1)) + 1;
    UPDATE public.drafts SET
      status = 'completed', current_turn = v_turn, current_round = v_round,
      turn_started_at = NULL, updated_at = NOW()
    WHERE id = p_draft_id;
    RETURN jsonb_build_object('status', 'completed', 'newTurn', v_turn, 'newRound', v_round, 'autoSkipped', 0);
  END IF;

  -- Trailing skips (no real lot since) before this call's own rows.
  SELECT COUNT(*) INTO v_before
  FROM public.auctions a
  WHERE a.draft_id = p_draft_id AND a.status = 'completed' AND a.pokemon_id = '__skipped__'
    AND a.created_at > COALESCE((
      SELECT MAX(created_at) FROM public.auctions
      WHERE draft_id = p_draft_id AND status = 'completed' AND pokemon_id <> '__skipped__'
    ), '-infinity'::timestamptz);
  IF p_from_skip THEN v_before := GREATEST(v_before - 1, 0); END IF;

  -- Skip nominators that cannot acquire, keeping the count-based rotation.
  LOOP
    SELECT COUNT(*) INTO v_completed FROM public.auctions
    WHERE draft_id = p_draft_id AND status = 'completed';
    SELECT id INTO v_next_team FROM public.teams
    WHERE draft_id = p_draft_id
    ORDER BY draft_order, created_at, id
    OFFSET (v_completed % v_total) LIMIT 1;

    EXIT WHEN public.auction_team_can_acquire(v_next_team, v_max, v_min_price) OR v_auto >= v_total;

    INSERT INTO public.auctions (
      draft_id, pokemon_id, pokemon_name, nominated_by, current_bid,
      current_bidder, auction_end, status
    ) VALUES (
      p_draft_id, '__skipped__', 'Nomination skipped (roster full or out of budget)',
      v_next_team, 0, NULL, clock_timestamp(), 'completed'
    );
    v_auto := v_auto + 1;
    v_turn := v_turn + 1;
  END LOOP;

  v_round := ((v_turn - 1) / v_total) + 1;

  SELECT COUNT(*) INTO v_after
  FROM public.auctions a
  WHERE a.draft_id = p_draft_id AND a.status = 'completed' AND a.pokemon_id = '__skipped__'
    AND a.created_at > COALESCE((
      SELECT MAX(created_at) FROM public.auctions
      WHERE draft_id = p_draft_id AND status = 'completed' AND pokemon_id <> '__skipped__'
    ), '-infinity'::timestamptz);

  -- A whole rotation passed with no lot: stop the cron loop. The host can
  -- unpause; it then takes another full idle rotation to pause again.
  IF v_after / v_total > v_before / v_total THEN
    UPDATE public.drafts SET
      status = 'paused', current_turn = v_turn, current_round = v_round,
      turn_started_at = NULL, updated_at = NOW()
    WHERE id = p_draft_id;
    RETURN jsonb_build_object('status', 'paused', 'newTurn', v_turn, 'newRound', v_round, 'autoSkipped', v_auto);
  END IF;

  UPDATE public.drafts SET
    current_turn = v_turn, current_round = v_round,
    turn_started_at = NOW(), updated_at = NOW()
  WHERE id = p_draft_id;
  RETURN jsonb_build_object('status', 'active', 'newTurn', v_turn, 'newRound', v_round, 'autoSkipped', v_auto);
END;
$function$;


DROP FUNCTION IF EXISTS public.auction_team_can_acquire(uuid, integer);


-- ---------------------------------------------------------------------------
-- 3. The host can pass an absent nominator
-- ---------------------------------------------------------------------------

-- Same answer as host_skip_turn. After a whole rotation without a lot the draft is paused
-- (auction_advance_after_lot), as with timed-out nominations.
CREATE OR REPLACE FUNCTION public.host_skip_nomination(p_draft_id uuid, p_expected_turn integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_draft  public.drafts%ROWTYPE;
  v_result jsonb;
BEGIN
  -- The lock order of the other auction functions: this lock, then the draft row.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_draft_id::TEXT, 1));
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draft not found';
  END IF;
  IF v_draft.host_id IS DISTINCT FROM public.clerk_user_id() THEN
    RAISE EXCEPTION 'Only the host can skip a nomination' USING ERRCODE = '42501';
  END IF;
  IF v_draft.format IS DISTINCT FROM 'auction' THEN
    RAISE EXCEPTION 'Only an auction draft has nominations';
  END IF;
  IF v_draft.status <> 'active' THEN
    RAISE EXCEPTION 'The draft is not active';
  END IF;
  -- The turn the host saw: a timeout may have passed that nominator already.
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('success', false, 'error', 'That nomination is already over.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.auctions WHERE draft_id = p_draft_id AND status = 'active') THEN
    RAISE EXCEPTION 'A Pokemon is up for auction. Wait for the bidding to end.';
  END IF;

  v_result := public.system_skip_nomination(p_draft_id, v_draft.current_turn);
  IF NOT COALESCE((v_result->>'skipped')::boolean, false) THEN
    RETURN jsonb_build_object('success', false, 'error', v_result->>'reason');
  END IF;

  -- A timer change the host queued for "next turn" starts now.
  UPDATE public.drafts
     SET settings = (settings - 'pendingTimerChange')
                    || jsonb_build_object('timeLimit', settings->'pendingTimerChange')
   WHERE id = p_draft_id AND settings ? 'pendingTimerChange';

  RETURN jsonb_build_object('success', true, 'skipped', true,
    'newTurn', (v_result->>'newTurn')::INTEGER,
    'newRound', (SELECT current_round FROM public.drafts WHERE id = p_draft_id),
    'isComplete', v_result->>'status' = 'completed');
END;
$function$;


-- ---------------------------------------------------------------------------
-- 4 and 5. Who may write KOs, statuses, spectator events and game rows
-- ---------------------------------------------------------------------------

-- The commissioner named in the league's settings, or the draft host. Policies call it, so signed-in
-- users need EXECUTE; it only ever answers for the caller.
CREATE OR REPLACE FUNCTION public.is_league_manager(p_league_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM leagues l LEFT JOIN drafts d ON d.id = l.draft_id
     WHERE l.id = p_league_id
       AND public.clerk_user_id() IN (l.settings->>'commissionerId', d.host_id)
  );
$function$;

DROP POLICY IF EXISTS match_pokemon_kos_insert ON public.match_pokemon_kos;
CREATE POLICY match_pokemon_kos_insert ON public.match_pokemon_kos
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.id = match_pokemon_kos.match_id
       AND (public.is_league_manager(m.league_id) OR EXISTS (
         SELECT 1 FROM public.teams t
          WHERE t.id IN (m.home_team_id, m.away_team_id) AND t.owner_id = (SELECT public.clerk_user_id())))
  ));

DROP POLICY IF EXISTS team_pokemon_status_insert ON public.team_pokemon_status;
CREATE POLICY team_pokemon_status_insert ON public.team_pokemon_status
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_league_team(league_id, team_id)
    AND (public.is_league_manager(league_id) OR EXISTS (
      SELECT 1 FROM public.teams t
       WHERE t.id = team_pokemon_status.team_id AND t.owner_id = (SELECT public.clerk_user_id())))
  );

DROP POLICY IF EXISTS spectator_events_insert ON public.spectator_events;
CREATE POLICY spectator_events_insert ON public.spectator_events
  FOR INSERT TO authenticated
  WITH CHECK (spectator_id = (SELECT public.clerk_user_id()));

DROP POLICY IF EXISTS match_games_insert_participant ON public.match_games;
CREATE POLICY match_games_insert_participant ON public.match_games
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.id = match_games.match_id
       AND (public.is_league_manager(m.league_id) OR (
         (m.status NOT IN ('completed', 'cancelled')
           OR (m.status = 'completed' AND m.completed_at > NOW() - interval '10 minutes'))
         AND EXISTS (SELECT 1 FROM public.teams t
           WHERE t.id IN (m.home_team_id, m.away_team_id) AND t.owner_id = (SELECT public.clerk_user_id()))))
  ));

DROP POLICY IF EXISTS match_games_update_participant ON public.match_games;
CREATE POLICY match_games_update_participant ON public.match_games
  FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.id = match_games.match_id
       AND (public.is_league_manager(m.league_id) OR (
         (m.status NOT IN ('completed', 'cancelled')
           OR (m.status = 'completed' AND m.completed_at > NOW() - interval '10 minutes'
             AND match_games.created_at < m.completed_at))
         AND EXISTS (SELECT 1 FROM public.teams t
           WHERE t.id IN (m.home_team_id, m.away_team_id) AND t.owner_id = (SELECT public.clerk_user_id()))))
  ));

DROP POLICY IF EXISTS match_games_delete_participant ON public.match_games;
CREATE POLICY match_games_delete_participant ON public.match_games
  FOR DELETE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.matches m
     WHERE m.id = match_games.match_id
       AND (public.is_league_manager(m.league_id) OR (
         m.status NOT IN ('completed', 'cancelled')
         AND EXISTS (SELECT 1 FROM public.teams t
           WHERE t.id IN (m.home_team_id, m.away_team_id) AND t.owner_id = (SELECT public.clerk_user_id()))))
  ));


-- ---------------------------------------------------------------------------
-- 6. execute_trade: a completed trade is not an error for its own people
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.execute_trade(trade_uuid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller       TEXT;
  v_trade        RECORD;
  v_team_a       RECORD;
  v_team_b       RECORD;
  v_league       RECORD;
BEGIN
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_trade FROM trades WHERE id = trade_uuid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade not found';
  END IF;

  SELECT owner_id INTO v_team_a FROM teams WHERE id = v_trade.team_a_id;
  SELECT owner_id INTO v_team_b FROM teams WHERE id = v_trade.team_b_id;
  SELECT current_week, settings INTO v_league FROM leagues WHERE id = v_trade.league_id;

  IF v_caller IS DISTINCT FROM v_team_a.owner_id
     AND v_caller IS DISTINCT FROM v_team_b.owner_id
     AND NOT public.is_league_commissioner(v_trade.league_id, v_caller) THEN
    RAISE EXCEPTION 'Only a team owner or the commissioner can execute this trade'
      USING ERRCODE = '42501';
  END IF;

  -- An open tab still calls this after accepting, and accepting may already have completed the trade.
  IF v_trade.status = 'completed' THEN RETURN; END IF;
  IF v_trade.status != 'accepted' THEN
    RAISE EXCEPTION 'Trade must be accepted before execution (current: %)', v_trade.status;
  END IF;

  -- After an explicit approval only a roster lock or trades being off still hold it.
  IF v_trade.commissioner_approved IS NOT TRUE THEN
    -- Consent (see 037): respond_to_trade recorded it, or another team than the proposer answered.
    IF v_trade.veto_ends_at IS NULL
       AND (v_trade.responded_by IS NULL OR v_trade.responded_by::text IS NOT DISTINCT FROM v_trade.proposed_by) THEN
      RAISE EXCEPTION 'This trade has not been accepted by the receiving team. The commissioner can approve it.'
        USING ERRCODE = '42501';
    END IF;
    IF v_trade.commissioner_approved IS FALSE
       OR v_trade.veto_ends_at = 'infinity'
       OR (v_trade.veto_ends_at IS NULL AND COALESCE(v_league.settings->>'requireCommissionerApproval', 'false') = 'true') THEN
      RAISE EXCEPTION 'This trade needs commissioner approval before it can be executed'
        USING ERRCODE = '42501';
    END IF;
    IF COALESCE(v_trade.veto_ends_at, COALESCE(v_trade.responded_at, v_trade.updated_at)
       + make_interval(hours => public.trade_veto_hours(v_league.settings))) > NOW() THEN
      RAISE EXCEPTION 'This trade is still in its veto window' USING ERRCODE = '42501';
    END IF;
    IF v_trade.veto_ends_at IS NULL AND public.trade_deadline_passed(v_league.settings, v_league.current_week) THEN
      RAISE EXCEPTION 'The trade deadline (week %) has passed', v_league.settings->>'tradeDeadlineWeek';
    END IF;
  END IF;

  IF COALESCE(v_league.settings->>'enableTrades', 'true') = 'false' THEN
    RAISE EXCEPTION 'Trades are disabled for this league';
  END IF;
  IF COALESCE(v_league.settings->>'rosterLocked', 'false') = 'true' THEN
    RAISE EXCEPTION 'Rosters are currently locked by the commissioner';
  END IF;

  PERFORM public.apply_trade_internal(trade_uuid);
END;
$function$;


-- ---------------------------------------------------------------------------
-- 7. submit_team_sheet creates settings.teamSheets when it is missing
-- (jsonb_set does not create a missing parent key, so the first sheet was dropped without an error)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_team_sheet(p_draft_id uuid, p_team_id uuid, p_sheet jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller TEXT;
  v_team RECORD;
  v_host TEXT;
BEGIN
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT owner_id, draft_id INTO v_team FROM teams WHERE id = p_team_id;
  IF NOT FOUND OR v_team.draft_id IS DISTINCT FROM p_draft_id THEN
    RAISE EXCEPTION 'Team not found in this draft';
  END IF;

  SELECT host_id INTO v_host FROM drafts WHERE id = p_draft_id;

  IF v_caller IS DISTINCT FROM v_team.owner_id AND v_caller IS DISTINCT FROM v_host THEN
    RAISE EXCEPTION 'Only the team owner or host can submit this team sheet'
      USING ERRCODE = '42501';
  END IF;

  -- Atomic per-team merge: concurrent submitters cannot clobber each other
  UPDATE drafts
     SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object('teamSheets',
           CASE WHEN jsonb_typeof(settings->'teamSheets') = 'object' THEN settings->'teamSheets' ELSE '{}'::jsonb END
           || jsonb_build_object(p_team_id::text, p_sheet)),
         updated_at = NOW()
   WHERE id = p_draft_id;
END;
$function$;


-- ---------------------------------------------------------------------------
-- 8. delete_user_data also clears the ids kept inside JSON
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.delete_user_data(p_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_deleted CONSTANT text := 'deleted-user';
  v_participant_ids uuid[];
  v_team_ids uuid[];
  v_out jsonb := '{}'::jsonb;
  v_n integer;
BEGIN
  IF p_user_id IS NULL OR length(trim(p_user_id)) = 0 OR p_user_id = c_deleted THEN
    RAISE EXCEPTION 'A user id is required';
  END IF;

  -- Drafts first and in one order, as every draft and auction function does (draft, then team),
  -- so a bid in the same draft waits instead of deadlocking.
  PERFORM 1 FROM drafts d
   WHERE d.host_id = p_user_id OR d.deleted_by = p_user_id
      OR EXISTS (SELECT 1 FROM teams t WHERE t.draft_id = d.id AND t.owner_id = p_user_id)
      OR EXISTS (SELECT 1 FROM participants p WHERE p.draft_id = d.id AND p.user_id = p_user_id)
   ORDER BY d.id FOR UPDATE;

  SELECT COALESCE(array_agg(id), '{}') INTO v_participant_ids FROM participants WHERE user_id = p_user_id;
  SELECT COALESCE(array_agg(id), '{}') INTO v_team_ids FROM teams WHERE owner_id = p_user_id;

  UPDATE bid_history SET team_name = 'Deleted User' WHERE team_id = ANY (v_team_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('bid_history', v_n);

  UPDATE teams SET owner_id = c_deleted, name = 'Deleted User ' || left(id::text, 8),
                   coach_display_name = NULL, discord_handle = NULL
  WHERE id = ANY (v_team_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('teams', v_n);

  UPDATE drafts SET host_id = c_deleted WHERE host_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('drafts', v_n);
  UPDATE drafts SET deleted_by = c_deleted WHERE deleted_by = p_user_id;

  UPDATE trades SET commissioner_id = c_deleted WHERE commissioner_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('trades', v_n);

  UPDATE trade_approvals SET approver_user_id = c_deleted WHERE approver_user_id = p_user_id;
  UPDATE draft_actions SET performed_by = c_deleted WHERE performed_by = p_user_id;
  UPDATE chat_messages SET sender_id = c_deleted, sender_name = 'Deleted User' WHERE sender_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('chat_messages', v_n);

  UPDATE custom_formats SET created_by_user_id = NULL, created_by_display_name = 'Deleted User'
  WHERE created_by_user_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('custom_formats', v_n);

  -- Both are keyed by team id: the Discord user id, and the team sheet the player wrote.
  UPDATE discord_settings SET coach_discord_ids = coach_discord_ids - v_team_ids::text[]
  WHERE coach_discord_ids ?| v_team_ids::text[];
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('discord_ids', v_n);
  UPDATE drafts SET settings = jsonb_set(settings, '{teamSheets}', (settings->'teamSheets') - v_team_ids::text[])
  WHERE id IN (SELECT draft_id FROM teams WHERE id = ANY (v_team_ids))
    AND jsonb_typeof(settings->'teamSheets') = 'object'
    AND settings->'teamSheets' ?| v_team_ids::text[];
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('team_sheets', v_n);

  -- matches.notes is JSON in a text column (reschedule.proposals[].byUserId) and may hold plain text,
  -- so the id is replaced as a whole JSON string instead of parsing it.
  UPDATE matches SET notes = replace(notes, to_jsonb(p_user_id)::text, to_jsonb(c_deleted)::text)
  WHERE strpos(notes, to_jsonb(p_user_id)::text) > 0;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('match_notes', v_n);
  UPDATE match_pokemon_kos SET recorded_by = c_deleted WHERE recorded_by = p_user_id;
  -- Without the key, the draft host is the commissioner again (is_league_commissioner).
  UPDATE leagues SET settings = settings - 'commissionerId' WHERE settings->>'commissionerId' = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('commissioner_of', v_n);
  DELETE FROM spectator_events WHERE spectator_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('spectator_events', v_n);

  DELETE FROM private_game_notes WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('private_game_notes', v_n);

  DELETE FROM push_subscriptions WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('push_subscriptions', v_n);
  DELETE FROM user_profiles WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('user_profiles', v_n);

  DELETE FROM wishlist_items WHERE participant_id = ANY (v_participant_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('wishlist_items', v_n);
  DELETE FROM wishlists WHERE participant_id = ANY (v_participant_ids);
  DELETE FROM participants WHERE id = ANY (v_participant_ids);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('participants', v_n);

  RETURN v_out;
END;
$function$;


-- ---------------------------------------------------------------------------
-- 9. A spectator can take a seat
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.join_draft_atomic(
  p_draft_id uuid, p_user_id text, p_display_name text, p_team_name text,
  p_as_spectator boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_existing RECORD;
  v_team_id UUID;
  v_team_count INTEGER;
  v_draft_order INTEGER;
  v_as_spectator BOOLEAN;
BEGIN
  IF p_user_id IS NULL OR length(trim(p_user_id)) = 0 THEN RETURN jsonb_build_object('success', false, 'error', 'Authentication required'); END IF;
  IF p_display_name IS NULL OR length(trim(p_display_name)) = 0 OR length(p_display_name) > 50 THEN RETURN jsonb_build_object('success', false, 'error', 'Invalid display name'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_draft_id::TEXT, 0));
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND OR v_draft.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Draft not found');
  END IF;

  SELECT * INTO v_existing FROM public.participants
  WHERE draft_id = p_draft_id AND user_id = p_user_id
  ORDER BY created_at LIMIT 1 FOR UPDATE;
  SELECT COUNT(*) INTO v_team_count FROM public.teams WHERE draft_id = p_draft_id;
  -- A spectator may take a free seat before the start. Their row is updated below, never replaced:
  -- wishlists hang on its id. Not when they already own a team (a legacy row without its team_id).
  IF v_existing.id IS NOT NULL AND NOT (
    v_existing.team_id IS NULL AND NOT COALESCE(v_existing.is_host, false) AND NOT p_as_spectator
    AND v_draft.status = 'setup' AND v_team_count < v_draft.max_teams
    AND NOT EXISTS (SELECT 1 FROM public.teams WHERE draft_id = p_draft_id AND owner_id = p_user_id)
  ) THEN
    UPDATE public.participants SET last_seen = NOW() WHERE id = v_existing.id;
    RETURN jsonb_build_object('success', true, 'teamId', v_existing.team_id, 'asSpectator', v_existing.team_id IS NULL, 'rejoined', true);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.participants
    WHERE draft_id = p_draft_id AND lower(display_name) = lower(trim(p_display_name))
      AND id IS DISTINCT FROM v_existing.id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', format('Username "%s" is already in this draft', trim(p_display_name)));
  END IF;

  v_as_spectator := p_as_spectator OR v_draft.status <> 'setup' OR v_team_count >= v_draft.max_teams;
  IF v_as_spectator THEN
    INSERT INTO public.participants (draft_id, user_id, display_name, team_id, is_host, last_seen)
    VALUES (p_draft_id, p_user_id, trim(p_display_name), NULL, FALSE, NOW());
    RETURN jsonb_build_object('success', true, 'teamId', NULL, 'asSpectator', true, 'rejoined', false);
  END IF;

  IF p_team_name IS NULL OR length(trim(p_team_name)) = 0 OR length(p_team_name) > 50 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid team name');
  END IF;
  IF EXISTS (SELECT 1 FROM public.teams WHERE draft_id = p_draft_id AND lower(name) = lower(trim(p_team_name))) THEN
    RETURN jsonb_build_object('success', false, 'error', format('Team name "%s" is already taken', trim(p_team_name)));
  END IF;

  SELECT position INTO v_draft_order
  FROM generate_series(1, v_draft.max_teams) AS available_slots(position)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.teams WHERE draft_id = p_draft_id AND draft_order = position
  )
  ORDER BY position LIMIT 1;
  IF v_draft_order IS NULL AND v_existing.id IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'teamId', NULL, 'asSpectator', true, 'rejoined', true);
  END IF;
  IF v_draft_order IS NULL THEN
    INSERT INTO public.participants (draft_id, user_id, display_name, team_id, is_host, last_seen)
    VALUES (p_draft_id, p_user_id, trim(p_display_name), NULL, FALSE, NOW());
    RETURN jsonb_build_object('success', true, 'teamId', NULL, 'asSpectator', true, 'rejoined', false);
  END IF;

  INSERT INTO public.teams (draft_id, name, owner_id, budget_remaining, draft_order)
  VALUES (p_draft_id, trim(p_team_name), p_user_id, v_draft.budget_per_team, v_draft_order)
  RETURNING id INTO v_team_id;
  IF v_existing.id IS NOT NULL THEN
    UPDATE public.participants SET team_id = v_team_id, display_name = trim(p_display_name), last_seen = NOW() WHERE id = v_existing.id;
  ELSE
    INSERT INTO public.participants (draft_id, user_id, display_name, team_id, is_host, last_seen)
    VALUES (p_draft_id, p_user_id, trim(p_display_name), v_team_id, FALSE, NOW());
  END IF;
  RETURN jsonb_build_object('success', true, 'teamId', v_team_id, 'asSpectator', false, 'rejoined', false, 'draftOrder', v_draft_order);
END;
$$;


-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.drafts_freeze_live_lot() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auction_min_price(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auction_min_price(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.auction_team_can_acquire(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auction_team_can_acquire(uuid, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.auction_advance_after_lot(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auction_advance_after_lot(uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.host_skip_nomination(uuid, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.host_skip_nomination(uuid, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.is_league_manager(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_league_manager(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.place_bid(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_bid(uuid, uuid, integer) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.resolve_auction(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_auction(uuid, uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.extend_auction(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_auction(uuid, uuid, integer) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.execute_trade(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.execute_trade(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.submit_team_sheet(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_team_sheet(uuid, uuid, jsonb) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.join_draft_atomic(uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_draft_atomic(uuid, text, text, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.delete_user_data(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_data(text) TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '067_auction_pause_and_integrity',
  'Pausing a draft freezes its live lot (auctions.paused_at, trigger drafts_freeze_live_lot) and place_bid / resolve_auction refuse while the draft is not active; an auction completes once no team can pay for the cheapest Pokemon left (auction_min_price); host_skip_nomination; KO, status, spectator event and game rows are written only by the coaches concerned, the commissioner or the host, game rows by coaches only until 10 minutes after the result; execute_trade returns quietly for a completed trade; submit_team_sheet creates settings.teamSheets; delete_user_data clears Discord ids, team sheets, reschedule ids, commissionerId and spectator events; join_draft_atomic seats a spectator who asks for a team.',
  'Resume or finish paused auction drafts first. DROP TRIGGER drafts_freeze_live_lot ON public.drafts; DROP FUNCTION drafts_freeze_live_lot(), host_skip_nomination(uuid, integer); re-apply place_bid, resolve_auction, auction_team_can_acquire (2 arguments) and auction_advance_after_lot from 20261124150000, extend_auction from its latest earlier migration, execute_trade from 20261229120000, submit_team_sheet from 20260823120000, delete_user_data from 20261221141216, join_draft_atomic from 20261124150500; DROP FUNCTION auction_team_can_acquire(uuid, integer, integer), auction_min_price(uuid); REVOKE EXECUTE ON FUNCTION auction_team_can_acquire(uuid, integer) FROM PUBLIC, anon, authenticated; re-create <table>_insert on match_pokemon_kos, team_pokemon_status and spectator_events as FOR INSERT WITH CHECK (public.clerk_user_id() IS NOT NULL); re-create the three write policies of match_games from their earlier migrations, then DROP FUNCTION is_league_manager(uuid); ALTER TABLE public.auctions DROP COLUMN paused_at;'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '067_auction_pause_and_integrity');
