-- Batch 3 (D / F3): atomic claim of a one-off Discord post key.
--
-- src/lib/discord-dispatch.ts claimKey() used to read posted_keys, then write
-- the array back. Two dispatches for the same result/trade/free-agency event in
-- the same instant could both see the key missing and both post. This RPC
-- claims the key in one UPDATE guarded by "key not yet present", so exactly one
-- caller gets true. Service role only, like discord_settings itself.

CREATE OR REPLACE FUNCTION public.discord_claim_post_key(p_draft_id uuid, p_key text, p_keep integer DEFAULT 200)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claimed boolean;
BEGIN
  IF p_key IS NULL OR length(p_key) = 0 OR length(p_key) > 200 THEN
    RETURN false;
  END IF;

  UPDATE public.discord_settings
  SET posted_keys = (
        SELECT COALESCE(array_agg(k ORDER BY ord), '{}')
        FROM (
          SELECT k, ord
          FROM unnest(array_append(posted_keys, p_key)) WITH ORDINALITY AS t(k, ord)
          ORDER BY ord DESC
          LIMIT GREATEST(p_keep, 1)
        ) kept
      ),
      updated_at = NOW()
  WHERE draft_id = p_draft_id
    AND NOT (p_key = ANY(posted_keys))
  RETURNING true INTO v_claimed;

  RETURN COALESCE(v_claimed, false);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.discord_claim_post_key(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.discord_claim_post_key(uuid, text, integer) TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '064_discord_claim_post_key',
  'Atomic discord_claim_post_key RPC so concurrent result/trade/FA dispatches cannot double-post.',
  'DROP FUNCTION public.discord_claim_post_key(uuid, text, integer);'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '064_discord_claim_post_key');
