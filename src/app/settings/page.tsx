'use client'

import Link from 'next/link'
import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import { User, Shield, Trash2, Download, MapPin, ExternalLink } from 'lucide-react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { useAuth } from '@/contexts/AuthContext'
import { useClerk } from '@clerk/nextjs'
import { toast } from 'sonner'
import { createLogger } from '@/lib/logger'
import { friendlyError } from '@/lib/friendly-error'
import { countries } from '@/lib/countries'
import { deriveDisplayName, authUserNameSource } from '@/lib/display-name'
import { profileSaveFields } from '@/lib/profile-save'
import { readMyProfile, readProfileVisibility, saveProfileVisibility, type ProfileVisibility } from '@/lib/my-profile'

interface UserProfile {
  user_id: string
  username: string
  display_name: string
  avatar_url: string | null
  favorite_pokemon: string
  bio: string | null
  twitter_profile: string | null
  twitch_channel: string | null
  nationality: string | null
}

const COUNTRIES = countries()

const VISIBILITY: { value: ProfileVisibility; label: string; text: string }[] = [
  { value: 'public', label: 'Public', text: 'Anyone with the link can see your profile page, signed in or not.' },
  { value: 'league_only', label: 'League only', text: 'You, and signed-in people who play in or host a draft or league with you. Spectators do not count.' },
  { value: 'private', label: 'Private', text: 'Only you. To everyone else your profile page looks like it does not exist.' },
]

/** One form per account: another account never starts from this one's values. */
export default function SettingsPage() {
  const { user } = useAuth()
  return <SettingsForm key={user?.id ?? 'signed-out'} />
}

