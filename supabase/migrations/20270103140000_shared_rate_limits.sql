-- 073: rate limits that hold across all server instances without Upstash (src/lib/rate-limit.ts).
-- Needs no other migration. Until it is applied the app keeps its per-instance limits.

-- Counters only, so losing them in a crash costs nothing: UNLOGGED skips the write-ahead log.
CREATE UNLOGGED TABLE IF NOT EXISTS public.rate_limit_hits (
  -- Keyed sha256 of rule + client, made by the app. The CHECK keeps raw IP addresses and user ids out.
  key text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_hits_expires_at_idx ON public.rate_limit_hits (expires_at);
ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_hits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_hits TO service_role;

-- One row per key; its window starts at the first hit. Simultaneous calls queue on that row, so none is missed.
-- shortcut: a fixed window lets up to twice the limit through around its end; store hit times if that matters.
CREATE OR REPLACE FUNCTION public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
RETURNS TABLE (allowed boolean, retry_after integer)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  INSERT INTO rate_limit_hits AS r (key, hits, expires_at)
  VALUES (p_key, 1, now() + make_interval(secs => p_window_seconds))
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.expires_at <= now() THEN 1 ELSE least(r.hits + 1, p_limit + 1) END,
    expires_at = CASE WHEN r.expires_at <= now() THEN EXCLUDED.expires_at ELSE r.expires_at END
  RETURNING r.hits <= p_limit,
    CASE WHEN r.hits <= p_limit THEN 0 ELSE greatest(1, ceil(extract(epoch FROM r.expires_at - now())))::integer END;

  -- Each call adds at most one row and removes up to ten expired ones, so random keys cannot pile up.
  -- After the upsert, and skipping locked rows, so two calls never wait for each other.
  DELETE FROM rate_limit_hits WHERE key IN (
    SELECT old.key FROM rate_limit_hits old WHERE old.expires_at <= now()
     ORDER BY old.expires_at LIMIT 10 FOR UPDATE SKIP LOCKED);
END;
$$;
REVOKE ALL ON FUNCTION public.hit_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hit_rate_limit(text, integer, integer) TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '073_shared_rate_limits',
  'rate_limit_hits (hashed client keys, expiring rows) and hit_rate_limit(key, limit, window_seconds), service role only: rate limits shared by all server instances without Upstash.',
  'DROP FUNCTION public.hit_rate_limit(text, integer, integer); DROP TABLE public.rate_limit_hits;'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '073_shared_rate_limits');
