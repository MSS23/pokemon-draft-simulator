-- 054: in-draft chat, Batch 1 / MVP (decisions from Manraj, 29 Nov 2026)
--
-- Reuses public.chat_messages (bootstrap). Rules:
--   * Only players (a participants row with team_id NOT NULL) and the host
--     (drafts.host_id) can read or write. Joined spectators (team_id NULL),
--     public-draft viewers and anon see nothing: 030's public-draft-anyone
--     SELECT policy is dropped.
--   * The room is read-only once the draft is completed, cancelled, deleted
--     or soft-deleted: INSERT and DELETE need status setup / active / paused
--     and deleted_at NULL. History stays readable.
--   * Client inserts are plain text, 1-280 characters after trimming, sent as
--     the caller (sender_id = clerk_user_id()).
--   * BEFORE INSERT trigger: trims the text, stamps created_at = now() (so a
--     client cannot backdate around the limit), snapshots sender_name from
--     participants.display_name, and rate-limits 1 message / 2 s and
--     30 messages / 5 min per (draft_id, sender_id). The error uses SQLSTATE
--     PT429, which PostgREST returns as HTTP 429. Sends are counted in
--     chat_rate_events, not chat_messages, so deleting a message does not
--     free a slot.
--   * DELETE: sender or host (as 025c), and only while the room is writable.
--     UPDATE is removed: the MVP has no edits, and an edit after the draft
--     ends would break read-only.
--   * Realtime: SELECT on topic chat:<draft uuid> for players and the host
--     only. No INSERT branch (writes go through the table; the server fans
--     out postgres_changes). chat_messages stays in supabase_realtime.
-- The legacy chat RPCs (send_chat_message, add/remove_message_reaction,
-- get_chat_messages) stay revoked / dropped. Nothing here grants them.
-- Idempotent.
--
-- NOT applied anywhere yet: needs Manraj's OK, prod apply in the Friday 4 Dec batch.

-- ---------------------------------------------------------------------
-- Membership helper. SECURITY DEFINER so the check does not depend on the
-- caller's RLS view of participants / drafts. Answers only for the caller.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_draft_chat_member(p_draft_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.clerk_user_id() IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.participants p
       WHERE p.draft_id = p_draft_id
         AND p.user_id = public.clerk_user_id()
         AND p.team_id IS NOT NULL)
    OR EXISTS (
      SELECT 1 FROM public.drafts d
       WHERE d.id = p_draft_id
         AND d.host_id = public.clerk_user_id())
  )
$$;

REVOKE ALL ON FUNCTION public.is_draft_chat_member(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_draft_chat_member(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_draft_chat_member(uuid) TO authenticated;

-- ---------------------------------------------------------------------
-- Length. NOT VALID: checks every new or changed row without failing the
-- apply on legacy rows (the table has had no client, so none are expected).
-- ---------------------------------------------------------------------
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_length;
ALTER TABLE public.chat_messages
  ADD CONSTRAINT chat_messages_length
  CHECK (char_length(btrim(message)) BETWEEN 1 AND 280) NOT VALID;

-- ---------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS chat_messages_select_visible ON public.chat_messages;
DROP POLICY IF EXISTS chat_messages_select_in_draft ON public.chat_messages;
DROP POLICY IF EXISTS chat_messages_select ON public.chat_messages;
DROP POLICY IF EXISTS chat_messages_select_player_or_host ON public.chat_messages;
CREATE POLICY chat_messages_select_player_or_host ON public.chat_messages
  FOR SELECT TO authenticated
  USING (public.is_draft_chat_member(draft_id));

DROP POLICY IF EXISTS chat_messages_insert ON public.chat_messages;
CREATE POLICY chat_messages_insert ON public.chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = public.clerk_user_id()
    AND message_type = 'text'
    AND COALESCE(is_pinned, false) = false
    AND public.is_draft_chat_member(draft_id)
    AND EXISTS (
      SELECT 1 FROM public.drafts d
       WHERE d.id = chat_messages.draft_id
         AND d.status IN ('setup', 'active', 'paused')
         AND d.deleted_at IS NULL)
  );

DROP POLICY IF EXISTS chat_messages_update_self ON public.chat_messages;
DROP POLICY IF EXISTS chat_messages_update ON public.chat_messages;
REVOKE UPDATE ON public.chat_messages FROM anon, authenticated;
REVOKE ALL ON public.chat_messages FROM anon;

-- Same lifecycle as INSERT: no deletes once the room is read-only.
DROP POLICY IF EXISTS chat_messages_delete_self_or_host ON public.chat_messages;
CREATE POLICY chat_messages_delete_self_or_host ON public.chat_messages
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.drafts d
       WHERE d.id = chat_messages.draft_id
         AND d.status IN ('setup', 'active', 'paused')
         AND d.deleted_at IS NULL
         AND (chat_messages.sender_id = public.clerk_user_id()
              OR d.host_id = public.clerk_user_id()))
  );

