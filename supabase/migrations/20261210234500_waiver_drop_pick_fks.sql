-- 057: a free-agent claim deletes the dropped pick (process_waiver_claim).
-- Three foreign keys to picks(id) had no ON DELETE action, so the delete
-- failed with 23503 (team_pokemon_status_pick_id_fkey) and no claim could
-- complete once the pick had a status row.
--
-- team_pokemon_status: the row describes that pick, so it goes with it
--   (same as match_pokemon_kos.pick_id, which already cascades).
-- weekly_summaries / weekly_highlights: history rows survive; the pointer
--   to the dropped pick is cleared.

ALTER TABLE public.team_pokemon_status
  DROP CONSTRAINT team_pokemon_status_pick_id_fkey,
  ADD CONSTRAINT team_pokemon_status_pick_id_fkey
    FOREIGN KEY (pick_id) REFERENCES public.picks(id) ON DELETE CASCADE;

ALTER TABLE public.weekly_summaries
  DROP CONSTRAINT weekly_summaries_most_kos_pick_id_fkey,
  ADD CONSTRAINT weekly_summaries_most_kos_pick_id_fkey
    FOREIGN KEY (most_kos_pick_id) REFERENCES public.picks(id) ON DELETE SET NULL;

ALTER TABLE public.weekly_highlights
  DROP CONSTRAINT weekly_highlights_pick_id_fkey,
  ADD CONSTRAINT weekly_highlights_pick_id_fkey
    FOREIGN KEY (pick_id) REFERENCES public.picks(id) ON DELETE SET NULL;
