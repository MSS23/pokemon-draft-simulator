import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// I-02 / L9: profile save updates the existing row (no user_id in the SET) or
// inserts the first one; a missing row loads fine; prefs save surfaces errors.
const insert = vi.fn()
const update = vi.fn()
const PROFILE = { user_id: 'user_1', username: 'ash', display_name: 'Ash', avatar_url: null, favorite_pokemon: 'Pikachu', bio: null, twitter_profile: null, twitch_channel: null, nationality: null }
let profileRow: typeof PROFILE | null = PROFILE
let readError: { message: string } | null = null
// What get_profile_visibility answers; `missing` = migration 071 is not applied.
let visibility: { data: string | null; error: { code?: string; message: string } | null }
const missing = { data: null, error: { code: 'PGRST202', message: 'no function' } }
const setVisibility = vi.fn()
const toastError = vi.fn()
const toastSuccess = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) => {
      if (name === 'get_profile_visibility') return Promise.resolve(visibility)
      if (name === 'set_profile_visibility') return Promise.resolve(setVisibility(args))
      return { maybeSingle: async () => ({ data: readError ? null : profileRow, error: readError }) } // get_my_profile
    },
    from: () => ({
      insert: async (...args: unknown[]) => insert(...args),
      update: (...args: unknown[]) => { update(...args); return { eq: async () => update.mock.results.at(-1)?.value ?? { error: null } } },
    }),
  },
}))
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: (...a: unknown[]) => toastSuccess(...a) } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({ signOut: vi.fn() }) }))
// One object, as AuthContext gives: a new one per render would load the profile again over every edit.
const auth = vi.hoisted(() => ({ user: { id: 'user_1', email: 'a@b.c', user_metadata: { username: 'ashk' } }, loading: false }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }) }))

import SettingsPage from '@/app/settings/page'

beforeEach(() => {
  visibility = missing
  setVisibility.mockReset()
  setVisibility.mockReturnValue({ error: null })
})

// The fallback's own bg-muted won over the old brand class: white on pale grey.
it('shows the initial on the primary colour', async () => {
  profileRow = PROFILE
  render(<SettingsPage />)
  const initial = await screen.findByText('A')
  expect(initial).toHaveClass('bg-primary', 'text-primary-foreground')
  expect(initial).not.toHaveClass('bg-muted')
})

describe('SettingsPage saves', () => {
  beforeEach(() => {
    profileRow = PROFILE
    readError = null
    insert.mockReset()
    insert.mockResolvedValue({ error: null })
    update.mockReset()
    update.mockReturnValue({ error: null })
    toastError.mockReset()
    toastSuccess.mockReset()
  })

  it('updates the existing row with only granted columns (no user_id, is_admin, email)', async () => {
    render(<SettingsPage />)
    for (const box of (await screen.findAllByRole('textbox'))) await userEvent.type(box, 'x')
    await userEvent.click(screen.getByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(update).toHaveBeenCalled())
    const payload = update.mock.calls[0][0] as Record<string, unknown>
    expect(payload).not.toHaveProperty('user_id')
    expect(payload).not.toHaveProperty('is_admin')
    expect(payload).not.toHaveProperty('email')
    expect(payload.username).toBe('ashx')
    expect(insert).not.toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalledWith('Profile saved!')
  })

  it('loads with no profile row (new Clerk user) and inserts the first row', async () => {
    profileRow = null
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    const row = insert.mock.calls[0][0] as Record<string, unknown>
    expect(row.user_id).toBe('user_1')
    expect(row.username).toBe('ashk')
    expect(row.display_name).toBe('ashk')
    expect(toastSuccess).toHaveBeenCalledWith('Profile saved!')
  })

  it('saves only what was changed in this tab, so an old tab never undoes another one', async () => {
    render(<SettingsPage />)
    await userEvent.type(await screen.findByLabelText('Bio'), 'Hi')
    await userEvent.click(screen.getByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(update).toHaveBeenCalledWith({ bio: 'Hi', updated_at: expect.any(String) }))
  })

  it('keeps what is typed when Clerk hands out a new object for the same account', async () => {
    const view = render(<SettingsPage />)
    await userEvent.type(await screen.findByLabelText('Bio'), 'Hi')
    auth.user = { ...auth.user }
    await act(async () => view.rerender(<SettingsPage />))
    expect(screen.getByLabelText('Bio')).toHaveValue('Hi')
  })

  it('offers a retry, not a blank form that would overwrite the profile, when the read fails', async () => {
    readError = { message: 'timeout' }
    render(<SettingsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your profile')
    expect(screen.queryByRole('button', { name: /save profile/i })).toBeNull()
    readError = null
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /save profile/i })).toBeVisible()
    expect(screen.getByDisplayValue('ash')).toBeVisible()
  })

  it('maps a username unique violation to a friendly error', async () => {
    update.mockReturnValue({ error: { code: '23505', message: 'duplicate key value violates unique constraint "user_profiles_username_key"' } })
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Nothing was saved. That username is already taken'))
    expect(toastSuccess).not.toHaveBeenCalled()
  })
})

// No code read the alert and online switches, and before 071 nothing enforces a visibility, so the page must not offer them.
it('offers no switch that does nothing, and says the profile is public', async () => {
  render(<SettingsPage />)
  expect(await screen.findByText(/your profile is public/i)).toBeInTheDocument()
  expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Profile', 'Account'])
  expect(screen.queryByText(/push notifications/i)).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByText(/only you/i)).toBeNull()
})