-- ---------------------------------------------------------------------
-- Rate-limit ledger: one row per accepted send, independent of the
-- deletable history. Clients have no access; only the trigger writes it.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_rate_events (
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  sender_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_rate_events_sender_idx
  ON public.chat_rate_events (draft_id, sender_id, created_at);
ALTER TABLE public.chat_rate_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_rate_events FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- BEFORE INSERT: normalise + rate limit
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chat_messages_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text;
BEGIN
  NEW.message := btrim(NEW.message);
  NEW.created_at := now();
  NEW.updated_at := now();

  SELECT p.display_name INTO v_name
    FROM public.participants p
   WHERE p.draft_id = NEW.draft_id AND p.user_id = NEW.sender_id
   LIMIT 1;
  IF COALESCE(btrim(v_name), '') <> '' THEN
    NEW.sender_name := left(btrim(v_name), 50);
  ELSE
    NEW.sender_name := left(COALESCE(NULLIF(btrim(NEW.sender_name), ''), 'Player'), 50);
  END IF;

  -- Serialise one sender's inserts so two parallel requests cannot both pass.
  PERFORM pg_advisory_xact_lock(hashtext('chat:' || NEW.draft_id::text || ':' || NEW.sender_id));

  -- Count from the ledger, not chat_messages: deleting a message frees nothing.
  DELETE FROM public.chat_rate_events e
   WHERE e.draft_id = NEW.draft_id AND e.sender_id = NEW.sender_id
     AND e.created_at <= now() - interval '5 minutes';

  IF EXISTS (
    SELECT 1 FROM public.chat_rate_events e
     WHERE e.draft_id = NEW.draft_id AND e.sender_id = NEW.sender_id
       AND e.created_at > now() - interval '2 seconds'
  ) OR (
    SELECT count(*) FROM public.chat_rate_events e
     WHERE e.draft_id = NEW.draft_id AND e.sender_id = NEW.sender_id
  ) >= 30 THEN
    RAISE EXCEPTION 'You''re sending too fast.'
      USING ERRCODE = 'PT429', HINT = 'chat_rate_limited';
  END IF;

  -- Rolls back with the insert if RLS or a CHECK rejects the row afterwards.
  INSERT INTO public.chat_rate_events (draft_id, sender_id) VALUES (NEW.draft_id, NEW.sender_id);

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.chat_messages_before_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.chat_messages_before_insert() FROM anon, authenticated;

DROP TRIGGER IF EXISTS chat_messages_before_insert ON public.chat_messages;
CREATE TRIGGER chat_messages_before_insert
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.chat_messages_before_insert();

-- ---------------------------------------------------------------------
-- Realtime: chat:<draft uuid>, players and host only. SELECT only.
-- ---------------------------------------------------------------------
DO $realtime$
BEGIN
  IF to_regclass('realtime.messages') IS NULL THEN
    RAISE NOTICE 'realtime.messages not found, skipping chat topic policy';
  ELSE
    DROP POLICY IF EXISTS realtime_chat_select_p054 ON realtime.messages;
    CREATE POLICY realtime_chat_select_p054 ON realtime.messages
      FOR SELECT TO authenticated
      USING (
        split_part((SELECT realtime.topic()), ':', 1) = 'chat'
        AND public.is_draft_chat_member(
          (NULLIF(split_part((SELECT realtime.topic()), ':', 2), ''))::uuid)
      );
  END IF;

  -- Bootstrap adds chat_messages to supabase_realtime; re-add if it was dropped.
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_messages')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
  END IF;
END
$realtime$;

-- Staging check (run as each role; expected result in brackets):
--   player (team_id set):          SELECT/INSERT chat_messages [allowed]; SELECT topic chat:<uuid> [allowed]
--   host without a team:           SELECT/INSERT [allowed]; delete anyone's message [allowed]
--   joined spectator (team NULL):  SELECT/INSERT [denied]; topic chat:<uuid> [denied]
--   public-draft viewer / anon:    SELECT/INSERT [denied]; topic chat:<uuid> [denied]
--   any member after completed:    SELECT [allowed]; INSERT/DELETE [denied]
--   2 sends < 2 s apart:           second fails, SQLSTATE PT429 (HTTP 429)
--   send, delete it, send again:   second send fails, PT429

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '054_draft_chat_ready',
  'Draft chat MVP: players + host only (read and write), read-only (INSERT and DELETE) after completed, 280-char CHECK, rate-limit trigger with chat_rate_events ledger, realtime chat:<uuid> SELECT policy, chat UPDATE removed.',
  'DROP TRIGGER chat_messages_before_insert; DROP POLICY realtime_chat_select_p054, chat_messages_select_player_or_host; recreate chat_messages_select_visible (030), chat_messages_insert (046), chat_messages_update_self and chat_messages_delete_self_or_host (025c); DROP CONSTRAINT chat_messages_length; DROP TABLE chat_rate_events; DROP FUNCTION is_draft_chat_member, chat_messages_before_insert.'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '054_draft_chat_ready'
);
