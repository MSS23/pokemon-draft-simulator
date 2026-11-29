/**
 * The settings-page profile payload, limited to the user_profiles columns
 * `authenticated` may UPDATE (20260510184046 + 20261129120100). Never
 * is_admin, is_verified, email, stats or user_id (row key, set only on insert).
 */
export interface ProfileFormValues {
  username: string
  display_name: string
  avatar_url: string | null
  favorite_pokemon: string | null
  bio: string | null
  twitter_profile: string | null
  twitch_channel: string | null
  nationality: string | null
}

export function profileSaveFields(p: ProfileFormValues) {
  return {
    username: p.username,
    display_name: p.display_name,
    avatar_url: p.avatar_url,
    favorite_pokemon: p.favorite_pokemon,
    bio: p.bio,
    twitter_profile: p.twitter_profile,
    twitch_channel: p.twitch_channel,
    nationality: p.nationality || null,
    updated_at: new Date().toISOString(),
  }
}
