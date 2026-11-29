-- 051: let draft players and the host broadcast on auction-live:<draft uuid> (fix plan L2)
--
-- 044 added 'auction-live' to the participant SELECT policy but left it out of
-- INSERT ("nothing broadcasts on it"). The live QA pass (29 Nov 2026) saw the
-- auction room fail to sync, and the fix plan asks for the INSERT side so a
-- player's channel on that topic is fully authorised. The auction-live branch
-- is narrower than SELECT: only participants with a team, or drafts.host_id.
-- Joined spectators (participants.team_id NULL) and public-draft viewers keep
-- SELECT-only; anon gets nothing. Other topics and ping:<room code> unchanged.
-- Note: the client only listens to postgres_changes on this topic and never
-- sends, so this INSERT branch is not required for the auction room to sync.
-- Idempotent; skipped when the realtime schema is absent.
--
-- NOT applied anywhere yet: staging first, prod only with Manraj's OK.

DO $realtime$
BEGIN
  IF to_regclass('realtime.messages') IS NULL THEN
    RAISE NOTICE 'realtime.messages not found, skipping auction-live insert policy';
    RETURN;
  END IF;

  DROP POLICY IF EXISTS realtime_draft_insert_p029 ON realtime.messages;
  CREATE POLICY realtime_draft_insert_p029 ON realtime.messages
    FOR INSERT TO authenticated
    WITH CHECK (
      ((split_part((SELECT realtime.topic()), ':', 1) = ANY (ARRAY['draft', 'auction-updates', 'presence']))
        AND EXISTS (
          SELECT 1 FROM public.participants p
          WHERE p.draft_id = (NULLIF(split_part((SELECT realtime.topic()), ':', 2), ''))::uuid
            AND p.user_id = (SELECT public.clerk_user_id())))
      -- auction-live: team owners and the host only. A joined spectator has a
      -- participants row with team_id NULL (join_draft_atomic), so it is excluded.
      OR ((split_part((SELECT realtime.topic()), ':', 1) = 'auction-live')
        AND (EXISTS (
            SELECT 1 FROM public.participants p
            WHERE p.draft_id = (NULLIF(split_part((SELECT realtime.topic()), ':', 2), ''))::uuid
              AND p.user_id = (SELECT public.clerk_user_id())
              AND p.team_id IS NOT NULL)
          OR EXISTS (
            SELECT 1 FROM public.drafts d
            WHERE d.id = (NULLIF(split_part((SELECT realtime.topic()), ':', 2), ''))::uuid
              AND d.host_id = (SELECT public.clerk_user_id()))))
      OR ((split_part((SELECT realtime.topic()), ':', 1) = 'ping')
        AND EXISTS (
          SELECT 1 FROM public.drafts d JOIN public.participants p ON p.draft_id = d.id
          WHERE lower(d.room_code) = split_part((SELECT realtime.topic()), ':', 2)
            AND p.user_id = (SELECT public.clerk_user_id())))
    );
END
$realtime$;

-- Staging check (run as each role; expected result in brackets):
--   participant JWT: INSERT on topic 'auction-live:<draft uuid>'  [allowed]
--   anon:            INSERT on the same topic                     [denied]
--   spectator who joined the draft (participants row, team_id NULL):
--                    SELECT allowed, INSERT on auction-live denied
--   host without a team: INSERT on auction-live                    [allowed]
--   viewer of a public draft (no participants row): SELECT allowed, INSERT denied

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '051_realtime_auction_live_insert',
  'Add auction-live to realtime_draft_insert_p029 for team owners and the host only. Spectators stay SELECT-only.',
  'Recreate realtime_draft_insert_p029 from 20261124150800_realtime_channel_policies.sql (topics draft, auction-updates, presence, plus ping).'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '051_realtime_auction_live_insert'
);