function SettingsForm() {
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const clerk = useClerk()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  /** The form as it was read: only what differs from it is saved, so an old tab never undoes another one. */
  const [loadedProfile, setLoadedProfile] = useState<UserProfile | null>(null)
  const [profileExists, setProfileExists] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [savedVisibility, setSavedVisibility] = useState<ProfileVisibility | null>(null) // null: the database does not enforce a choice yet
  /** Picked in this tab and not saved yet. Only this is ever saved: another tab may have changed the saved value. */
  const [chosenVisibility, setChosenVisibility] = useState<ProfileVisibility | null>(null)
  const visibility = savedVisibility && (chosenVisibility ?? savedVisibility)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const loadProfile = useCallback(async (userId: string) => {
    if (!supabase) return

    // No row is the normal first-run state for a new Clerk account.
    const [{ data, error }, seenBy] = await Promise.all([
      readMyProfile(userId),
      readProfileVisibility().catch((err: unknown) => ({ failed: err })),
    ])
    const visibilityFailed = seenBy !== null && typeof seenBy === 'object'

    // A failed read is not a new account: the blank form would save over the real profile.
    setLoadFailed(!!error || visibilityFailed)
    if (error || visibilityFailed) {
      createLogger('SettingsPage').error('Load profile error:', error ?? seenBy)
      setLoading(false)
      return
    }
    setSavedVisibility(seenBy)

    setProfileExists(!!data)
    let form = data as unknown as UserProfile
    if (!data) {
      const name = deriveDisplayName(authUserNameSource(user))
      form = {
        user_id: userId,
        username: name,
        display_name: name,
        avatar_url: null,
        favorite_pokemon: 'Pikachu',
        bio: null,
        twitter_profile: null,
        twitch_channel: null,
        nationality: null,
      }
    }
    setProfile(form)
    setLoadedProfile(form)

    setLoading(false)
  }, [user])

  const userId = user?.id

  useEffect(() => {
    if (authLoading) return
    if (!userId) { setLoading(false); return }
    loadProfile(userId)
  }, [authLoading, userId]) // eslint-disable-line react-hooks/exhaustive-deps -- once per account: Clerk hands out a new user object now and then, and a second load would undo what is typed

  // Another tab or device may have changed who can see the profile: show the saved value on every return.
  const offersVisibility = savedVisibility !== null
  useEffect(() => {
    if (!offersVisibility) return
    let live = true
    const refresh = () => {
      if (document.hidden) return
      readProfileVisibility().then(now => { if (live && now) setSavedVisibility(now) }, () => { /* keeps the last known value; a save reads it again */ })
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => { live = false; window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [offersVisibility])

  async function handleSaveProfile() {
    if (!profile || !loadedProfile || !supabase) return
    setSaving(true)
    let fieldsSaved = false, visibilitySaved = false
    try {
      const fields = profileSaveFields(profile)
      const before = profileSaveFields(loadedProfile)
      const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => key === 'updated_at' || value !== before[key as keyof typeof fields])) as Partial<typeof fields>
      // What is saved now decides whether the choice opens or closes the profile, not what this tab last saw.
      const current = chosenVisibility && await readProfileVisibility()
      if (current) setSavedVisibility(current)
      const newVisibility = current && chosenVisibility !== current ? chosenVisibility : null
      // VISIBILITY goes from open to closed. Closing is saved first, opening last and only once the other
      // fields are saved: nothing old or new is ever shown to more people than the form says.
      const order = VISIBILITY.map(o => o.value)
      const opens = !!newVisibility && !!current && order.indexOf(newVisibility) < order.indexOf(current)
      const saveVisibility = async () => {
        if (!newVisibility) return
        await saveProfileVisibility(newVisibility)
        setSavedVisibility(newVisibility)
        setChosenVisibility(null)
        visibilitySaved = true
      }
      if (profileExists && !opens) await saveVisibility()
      // Not an upsert: PostgREST's ON CONFLICT DO UPDATE also SETs user_id,
      // which authenticated may not UPDATE (42501). Update the existing row,
      // or insert the first one; fall back to update if another tab inserted it.
      let { error: dbError } = profileExists
        ? await supabase.from('user_profiles').update(changed).eq('user_id', profile.user_id)
        : await supabase.from('user_profiles').insert({
            user_id: profile.user_id, ...fields,
            ...(newVisibility && { preferences: { privacy: { profileVisibility: newVisibility } } }),
          })
      const inserted = !profileExists && !dbError // the first row holds the choice too
      if (inserted && newVisibility) setSavedVisibility(newVisibility)
      if (!profileExists && dbError?.code === '23505' && /user_id/.test(`${dbError.message} ${dbError.details ?? ''}`)) {
        if (!opens) await saveVisibility();
        ({ error: dbError } = await supabase.from('user_profiles').update(changed).eq('user_id', profile.user_id))
      }
      if (dbError) throw dbError
      fieldsSaved = true
      setLoadedProfile(profile)
      setProfileExists(true)
      if (opens && !inserted) await saveVisibility()
      setChosenVisibility(null)

      toast.success('Profile saved!')
    } catch (err) {
      const taken = !fieldsSaved && (err as { code?: string } | null)?.code === '23505'
      if (!taken) createLogger('SettingsPage').error('Save profile error:', err)
      const saved = fieldsSaved ? 'Your profile fields were saved, but not who can see them.'
        : visibilitySaved ? 'Who can see your profile was saved, but not the other fields.'
        : 'Nothing was saved.'
      toast.error(`${saved} ${taken ? 'That username is already taken' : friendlyError(err, 'Please try again.')}`)
    } finally {
      setSaving(false)
    }
  }

  if (authLoading || loading) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Loading..." waitingForSignIn={authLoading} />
      </SidebarLayout>
    )
  }

  if (!user) {
    return (
      <SidebarLayout>
        <div className="min-h-[65dvh] p-4 flex items-center justify-center">
          <Card className="max-w-md w-full">
            <CardHeader>
              <h1 className="section-heading">Login Required</h1>
              <p className="text-sm text-muted-foreground">Sign in to manage your settings.</p>
            </CardHeader>
            <CardContent>
              <Button asChild variant="brand" className="w-full">
                <Link href="/sign-in">Sign In</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </SidebarLayout>
    )
  }

  if (loadFailed) {
    return (
      <SidebarLayout>
        <div className="page-reading space-y-4">
          <h1 className="page-title">Settings</h1>
          <p role="alert" className="text-sm text-muted-foreground">Could not load your profile. Nothing was changed.</p>
          <Button onClick={() => { setLoading(true); loadProfile(user.id) }}>Try again</Button>
        </div>
      </SidebarLayout>
    )
  }

  if (!profile) return null

  const displayName = profile.display_name || profile.username || 'Trainer'
  const deleteConfirmTarget = profile.username || profile.display_name || 'DELETE'

  return (
    <SidebarLayout>
      <div className="page-reading space-y-4 sm:space-y-6">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage your account and preferences.</p>
        </div>

        <Tabs defaultValue="profile">
          <TabsList className="grid grid-cols-2 w-full max-sm:h-auto max-sm:[&>button]:h-11 max-sm:[&>button]:px-0 max-sm:[&_svg]:hidden">
            <TabsTrigger value="profile" className="flex items-center gap-1.5 text-xs sm:text-sm">
              <User className="h-3.5 w-3.5 shrink-0" />
              <span>Profile</span>
            </TabsTrigger>
            <TabsTrigger value="account" className="flex items-center gap-1.5 text-xs sm:text-sm">
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span>Account</span>
            </TabsTrigger>
          </TabsList>

          {/* ── Profile Tab ── */}
          <TabsContent value="profile" className="mt-6">
            <Card>
              <CardContent className="p-[var(--card-pad)] space-y-6">
                {visibility === null ? (
                  <p className="text-sm text-muted-foreground">
                    Your profile is public: anyone with its link can see what you enter here. <Link className="underline" href={`/player/${user.id}`}>View it</Link>
                  </p>
                ) : (
                  <fieldset className="space-y-3" aria-describedby="visibility-note">
                    <legend className="text-sm font-medium">Who can see your profile</legend>
                    {VISIBILITY.map(o => (
                      <label key={o.value} className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="radio"
                          name="profile-visibility"
                          value={o.value}
                          checked={visibility === o.value}
                          onChange={() => setChosenVisibility(o.value)}
                          aria-labelledby={`visibility-${o.value}`}
                          aria-describedby={`visibility-${o.value}-text`}
                          className="mt-1 h-4 w-4 shrink-0 accent-primary"
                        />
                        <span>
                          <span id={`visibility-${o.value}`} className="block text-sm font-medium">{o.label}</span>
                          <span id={`visibility-${o.value}-text`} className="block text-sm text-muted-foreground">{o.text}</span>
                        </span>
                      </label>
                    ))}
                    <p id="visibility-note" className="text-xs text-muted-foreground">
                      This covers everything on this form, plus your season list, record and titles.
                      Where you play, the name you joined with, your team, picks and results stay visible to everyone who can open that draft or league.
                      {' '}<Link className="underline" href={`/player/${user.id}`}>View your profile</Link>
                    </p>
                  </fieldset>
                )}

                {/* Avatar row */}
                <div className="flex items-center gap-4">
                  <Avatar className="w-16 h-16">
                    <AvatarImage src={profile.avatar_url || ''} />
                    <AvatarFallback className="bg-primary text-primary-foreground text-xl font-bold">
                      {displayName[0]?.toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1 space-y-1">
                    <Label htmlFor="avatar-url">Avatar URL</Label>
                    <Input
                      id="avatar-url"
                      maxLength={2048}
                      value={profile.avatar_url || ''}
                      onChange={e => setProfile({ ...profile, avatar_url: e.target.value || null })}
                      placeholder="https://example.com/avatar.png"
                    />
                    <p className="text-xs text-muted-foreground">Paste a public image URL to set your avatar.</p>
                  </div>
                </div>

                <Separator />

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="display-name">Display Name</Label>
                    <Input
                      id="display-name"
                      maxLength={64}
                      value={profile.display_name || ''}
                      onChange={e => setProfile({ ...profile, display_name: e.target.value })}
                      placeholder="Ash Ketchum"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="username">Username</Label>
                    <Input
                      id="username"
                      maxLength={64}
                      value={profile.username || ''}
                      onChange={e => setProfile({ ...profile, username: e.target.value })}
                      placeholder="ashketchum10"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="bio">Bio</Label>
                  <Textarea
                    id="bio"
                    maxLength={1000}
                    value={profile.bio || ''}
                    onChange={e => setProfile({ ...profile, bio: e.target.value })}
                    placeholder="I wanna be the very best, like no one ever was..."
                    rows={3}
                    className="resize-none"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="favorite">Favorite Pokémon</Label>
                    <Input
                      id="favorite"
                      maxLength={200}
                      value={profile.favorite_pokemon || ''}
                      onChange={e => setProfile({ ...profile, favorite_pokemon: e.target.value })}
                      placeholder="Pikachu"
                    />
                    <p className="text-xs text-muted-foreground">Shown on your profile with its animated sprite.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="nationality">Nationality</Label>
                    <select
                      id="nationality"
                      value={profile.nationality || ''}
                      onChange={e => setProfile({ ...profile, nationality: e.target.value || null })}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    >
                      <option value="">Not set</option>
                      {COUNTRIES.map(c => (
                        <option key={c.code} value={c.code}>{c.flag} {c.name}</option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">Shown as a flag on your profile and, to people who can see your profile, in league standings.</p>
                  </div>
                </div>

                <Separator />

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="twitter">Twitter / X</Label>
                    <Input
                      id="twitter"
                      maxLength={200}
                      value={profile.twitter_profile || ''}
                      onChange={e => setProfile({ ...profile, twitter_profile: e.target.value })}
                      placeholder="https://twitter.com/username"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="twitch">Twitch</Label>
                    <Input
                      id="twitch"
                      maxLength={200}
                      value={profile.twitch_channel || ''}
                      onChange={e => setProfile({ ...profile, twitch_channel: e.target.value })}
                      placeholder="https://twitch.tv/channel"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-3">
                  <Button variant="outline" onClick={() => router.push('/profile')}>
                    View Profile
                  </Button>
                  <Button variant="brand" onClick={handleSaveProfile} disabled={saving}>
                    {saving ? 'Saving...' : 'Save Profile'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── Account / Security Tab ── */}
          <TabsContent value="account" className="mt-6 space-y-4">
            {/* Email info */}
            <Card>
              <CardContent className="p-[var(--card-pad)] space-y-4">
                <h3 className="font-semibold">Account Details</h3>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <Label className="text-xs text-muted-foreground">Email address</Label>
                    <p className="text-sm font-medium mt-1">{user.email}</p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Account created</Label>
                    <p className="text-sm font-medium mt-1">
                      {user.created_at
                        ? new Date(user.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
                        : '—'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Security — managed by Clerk */}
            <Card>
              <CardContent className="p-[var(--card-pad)] space-y-4">
                <div>
                  <h3 className="font-semibold flex items-center gap-2">
                    <Shield className="h-4 w-4" />
                    Security Settings
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    Password, two-factor authentication, and connected accounts are managed through your account security settings.
                  </p>
                </div>
                <Button
                  variant="outline"
                  onClick={() => clerk.openUserProfile()}
                >
                  <ExternalLink className="h-4 w-4 mr-2" />
                  Manage Security
                </Button>
              </CardContent>
            </Card>

            {/* Replay Tour */}
            <Card>
              <CardContent className="p-[var(--card-pad)] space-y-3">
                <div>
                  <h3 className="font-semibold flex items-center gap-2">
                    <MapPin className="h-4 w-4" />
                    Dashboard Tour
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    Replay the onboarding tour to rediscover dashboard features.
                  </p>
                </div>
                <Button
                  variant="outline"
                  onClick={() => {
                    try {
                      localStorage.removeItem('tour:completed')
                      localStorage.removeItem('tour:favoritePokemon')
                      localStorage.setItem('tour:pendingStart', '1')
                      window.location.href = '/dashboard'
                    } catch {}
                  }}
                >
                  Replay Tour
                </Button>
              </CardContent>
            </Card>

            {/* Data Export */}
            <Card>
              <CardContent className="p-[var(--card-pad)] space-y-3">
                <div>
                  <h3 className="font-semibold flex items-center gap-2">
                    <Download className="h-4 w-4" />
                    Your Data
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    Download all data associated with your account (GDPR).
                  </p>
                </div>
                <Button
                  variant="outline"
                  onClick={async () => {
                    try {
                      const res = await fetch('/api/user/export')
                      if (!res.ok) { toast.error('Export failed'); return }
                      const blob = await res.blob()
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `pokemon-draft-export-${new Date().toISOString().split('T')[0]}.json`
                      a.click()
                      URL.revokeObjectURL(url)
                      toast.success('Data exported!')
                    } catch { toast.error('Export failed') }
                  }}
                >
                  Download My Data
                </Button>
              </CardContent>
            </Card>

            {/* Danger Zone */}
            <Card className="border-destructive/40">
              <CardContent className="p-[var(--card-pad)] space-y-4">
                <div>
                  <h3 className="font-semibold flex items-center gap-2 text-destructive">
                    <Trash2 className="h-4 w-4" />
                    Danger Zone
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    Permanently delete your account and all associated data. This cannot be undone.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="delete-confirm" className="text-sm">
                    Type <strong>{deleteConfirmTarget}</strong> to confirm
                  </Label>
                  <Input
                    id="delete-confirm"
                    value={deleteConfirmText}
                    onChange={e => setDeleteConfirmText(e.target.value)}
                    placeholder="Type to confirm"
                    className="border-destructive/40 max-w-xs"
                  />
                </div>
                <Button
                  variant="destructive"
                  disabled={isDeleting || deleteConfirmText !== deleteConfirmTarget}
                  onClick={async () => {
                    setIsDeleting(true)
                    try {
                      const res = await fetch('/api/user/delete', {
                        method: 'DELETE',
                      })
                      if (!res.ok) {
                        const data = await res.json().catch(() => ({}))
                        throw new Error(data.error || 'Deletion failed')
                      }
                      toast.success('Account deleted. Goodbye!')
                      router.push('/')
                    } catch (err) {
                      toast.error(friendlyError(err, 'Failed to delete account'))
                    } finally {
                      setIsDeleting(false)
                    }
                  }}
                >
                  {isDeleting ? 'Deleting...' : 'Delete My Account'}
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

        </Tabs>
      </div>
    </SidebarLayout>
  )
}
