-- 055: drafts are created only by POST /api/draft/create (service role)
--
-- The route now refuses setups that can never finish (pool smaller than
-- teams x picks, budget below the cheapest full roster, unfillable tier caps;
-- src/lib/draft-feasibility.ts). Clients could still skip it: anon and
-- authenticated kept the default INSERT grant on public.drafts and the
-- "drafts_insert" policy (20260324114038) allows any row. No app code inserts
-- drafts with a user token (DraftService.createDraft is legacy and unused;
-- tournament lobbies use the service role too), so close the direct path.
-- UPDATE was already revoked (20260510184215). Idempotent.

DROP POLICY IF EXISTS "drafts_insert" ON public.drafts;
DROP POLICY IF EXISTS "Drafts can be created by anyone" ON public.drafts;

REVOKE INSERT ON public.drafts FROM PUBLIC, anon, authenticated;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '055_draft_create_feasibility',
  'Revoke client INSERT on drafts and drop the permissive drafts_insert policy, so every draft goes through /api/draft/create and its feasibility check.',
  'GRANT INSERT ON public.drafts TO anon, authenticated; CREATE POLICY "drafts_insert" ON public.drafts FOR INSERT WITH CHECK (true);'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '055_draft_create_feasibility'
);
