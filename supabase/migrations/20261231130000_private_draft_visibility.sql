-- 068: Private drafts and their leagues are readable by their own people only.
--
-- Twenty SELECT policies were USING (true), so anyone holding the public API key could read every
-- private draft's teams, participants, picks and prices, and its leagues, matches, standings and trades.
--
--   * can_view_draft(draft) is the one test: the draft is public and not deleted, or the caller is its
--     host, a participant, a team owner or the commissioner of a league made from it. Members keep
--     reading the rows of a deleted draft; the public does not.
--   * Tables with a draft_id call it. Tables below them ask for a readable parent row (league, match,
--     trade, auction, draft result), as draft_owed_picks already does, so the rule exists once.
--   * No recursion: the function is SECURITY DEFINER and reads drafts, participants, teams and leagues
--     without their policies.
--   * drafts: its policies knew the host and participants only; drafts_select_member adds team owners
--     and commissioners, for drafts that are not deleted.
--   * bid_history, chat, wishlists and waiver claims already had such a rule; unchanged.
--
-- Realtime postgres_changes uses the same policies: a public draft still reaches everyone, a private
-- one its members only.
--
-- Idempotent. Apply after 20261231120000 (067). No table changes. Pages of a private league or
-- tournament opened by link show "not found" to signed-out visitors and non-members from then on.

-- plpgsql, not sql: its plans are cached, and the policies call it once per row.
CREATE OR REPLACE FUNCTION public.can_view_draft(p_draft_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller text;
BEGIN
  IF EXISTS (SELECT 1 FROM drafts d WHERE d.id = p_draft_id AND d.is_public AND d.deleted_at IS NULL) THEN
    RETURN true;
  END IF;
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM participants p WHERE p.draft_id = p_draft_id AND p.user_id = v_caller)
      OR EXISTS (SELECT 1 FROM drafts d WHERE d.id = p_draft_id AND d.host_id = v_caller)
      OR EXISTS (SELECT 1 FROM teams t WHERE t.draft_id = p_draft_id AND t.owner_id = v_caller)
      OR EXISTS (SELECT 1 FROM leagues l WHERE l.draft_id = p_draft_id AND l.settings->>'commissionerId' = v_caller);
END;
$function$;
COMMENT ON FUNCTION public.can_view_draft(uuid) IS
  'True when the caller may read this draft and everything under it. Used by the SELECT policies; answers for the caller only.';
-- Policies run it as the reading role, anon included.
REVOKE ALL ON FUNCTION public.can_view_draft(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_draft(uuid) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS drafts_select_member ON public.drafts;
CREATE POLICY drafts_select_member ON public.drafts
  FOR SELECT TO authenticated USING (deleted_at IS NULL AND public.can_view_draft(id));

-- Tables that name the draft
DROP POLICY IF EXISTS teams_select ON public.teams;
CREATE POLICY teams_select ON public.teams
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS participants_select ON public.participants;
CREATE POLICY participants_select ON public.participants
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS picks_select ON public.picks;
CREATE POLICY picks_select ON public.picks
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS pokemon_tiers_select ON public.pokemon_tiers;
CREATE POLICY pokemon_tiers_select ON public.pokemon_tiers
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS auctions_select ON public.auctions;
CREATE POLICY auctions_select ON public.auctions
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS draft_results_select ON public.draft_results;
CREATE POLICY draft_results_select ON public.draft_results
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS spectator_events_select ON public.spectator_events;
CREATE POLICY spectator_events_select ON public.spectator_events
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));
DROP POLICY IF EXISTS leagues_select ON public.leagues;
CREATE POLICY leagues_select ON public.leagues
  FOR SELECT TO anon, authenticated USING (public.can_view_draft(draft_id));

-- Tables below a league, match, trade, auction or draft result: readable with that parent row
DROP POLICY IF EXISTS league_teams_select ON public.league_teams;
CREATE POLICY league_teams_select ON public.league_teams
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = league_teams.league_id));
DROP POLICY IF EXISTS matches_select ON public.matches;
CREATE POLICY matches_select ON public.matches
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = matches.league_id));
DROP POLICY IF EXISTS standings_select ON public.standings;
CREATE POLICY standings_select ON public.standings
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = standings.league_id));
DROP POLICY IF EXISTS trades_select ON public.trades;
CREATE POLICY trades_select ON public.trades
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = trades.league_id));
DROP POLICY IF EXISTS team_pokemon_status_select ON public.team_pokemon_status;
CREATE POLICY team_pokemon_status_select ON public.team_pokemon_status
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = team_pokemon_status.league_id));
DROP POLICY IF EXISTS weekly_summaries_select ON public.weekly_summaries;
CREATE POLICY weekly_summaries_select ON public.weekly_summaries
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = weekly_summaries.league_id));
DROP POLICY IF EXISTS weekly_highlights_select ON public.weekly_highlights;
CREATE POLICY weekly_highlights_select ON public.weekly_highlights
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.leagues x WHERE x.id = weekly_highlights.league_id));
DROP POLICY IF EXISTS match_games_select ON public.match_games;
CREATE POLICY match_games_select ON public.match_games
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.matches x WHERE x.id = match_games.match_id));
DROP POLICY IF EXISTS match_pokemon_kos_select ON public.match_pokemon_kos;
CREATE POLICY match_pokemon_kos_select ON public.match_pokemon_kos
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.matches x WHERE x.id = match_pokemon_kos.match_id));
DROP POLICY IF EXISTS trade_approvals_select ON public.trade_approvals;
CREATE POLICY trade_approvals_select ON public.trade_approvals
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.trades x WHERE x.id = trade_approvals.trade_id));
DROP POLICY IF EXISTS bids_select ON public.bids;
CREATE POLICY bids_select ON public.bids
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.auctions x WHERE x.id = bids.auction_id));
DROP POLICY IF EXISTS draft_result_teams_select ON public.draft_result_teams;
CREATE POLICY draft_result_teams_select ON public.draft_result_teams
  FOR SELECT TO anon, authenticated USING (EXISTS (SELECT 1 FROM public.draft_results x WHERE x.id = draft_result_teams.draft_result_id));

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '068_private_draft_visibility',
  'can_view_draft (public and not deleted, or host, participant, team owner, league commissioner) replaces USING (true) on teams, participants, picks, pokemon_tiers, auctions, draft_results, spectator_events and leagues; league_teams, matches, standings, trades, team_pokemon_status, weekly_summaries, weekly_highlights, match_games, match_pokemon_kos, trade_approvals, bids and draft_result_teams follow their parent row; drafts_select_member lets team owners and commissioners read the draft row too.',
  'For each of those tables: DROP POLICY <table>_select ON public.<table>; CREATE POLICY <table>_select ON public.<table> FOR SELECT USING (true); DROP POLICY drafts_select_member ON public.drafts; then DROP FUNCTION public.can_view_draft(uuid). This opens private drafts to everyone again.'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '068_private_draft_visibility');
