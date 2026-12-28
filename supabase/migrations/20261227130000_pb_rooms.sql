-- 061: 1v1 VGC Picks & Bans online rooms.
--
-- One row per room. The whole series lives in `state` (the shape of
-- src/lib/picks-bans/engine.ts SeriesState); `version` is the compare-and-set
-- counter every write in /api/pb/rooms/* checks. Players are guests: a seat is
-- proven by a random token whose sha256 is stored here, never the token.
--
-- Service role only. No grants to anon or authenticated: the browser never
-- reads or writes this table; the Next.js routes validate every action with
-- the shared engine and the regulation's server-side pool, then write.

CREATE TABLE IF NOT EXISTS public.pb_rooms (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{6}$'),
  state jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  seat0_token_hash text NOT NULL CHECK (seat0_token_hash ~ '^[0-9a-f]{64}$'),
  seat1_token_hash text CHECK (seat1_token_hash IS NULL OR seat1_token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '48 hours')
);

-- Room creation deletes expired rows opportunistically.
CREATE INDEX IF NOT EXISTS pb_rooms_expires_at_idx ON public.pb_rooms (expires_at);

ALTER TABLE public.pb_rooms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pb_rooms FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pb_rooms TO service_role;

COMMENT ON TABLE public.pb_rooms IS
  '1v1 VGC Picks & Bans rooms (guest seats by sha256 token hash). Service role only; written by /api/pb/rooms/* after engine validation. Rows expire 48 h after creation.';

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT '061_pb_rooms',
  'pb_rooms table for no-login 1v1 VGC Picks & Bans rooms: series state jsonb, CAS version, sha256 seat token hashes, 48 h expiry. RLS on, service role only.',
  'DROP TABLE public.pb_rooms;'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '061_pb_rooms');
