-- 052: user_profiles UPDATE column grants for the settings page (fix plan L9)
--
-- 20260510184046 limited authenticated UPDATE to display_name, avatar_url,
-- bio, preferences, updated_at. Settings also saves username,
-- favorite_pokemon, twitter_profile, twitch_channel and nationality, so every
-- save (and every upsert's ON CONFLICT DO UPDATE) failed with 42501.
-- Row scope is unchanged: user_profiles_update_self still limits UPDATE to
-- user_id = clerk_user_id(), and the INSERT WITH CHECK still blocks
-- self-granted is_admin / is_verified.
-- Deliberately NOT granted: is_admin, is_verified, email, stats,
-- total_drafts_created, total_drafts_participated.
-- GRANT is idempotent.
--
-- NOT applied anywhere yet: staging first, prod only with Manraj's OK.

GRANT UPDATE (username, favorite_pokemon, twitter_profile, twitch_channel, nationality)
  ON public.user_profiles TO authenticated;

-- Staging check, signed in as a normal user:
--   UPDATE user_profiles SET username = 'x', nationality = 'GB' WHERE user_id = clerk_user_id();  [ok]
--   UPDATE user_profiles SET is_admin = true WHERE user_id = clerk_user_id();                     [42501]

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '052_user_profiles_update_grants',
  'Grant authenticated UPDATE on user_profiles username, favorite_pokemon, twitter_profile, twitch_channel, nationality (settings save was 42501).',
  'REVOKE UPDATE (username, favorite_pokemon, twitter_profile, twitch_channel, nationality) ON public.user_profiles FROM authenticated;'
WHERE NOT EXISTS (
  SELECT 1 FROM public._migrations WHERE name = '052_user_profiles_update_grants'
);
