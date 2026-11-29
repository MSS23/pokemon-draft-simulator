import { describe, it, expect } from 'vitest'
import { deriveDisplayName, authUserNameSource } from '@/lib/display-name'
import { profileSaveFields } from '@/lib/profile-save'

describe('deriveDisplayName (L9)', () => {
  it('prefers the Clerk username', () => {
    expect(deriveDisplayName({ username: 'ashk', firstName: 'Ash', lastName: 'K', email: 'a@x.com' })).toBe('ashk')
  })
  it('then first + last name', () => {
    expect(deriveDisplayName({ username: ' ', firstName: 'Ash', lastName: 'Ketchum', email: 'a@x.com' })).toBe('Ash Ketchum')
    expect(deriveDisplayName({ firstName: 'Ash' })).toBe('Ash')
  })
  it('then the email local-part', () => {
    expect(deriveDisplayName({ email: 'misty@cerulean.gym' })).toBe('misty')
  })
  it('then "Player" — a Clerk id like user_3xxx never becomes Player-user_3', () => {
    expect(deriveDisplayName(null)).toBe('Player')
    expect(deriveDisplayName({})).toBe('Player')
    expect(deriveDisplayName({ username: null, email: '' })).not.toMatch(/user_/)
  })
  it('reads AuthContext users', () => {
    expect(deriveDisplayName(authUserNameSource({ email: 'b@x.com', user_metadata: { username: 'brock' } }))).toBe('brock')
    expect(deriveDisplayName(authUserNameSource({ email: 'b@x.com', user_metadata: {} }))).toBe('b')
  })
})

describe('profileSaveFields (L9)', () => {
  it('only sends columns authenticated may UPDATE', () => {
    const fields = profileSaveFields({
      username: 'ashk', display_name: 'Ash', avatar_url: null, favorite_pokemon: 'Pikachu', bio: null,
      twitter_profile: null, twitch_channel: null, nationality: '',
      ...({ is_admin: true, is_verified: true, email: 'x@y.z', user_id: 'user_1' } as object),
    } as Parameters<typeof profileSaveFields>[0])
    expect(Object.keys(fields).sort()).toEqual([
      'avatar_url', 'bio', 'display_name', 'favorite_pokemon', 'nationality',
      'twitch_channel', 'twitter_profile', 'updated_at', 'username',
    ])
    expect(fields.nationality).toBeNull()
  })
})