describe('who can see your profile', () => {
  const save = async () => userEvent.click(screen.getByRole('button', { name: /save profile/i }))
  beforeEach(() => {
    profileRow = PROFILE
    for (const f of [insert, update, toastError, toastSuccess]) f.mockReset()
    insert.mockResolvedValue({ error: null })
    update.mockReturnValue({ error: null })
    visibility = { data: 'league_only', error: null }
  })

  it('shows the saved choice, and saves nothing about it when it did not change', async () => {
    render(<SettingsPage />)
    expect(await screen.findByRole('radio', { name: 'League only' })).toBeChecked()
    expect(screen.queryByText(/your profile is public/i)).toBeNull()
    await save()
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(setVisibility).not.toHaveBeenCalled()
  })

  const comeBack = async (saved: string) => {
    visibility = { data: saved, error: null }
    await act(async () => { window.dispatchEvent(new Event('focus')) })
  }

  it('shows on focus what another tab saved, and does not save it back', async () => {
    render(<SettingsPage />)
    expect(await screen.findByRole('radio', { name: 'League only' })).toBeChecked()
    await comeBack('private')
    expect(screen.getByRole('radio', { name: 'Private' })).toBeChecked()
    await save()
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(setVisibility).not.toHaveBeenCalled()
  })

  it('keeps a choice made in this tab over a focus, and after the save shows the saved value again', async () => {
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Public' }))
    await comeBack('private')
    expect(screen.getByRole('radio', { name: 'Public' })).toBeChecked()
    await save()
    await waitFor(() => expect(setVisibility).toHaveBeenCalledWith({ p_visibility: 'public' }))
    await comeBack('league_only')
    expect(screen.getByRole('radio', { name: 'League only' })).toBeChecked()
  })

  it('goes by the value saved now, not by what this tab last saw, to decide what opens the profile', async () => {
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Public' }))
    await userEvent.click(screen.getByRole('radio', { name: 'League only' }))
    visibility = { data: 'private', error: null } // another tab, without a focus event here
    await save()
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(setVisibility).toHaveBeenCalledWith({ p_visibility: 'league_only' })
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(setVisibility.mock.invocationCallOrder[0])
  })

  it('hides the profile before it saves the other fields, and never sends the whole preferences', async () => {
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Private' }))
    await save()
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(setVisibility).toHaveBeenCalledWith({ p_visibility: 'private' })
    expect(setVisibility.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0])
    expect(update.mock.calls[0][0]).not.toHaveProperty('preferences')
  })

  it('saves no other field and says so when the choice cannot be saved', async () => {
    setVisibility.mockReturnValue({ error: { message: 'down' } })
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Private' }))
    await save()
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(update).not.toHaveBeenCalled()
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  const refused = { error: { code: '23514', message: 'violates check constraint "user_profiles_text_limits"' } }
  const choose = async (from: string, to: string) => {
    visibility = { data: from, error: null }
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('radio', { name: to }))
    await save()
  }

  it.each([['private', 'Public'], ['private', 'League only'], ['league_only', 'Public']])('does not open the profile (%s to %s) when the other fields are refused', async (from, to) => {
    update.mockReturnValue(refused)
    await choose(from, to)
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/^Nothing was saved\./)))
    expect(setVisibility).not.toHaveBeenCalled()
  })

  it('opens the profile only after the other fields are saved', async () => {
    await choose('private', 'Public')
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(setVisibility.mock.invocationCallOrder[0])
  })

  it('says the fields are saved when only opening the profile fails', async () => {
    setVisibility.mockReturnValue({ error: { message: 'down' } })
    await choose('private', 'Public')
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/^Your profile fields were saved, but not who can see them\./)))
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it.each([
    ['refused', refused],
    ['a taken username', { error: { code: '23505', message: 'user_profiles_username_key' } }],
  ])('says the profile is hidden although the other fields were not saved (%s)', async (_, result) => {
    update.mockReturnValue(result)
    await choose('public', 'Private')
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/^Who can see your profile was saved, but not the other fields\./)))
    expect(setVisibility).toHaveBeenCalledWith({ p_visibility: 'private' })
  })

  it('accepts no more text than the database (070)', async () => {
    render(<SettingsPage />)
    const limits = { 'Avatar URL': 2048, 'Display Name': 200, Username: 200, Bio: 4000, 'Favorite Pokémon': 200, 'Twitter / X': 500, Twitch: 500 }
    await screen.findByLabelText('Bio')
    for (const [label, most] of Object.entries(limits)) {
      const max = (screen.getByLabelText(label) as HTMLInputElement).maxLength
      expect([label, max > 0 && max <= most]).toEqual([label, true])
    }
  })

  it('stores the choice with the first profile row of a new account', async () => {
    profileRow = null
    visibility = { data: 'public', error: null }
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('radio', { name: 'Private' }))
    await save()
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0][0]).toMatchObject({ user_id: 'user_1', preferences: { privacy: { profileVisibility: 'private' } } })
  })

  it('does not guess when the setting cannot be read', async () => {
    visibility = { data: null, error: { message: 'timeout' } }
    render(<SettingsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your profile')
  })
})
